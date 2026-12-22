# 3D 地球拖动卡顿与「全局地图资源预热」方案评审

> 状态：只读源码评审，未做真机 GPU/网络压测，不是已修复声明。
> 分析基线：`dev` 提交 `47f803e`（2026-12-22）。后续未提交改动不改变本文的根因判断方向，但行号可能移动；引用以函数/常量名为准。
> 后续实施：全局共享 Worker 预热与 instant-sat 会话缓存已按新方案落地，实测与基线偏差见 [MAP_RESOURCE_PREWARM_LIFECYCLE.md](./MAP_RESOURCE_PREWARM_LIFECYCLE.md)。
> 日期变更线专项：本文“拖动卡顿”候选原因之外，另有已确认的 MapLibre 上游 Globe / antimeridian 缺陷（#7672 / #8187）；已在 6.23.0 修复并完成专项实测，见 [MAPLIBRE6_ANTIMERIDIAN_REPORT.md](./MAPLIBRE6_ANTIMERIDIAN_REPORT.md)。本文保留为当日只读评审的历史记录。

## 一、结论先说

1. **目前不能高把握地直接“修好”快速拖动卡顿。** 手上没有设备、精确缩放倍率、图层状态、网络瀑布、Performance/GPU trace，至少四类原因都足以单独或叠加造成“卡 + 瓦片慢”。现在盲调并发、pixelRatio 或关图层，可能只是把问题挪到别处。
2. 项目已经有一套**地图生命周期内**的分级预加载、交互让位、内存缓存、云层 Worker 和自适应并发；不是“完全没有预热”。
3. GPT 方案**主要改善首次/再次进入地图的准备时间**，不直接降低已进入地图后快速拖动的每帧成本。
4. GPT 方案中确实成立的新点：`maplibre-gl@5.24.2` 存在 `prewarm()` / `clearPrewarmedResources()`；分析基线未调用它，离开 `/` 后 instant-sat 内存缓存被清空。后续已把“全局 Worker 预热/保活”与 instant-sat 会话缓存实现为独立可 A/B 的启动优化，详见实施记录；它不修复拖动卡顿。
5. 最有价值的下一步是：固定复现场景，拿一次 Performance trace 和 `window.__GLOBE_RUNTIME_DIAG__` 快照，先区分网络等待、到货后解码/上传、DOM/CSS 或 GPU 渲染。见文末实验矩阵。

## 二、用户描述对应的代码“缩放悬崖”

- **zoom ≥ 4.2**：`CLUSTER_EXPAND_ZOOM` 使远景聚合全部解散为逐地点挂卡；在 `mapController.handleMapZoomEnd` → `syncMarkersToMap` 中会销毁并重建所有 MapLibre Marker。`>= 4.0` 同时切换挂卡展开签名；3D 地形若开启，也在此阈值启用。
- **zoom ≥ 9**：道路图层 `minzoom: 9` 开始可见；标注层没有 minzoom，探索态默认混合标注可见，因此从探索态一开始就有额外一套 Esri 标注栅格瓦片。
- **zoom > 11**：卫星、标注、道路源均达到各自 `maxzoom` 后 overzoom，主缩放上限为 12.5。
- 另有一个每次 zoomend 都会发生的 React 状态同步链（见候选根因 B5）。

## 三、候选根因（均为待实测假设）

### A1｜瓦片网络/队列、多栅格源叠加、缓存保护不足（高可疑）

- 默认探索态同时活跃的栅格源：`satelliteBase`（z0–2 常驻垫底）、主 `satellite`、`labels`；zoom≥9 再加 `roads`。同一 `z/x/y` 的底座与主层在协议下载层去重，但 **MapLibre 仍要分别解码、上传、渲染两份**。
- MapLibre 全局并行图片请求被项目设为**桌面 24 / ≤768px 16 / 慢网 10**（`computeMaxParallelImageRequests`），库默认是 16。该设置是模块级一次性：首次创建地图时决定，之后跨宽度/网络变化不会重算。
- 项目自己的 `fetchInstantSatTile` 预热请求**绕过 MapLibre 队列**，另有调度器桌面网络并发 6。`moveend` 会再以 P0/P1 预取当前焦点 12 张与方向前瞻 6 张。
- 挂卡 `pointerdown` 会立即触发按需预热（默认 z6–7、最多 18 张、自身并发 4），不经过调度器；快速从挂卡上起拖会额外叠加请求。
- `fetchInstantSatTile` 的 `priority: 'urgent' | 'preload'` 参数只出现在类型/调用处，**函数体未使用**；视口瓦片与预热瓦片在协议层没有真正的抢占优先级。
- `instant-sat` 缓存 320 条 / 40 MiB；保护键仅在启动与 `moveend` 刷新，拖动过程中不刷新；当前算法主要保护 `round(zoom)` 邻域和恒定的 z0–1，而底座层还会用 z2。全受保护时淘汰逻辑仍回退淘汰受保护键。高缩放长时间拖动可能重复请求。
- 分析基线离开 `/` 会 `releaseInstantSatProtocol()` → 最后一个引用归零时中止在途并清空内存缓存；后续已改为保留 10 分钟 TTL 的会话缓存（低内存设备与默认 release 仍清空），见实施记录。

### A2｜逐地点照片挂卡的逐帧 DOM/CSS 成本（高可疑，尤其跨 4.2 后）

- ≥4.2 每个地点是独立 MapLibre `Marker`（DOM 含图片、徽标、锚点）。每个 Marker 自行订阅地图 move 并逐帧重投影写 transform；`subpixelPositioning: true` 意味着拖动中每帧都写亚像素 transform。
- 项目在每次 `map move` 又调度 `HemisphereDepthController`：rAF 内遍历所有 Marker，写 `opacity`、`filter: blur(...) saturate(...)`、`pointerEvents`、z-index。对多处 DOM 同时施加 `filter: blur()` 是高可疑的合成分层成本，需在 GPU/Rendering 面板确认。
- 卡顿是否在某倍率突然变重，可先看该倍率前后的挂卡 DOM 数：`document.querySelectorAll('.tja-photo-marker').length`。

### B1｜瓦片到货后的解码/纹理上传突发（中高）

- 自定义协议返回 ArrayBuffer → MapLibre `createImageBitmap(blob)` 解码后在主线程同步 `Texture.update`/`new Texture`（mipmap）。热缓存可省网络，但仍要上传纹理。
- 快速拖动时常有多张同时到货，形成主线程上传突发；还伴随 ArrayBuffer 的 `slice(0)` 拷贝。
- `refreshExpiredTiles: false`、`fadeDuration: 60`、各层 `raster-fade-duration` 影响过期刷新与混合；不是“越短越一定流畅”，需实测。

### B2｜MapLibre 球面渲染/GPU 基线（中）

- `pixelRatio` 桌面最高 1.75、≤768px 最高 1.5；`maxTileCacheSize` 桌面 1024 / 窄屏 384；minZoom 1.25 / maxZoom 12.5。
- 球面投影、pitch 36–50、大气 sky、卫星底图 + 常驻底座两层、标注层，以及常驻的独立 2D 星空 Canvas（30fps，桌面 309 颗星）共同抬高基线。星空只解释恒定负担，不解释“某个倍率”拐点；但它可能放大基线压力。

### B3｜3D 地形/DEM（仅用户开启或旧快照开启时，条件性高）

- `showTerrainLayer` 默认 false；默认探索态不是根因。若快照把它恢复为 true 或用户手开了，zoom≥4.2 的 3D 地形每帧高程网格/重投影是明显 GPU 负担；同时地形与山体阴影是**两个独立 raster-dem 源指向同一 URL**，可能同一 DEM 瓦片请求/缓存/解码两遍。

### B4｜云层与云 Worker（探索态默认隐藏；条件性中低）

- 探索态默认 `cloudsUserOverrideInExplore ?? false`，若没开云不是直接根因。
- 但 `markCoverDone` 无论封面/探索都会入队 z1–2 共 20 张云瓦片（P3）。`setInteracting(true)` 的取消不能停止已经在 Worker 里运行的 `generateOrGetCloudTile`，因为它未把 signal 传入；回传后主线程仍有 ImageData/`putImageData`/PNG 编码。即 Worker 化不彻底。手动开云则是显式 GPU 叠加负担。

### B5｜zoomend React 重渲染链（中低，需测实际触发频率）

- `map move` 路径只写 ref，不触发逐帧 React 重渲染，这点是好的。
- 但每次 `zoomend` → `emitInteractionState()` 返回新对象 → MapPage 连调多个 setState + `syncFromMapState` 每次都新建 `activeMapLayers` → MapPage 重渲染及所有子组件。滚轮缩放中 zoomend 是否每 tick 触发、commit 耗时多少需 Profiler。

## 四、当前已经调过的相关参数（供对照，不是证据表明它们已正确）

| 项 | 当前值 | 说明/位置 |
|---|---|---|
| MapLibre 全局并行图片请求 | 桌面 24 / 窄屏 16 / 慢网 10 | `mapController.computeMaxParallelImageRequests` |
| 实例 pixelRatio | 桌面 min(dpr, 1.75) / 窄屏 min(dpr, 1.5) | `mapController` |
| fadeDuration / refreshExpiredTiles | 60ms / false | MapLibre 实例构造 |
| maxTileCacheSize | 桌面 1024 / 窄屏 384 | 每源屏外上限 |
| min/max zoom | 1.25 / 12.5 | `MAP_ZOOM_LIMITS` |
| 探索默认视角 | center [42,30], zoom 2.55, pitch 36, bearing −10 | 原为项目设定；另见地图开场视角需求 |
| 自转 | 封面 2.2°/s；探索 <2.6→3.4°/s，否则 1.7°/s | zoom<4.5；每 rAF jumpTo；拖动时停 |
| 卫星层 | 主层 z0–11；常驻 `satelliteBase` z0–2；fade 60/0 | `styleConfig` |
| 标注层 | Esri boundaries/places，maxzoom 11，**未设 minzoom**；探索态默认 hybrid 可见 | `styleConfig` / `showHybridLayer=true` |
| 道路层 | minzoom 9，maxzoom 11 | 与标注共享混合标注开关 |
| DEM/地形 | 默认关；zoom≥4.2 才启用；两源同一 AWS URL，hillshade minzoom 3.6 | `terrainSupport.ts` |
| 云 | 封面可见，探索默认关；Worker 质量档 112/144px、缓存96/160条；P3 同时预生成20张 | `cloudsProtocol.ts` |
| instant-sat 缓存 | 320 条 / 40 MiB，LRU；保护键仅启动/moveend刷新；协议在途去重 | `instantSatProtocol.ts` |
| 调度器 | 桌面网络并发6/移动4/慢网2；CPU=1；P0–P5；交互暂停P≥2，取消非global P≥3；恢复延迟180ms；重试退避260ms×retry | `globePreloadScheduler.ts` |
| 预取策略 | 启动全球z0–2共21张 P0；z3核心 P1；z4细节 P2；云20张 P3；DEM P4(仅开启)；图片解码P5；moveend当前12+方向6；悬停18张z6–7 | `mapController` / `tilePrewarm` |
| 星空 | 独立2D canvas，30fps（移动约24fps），dpr≤1.5/1.25，zoom>5.2渐隐，隐藏/减弱动态停 | `CosmicStarfield.tsx` |
| 构建 | maplibre-gl 单独 vendor chunk（本地约1.06MB JS + 69.9KB CSS），但路由静态 import MapPage，生产 HTML 所有路由 modulepreload | `vite.config.ts` / `router.tsx` / dist |
| MapLibre Worker | 项目未调用 prewarm/setWorkerCount；默认非Safari 1个共享Worker，最后Map remove时终止 | 库源码/类型 |
| 生命周期 | 离开 / → MapController.destroy → map.remove，清 instant-sat 内存缓存、云缓存/Worker；无地图 SW/IDB持久缓存 | `MapCanvas` cleanup / protocols |

## 五、对 GPT《全局地图资源预热系统》的评估

### 可取的

- **不创建隐藏地图/第二个 WebGL 上下文**，只在用户进入时创建 canvas/渲染：正确，应保留。
- 低优先级、空闲、省流量/低内存/后台页门控、失败降级、不要无差别下载全球瓦片、不要为预热引入复杂 SW/IDB：原则正确。
- **MapLibre `prewarm()` 值得 A/B**：5.24.2 确实导出它；实际只提前获取/创建全局 Worker 池并跨 Map 销毁保活，不预取瓦片、样式、Sprite、字体。可以在 `App` 稳定后利用 idle 调用并门控；收益是首入/再进的一小段 Worker 创建时间，需实测，不是拖动帧修复。
- GPT 指出的“离开后尽可能保留可复用资源”对应真实缺口：当前离开即清空 instant-sat 缓存/终止云 Worker。保留哪些、多久、内存预算与隐私需要单独设计，别把40MiB缓存常驻当默认。

### 与现状重复或不适用的

- **“代码分割 + 空闲动态 import”前提与现状不同**：MapLibre 已拆为独立 vendor chunk，但 `MapPage` 是静态 import，生产 HTML 在所有路由预加载该1MB级chunk。它不是“没提前加载”，而是“提前全局加载”。改成真正懒加载是另一个首屏 vs 地图入口的取舍，需单独 A/B；且不解决拖动卡顿。
- **Style JSON/Sprite/Glyph 预取**：当前 style 是内存同步构造，没有 sprite/glyphs/style URL；没有可缓存的对象。Esri preconnect 已有。
- **预热瓦片/Worker调度**：`GlobePreloadScheduler` P0–P5、交互让位、重试、去重、并发限制已存在；只是限地图生命周期。全局方案不应重造一套调度器。
- **MapLibre 共享 Worker 本来就按 mapId 引用计数全局共享**；`prewarm()` 仅解决“提前创建+最后一张地图销毁后保活”，没有“每个地图一个 Worker”的重复初始化问题。
- GPT 验收表混了“首次进入/再次进入 TTI”与“连续拖动/缩放掉帧”；必须分开测。

### 关键判断

**预热只改变取数据/创建 Worker 的时间，不改变已进入后的并行队列上限、解码上传、DOM滤镜、React zoomend、球面GPU每帧成本。** 如果把预热做好，可能降低进图最初几秒的等待，从而主观上觉得顺一点，但不能据此宣称解决了拖动卡顿。先用 A/B 证明收益，再决定是否加。

## 六、建议的实测计划（先不改代码或只加临时只读探针）

1. **记录复现**：设备/OS/浏览器/GPU/DPR/窗口/网络；精确 zoom（是否在4.2或9附近）、封面还是探索、掉帧还是输入延迟还是瓦片空白；地形/云/混合标注/照片/自转/路线开关；挂卡数量；是否旧快照恢复。
2. **DevTools Performance 8–10s 快速拖动**：保存 Trace（Main+GPU+Network）；看长任务、rAF 间隔 p95/p99、是否出现 `Texture.update`、`Marker._update`、`hemisphereDepth`、React commit、GPU raster/纹理。
3. **Network**：筛 `arcgisonline.com` 的 World_Imagery / Boundaries_and_Places / Transportation；看请求数/秒、排队、TTFB/总时长、H2或1.1、失败/429、以及第二次同视角是否命中缓存。
4. **运行时诊断**：`window.__GLOBE_RUNTIME_DIAG__` 拖动前后 JSON：
   - `satellite`: cacheHits/Misses/evictions/p50/p95/deduped/cancelled/protectedKeyCount/entryCount/totalBytes；
   - `scheduler`: phase/interacting/activeNetwork/queuedByPriority/completed/cancelled/deduped/isSlowNetwork；
   - `clouds`: workerActive/fallback/cacheHits/Misses/inflight；
   - `timings`、`contextLostCount`。
5. **对照实验**（每次只改一个变量）：
   - E1 固定最坏场景基线；
   - E2 zoom≈3.9/4.1/4.3/4.9（必要时8.9/9.1）并记录挂卡DOM数；
   - E3 依次关/开混合标注、照片挂卡、地形、云、路线；
   - E4 冷缓存首拖 vs 同视角二拖 vs 离页再进；
   - E5 不限制 vs CPU 4×/Fast3G（注意限速会改变 `detectIsSlowNetwork` 使并发降为10/2）；
   - E6 在空水面起拖 vs 在挂卡上 pointerdown 起拖；
   - E7 封面自转中 vs 探索态静止后拖动。
6. **无侵入控制台探针**：
   - Long Task: `new PerformanceObserver(l => console.log(l.getEntries().map(e=>Math.round(e.duration)))).observe({entryTypes:['longtask']})`；
   - rAF 间隔采样统计 p95/p99/>50ms 帧数；
   - 挂卡数、资源 timing 统计、React DevTools Profiler 看 MapPage commit。

### 判断分支

- 冷拖卡、热拖不卡 / p95 TTFB高、miss多 → **A1网络**
- 热拖仍卡、rAF长、Texture.update → **B1解码上传 / B2GPU**
- 从4.2附近开始明显变差且挂卡数突增，filter/blur样式写多 → **A2 DOM/CSS**
- 只有开地形 → **B3**；只有开云 → **B4**；只有滚动缩放时commit多 → **B5**

## 七、未来改动优先级（先证据后改）

- **网络/队列确认**：评估降回接近库默认并发或按设备/网络动态重算；交互期禁止 pointerdown 预热等非关键请求；给协议真正抢占/取消；评估 labels 全缩放可见与底座/主层叠加成本；审保护键覆盖当前视口与z2。
- **解码/GPU确认**：A/B pixelRatio 1.75→1.5/1.25、fade 60→0、减少活跃栅格源、星空降频/降DPR；这些不要与预热混在一起。
- **DOM确认**：减少逐帧 CSS filter/blur；思考只在静止后更新景深，或降4.2后的全量DOM重建成本。
- **React确认**：`syncFromMapState`值相等不新建对象，拆分高频zoom状态。
- **独立启动优化**：已实现全局 `prewarm()` 入口 + 幂等状态 + load/idle/visibility/saveData/低内存门控 + instant-sat 会话缓存保留与 TTL；未新增地图外瓦片预取，后续若要做仍需先测 HTTP 缓存收益，验收只认 TTI/请求数改善。详见实施记录。
- 本次已实施的挂卡避让新算法只在 `moveend/zoomend/选中/障碍变化` 后运行，不在拖动 move 中逐帧执行；当前 6 个地点纯函数测量约3–10ms/次，但仍应在真实拖动trace中留意它是否在抬手后造成长任务。

## 八、需要向用户/另一AI收集的最少信息

- 精确缩放倍率数字与复现起止、封面/探索、卡的是掉帧还是空白；
- 设备/浏览器/GPU/DPR/窗口/网络；
- 地形/云/hybrid/照片/自转状态与是否快照恢复；
- Network中Esri请求状态、单张耗时；冷/热/重进对照；
- 一份 Performance trace 或长任务+rAF统计；
- 拖动前/中/后的 `window.__GLOBE_RUNTIME_DIAG__` JSON 快照。
