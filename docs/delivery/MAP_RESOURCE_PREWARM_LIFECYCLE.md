# 全局地图资源预热与生命周期优化：实施与实测记录

> 日期：2026-12-22（Asia/Shanghai）。分支 `dev`，基线 `8f270d7`。本报告记录验收前的开发与验证；验收后按用户明确授权提交，实际提交/推送以 Git 历史为准。
> 环境：Node `22.24.0`、Vite 本地 dev、无头 Chrome 1440×1000 + SwiftShader；开启 `prefers-reduced-motion` 以固定封面相机并跳过开场动画。
> 注意：无头软件渲染与共享网络的绝对时间只作方向性对照，不是真机 GPU 帧率结论。

## 1. 本轮目标与边界

- 重点：MapLibre 共享 Worker 生命周期、instant-sat 缓存跨路由复用、进入地图前的全局空闲预热调度。
- 不创建隐藏地图、WebGL 上下文或常驻渲染循环。
- 不重造预加载系统：全局预热任务进入既有 `GlobePreloadScheduler` 的 P5 / `global` 队列。
- 不改变地图内部帧渲染、并发、pixelRatio、图层/画质参数；不把本轮与拖动卡顿修复混为一谈。
- 不做地图外瓦片预拉取。首次进入前的预热只创建共享 Worker，避免额外网络流量与第三方请求。
- 云端/数据库/Netlify 无修改。

## 2. 实施内容

### 2.1 MapLibre 共享 Worker 预热（`src/features/map/globalMapPrewarm.ts` 新增）

- `scheduleGlobalMapPrewarm()` 由 `App` 挂载后的独立 effect 调用：等 `document.readyState === 'complete'`，再在 `requestIdleCallback({ timeout: 2500 })` 空闲窗口通过一个只承载后台任务的 `GlobePreloadScheduler` 提交 P5 / CPU / ownerPage=`global` / resourceType=`maplibre-worker` 任务。Safari 无 `requestIdleCallback` 时仅降级为一次 1200ms 延迟，仍进入同一 P5 调度器。
- 幂等状态机：`idle → scheduled → queued → warming → ready`（另有 `skipped` / `failed`）。多次挂载/路由不会重复排队；失败不阻塞页面，可由后面的地图入口或调度器一次重试兜底。
- 门控：`navigator.connection.saveData` 跳过（`save-data`）；`navigator.deviceMemory < 2GB` 跳过（`low-memory`）；无 Worker 跳过；页面隐藏时等待可见后重新排期。不因普通慢网（3g/省流量以外）跳过，因为任务只是创建 Worker，不额外下载瓦片。
- `prewarmMapLibreWorkerForMapEntry()` 在 `MapController` 创建 `MapLibreMap` 前同步调用：如果用户没等到空闲预热就直接进入地图，立即调用同一个原生 `prewarm()` 并钉住 Worker，不等待后台任务、不阻塞初始化。原生对同一 `PRELOAD_POOL_ID` 的 acquire 幂等。
- 原 5.24.2 实现没有 `setWorkerUrl()` / `setWorkerCount()` 覆盖。后续升级到 MapLibre 6.23.0 后，因 6.x ESM Worker URL 经 Vite 打包/预构建后会失配，新增通过 Vite `?url` 导入 `maplibre-gl/dist/maplibre-gl-worker.mjs`，并在 `prewarm()` / 首个 Map 之前调用 `setWorkerUrl()`；`workerCount` 仍不覆盖，仍是同一个静态 `maplibre-gl` 模块与全局 WorkerPool。升级详情见 [MAPLIBRE6_ANTIMERIDIAN_REPORT.md](./MAPLIBRE6_ANTIMERIDIAN_REPORT.md)。
- 不调用 `clearPrewarmedResources()`。普通路由切换只移除地图实例；共享 Worker 由 `prewarm` 持有并留给后续地图复用。浏览器 unload/HMR 由原生回收。

### 2.2 既有 P0–P5 调度器接入（`globePreloadScheduler.ts`）

- 扩展 `PreloadResourceType` 增加 `'maplibre-worker'`，不改变既有 P0–P5 优先级、并发、去重、重试、交互让位实现。
- 地图页面内仍由原来的 `MapController` 调度器处理 P0–P5；后台预热调度器只在地图页之外运行预热任务，在地图入口提前发生时会取消尚未触发的空闲回调，不存在与地图任务并行争抢的队列。没有新增定时/队列系统。

### 2.3 instant-sat 会话缓存复用（`instantSatProtocol.ts`、`mapController.ts`）

- 显式区分两种释放：`release({ retainCache: true })` 注销协议、清理受保护键、中止未完成请求，但保留已完成且未过期的缓存；默认 `release()` / `unregister()` 与 HMR 仍完整清空，保留旧语义。
- `MapController.destroy()` 在正常路由切换时使用 `shouldRetainInstantSatSessionCache()`：桌面/常规设备保留，`navigator.deviceMemory <= 2GB` 的设备不保留；上限仍是原 320 条 / 40 MiB，不扩容。
- 增加 `DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000`（10 分钟）固定有效期：命中时仍刷新 LRU 顺序；过期条目在取用、写入、统计、释放时被删除并减少字节数，之后按正常 miss 回退网络，失败/过期不会返回陈旧瓦片。
- `cacheTimestamps` 与缓存同步维护，`getStats()` 新增 `cacheTtlMs`、`oldestEntryAgeMs`，并在统计前清理过期条目。
- 没有改地图内并发、MapLibre 瓦片缓存量、图层开关、渲染参数；没有保留云层 Worker（`releaseCloudsProtocol` 仍按原逻辑在无地图时清理）。这是本轮的显式边界，避免额外常驻内存。

## 3. 真实浏览器测试

### 3.1 测试场景（脚本位于仓库外 `.validation/`，未纳入工作区）

每个新 Chrome profile 从 `/journals/yuantouzhu` 开始（非地图阅读页，SPA 内跳转）：

1. 等待页面 load + 4.2s，记录空闲预热状态与 Worker 创建/终止事件（CDP `Page.addScriptToEvaluateOnNewDocument` 包装 `window.Worker`）。
2. `history.pushState + popstate` 进入 `/`（首次地图），等 `coverReadyMs` 与封面可见，记录 `wallMs`、diag timings、资源条目、Worker 事件。
3. 1800ms 后记录稳定态缓存统计。
4. `history.pushState + popstate` 回到 `/journals/yuantouzhu`（真实卸载 MapPage/MapController，SPA 不刷新）。
5. 再进入 `/`（第二次地图），记录同样的指标。

对照：改动前基线 3 次、改动后 4 次，均使用相同脚本/视口/流程。

### 3.2 Worker 生命周期

| 检查点 | 改动前（3 次） | 改动后（4 次） |
| --- | --- | --- |
| 非地图页空闲后 MapLibre Worker 创建数 | 0 | 1（每次） |
| 空闲预热状态 | 无 | `ready`，source=`idle`，attempt=1，调用耗时 0.6–3.7ms |
| 首次进地图时新建的 Worker | MapLibre 1 + 云层 Worker 1 | 仅云层 Worker 1；MapLibre Worker 已在空闲阶段创建 |
| 离开地图后仍存活 | MapLibre 1 个（云层 Worker 被终止） | MapLibre 1 个（云层 Worker 仍被终止） |
| 第二次进地图新建 Worker | 仅新建云层 Worker；MapLibre Worker 复用 | 仅新建云层 Worker；MapLibre Worker 复用 |
| 直接访问 `/`（未等空闲） | — | source=`map-entry`，attempt=1，MapLibre Worker 只创建 1 次；之后空闲窗口不再创建第二个 Worker |

**与方案假设的重要偏差（以实测/依赖源码为准）：** 基线版本即使没有 `prewarm()`，MapLibre 5.24.2 的 MapLibre Worker 在离开地图后也没有被终止——`map.remove()` 释放了地图自己的 pool id，但 MapLibre 内部 `getGlobalDispatcher()`（RTL 主线程插件路径）持有另一个全局 pool id，Worker 已经事实上存活到页面结束。改动后显式调用 `prewarm()` 把它变成有意设计并提前到空闲阶段创建；但**不能把“再次进入不重建 MapLibre Worker”归功为本轮独有收益**，基线和改动后同样都只有 1 个 MapLibre Worker 创建事件。云层 Worker 仍是一次地图实例一个，离开终止、再进重建，本轮未改。

### 3.3 性能对照（中位数，括号为范围）

| 指标 | 改动前 | 改动后 | 说明 |
| --- | --- | --- | --- |
| 首次进入 `coverReadyMs` | 4166（3954–4520） | 4015（3629–4256） | 差约 3.6%，范围重叠；预创建 Worker 有发生，但首入端到端未呈现实质稳定收益（网络/瓦片占主导） |
| 第二次进入 `coverReadyMs` | 3941（3900–4170） | 2335（820–4324） | 中位数约 -40.8%，但软件渲染/网络方差大，仅作方向性证据 |
| 第二次进入外部 wall（路由→封面可见） | 5534（5165–6090） | 4065（920–5856） | 中位数约 -26.5%；范围大，不作 SLA |
| 第二次进入期间卫星网络条目数 | 14（14–20） | 6（5–7） | 约 -57%；命中 instant-sat 内存缓存后不再发起 fetch，这是最稳定的收益 |
| 第二次进入累计 `satellite.cacheHits`（含前一次） | 3（2–4） | 57.5（55–75） | 会话缓存保留后第二次进入大量命中；基线的 hit 仅来自首次会话内重复请求 |
| 预热原生调用耗时 | — | 0.6–3.7ms | 只测同步 `prewarm()` 调用开销，不含 Worker 启动的异步准备时间 |

**测试结论：** 本轮可确定的行为收益是：非地图页空闲时提前创建并钉住共享 Worker；返回地图时不再重新创建 MapLibre Worker（显式保证而非依赖库内部副作用）；地图卸载后保留未过期 instant-sat 缓存，使第二次进入的卫星网络请求明显减少、命中率显著提升。首入时间受瓦片网络主导，本次小样本没有证明明显加速；再入的端到端时间有改善方向但波动大。未测真机 GPU/弱网长时内存，不把这些数字外推为所有设备保证。

### 3.4 缓存逻辑与门控检查

浏览器内直接 Vite import 真实模块（`.validation/prewarm-unit-browser.mjs`）11 项全部通过：

- 首次网络加载 → 二次命中缓存 → 返回独立的 ArrayBuffer 拷贝（外部修改不污染缓存）。
- 注入可行时钟与 100ms TTL：过期后下次取用重新 fetch、miss 计数、缓存条目被替换。
- `getStats()` 会清理过期条目并释放 `totalBytes`，返回 `cacheTtlMs` / `oldestEntryAgeMs`。
- `release({retainCache:true})`：注销协议、protectedKeys 清零、保留未过期条目与字节；再次 acquire 直接命中且无新 fetch。
- 默认 `release()` 仍清空缓存并注销协议（保持原行为）。
- `navigator.deviceMemory=2` 时 `shouldRetainInstantSatSessionCache()` 返回 false；当前测试桌面环境返回 true。

`prewarm-skip-probe.mjs` 两个分支：覆盖 `navigator.connection.saveData=true` → 空闲状态 `skipped / save-data`，空闲期间 Worker 创建数 0，进入地图仍正常显示（MapLibre 正常创建 1 个 Worker）；覆盖 `navigator.deviceMemory=1` → `skipped / low-memory`，同样无空闲 Worker、地图正常。`prewarm-entry-probe.mjs` 直接访问 `/`：source=`map-entry`、attempt=1，空闲窗口结束后仍只有 1 个 MapLibre Worker，无重复创建。

## 4. 修改文件

- `src/features/map/globalMapPrewarm.ts`（新增）：全局 Worker 预热状态机、load/idle/visibility/saveData/低内存门控、P5 调度任务、地图入口幂等兜底、全局诊断。
- `src/features/map/globePreloadScheduler.ts`：`PreloadResourceType` 增加 `maplibre-worker`。
- `src/app/App.tsx`：挂载后调度一次全局地图资源预热。
- `src/features/map/mapController.ts`：地图实例创建前幂等预热兜底；正常销毁时按设备策略 `release({retainCache:true})`；运行时诊断加入 `globalPrewarm`。
- `src/features/map/instantSatProtocol.ts`：缓存 TTL、时间戳/过期清理、保留式释放、低内存保留策略、统计字段。
- `docs/delivery/MAP_RENDERING_PERF_REVIEW.md`：补充后续实施指引，避免旧结论误导。
- `docs/delivery/MAP_RESOURCE_PREWARM_LIFECYCLE.md`（新增）：本实施记录。

`window.__GLOBE_RUNTIME_DIAG__.globalPrewarm` 可读取状态、来源、尝试次数、耗时、后台调度器统计；`satellite` 统计新增 `cacheTtlMs` / `oldestEntryAgeMs`。

## 5. 验证、限制与后续

- 已运行：`npm.cmd run typecheck`、`npm.cmd run build`（仅既有 Vite chunk 体积提示）；真实浏览器生命周期/门控/缓存验证（上述）；本任务无数据库/云端写入。
- 限制：无头 Chrome/SwiftShader + 实时互联网；样本量小（基线 3 次、改造后 4 次）；端到端时间受网络波动影响明显；未进行低端真机、蜂窝弱网长时驻留、浏览器内存快照测试；未测 `clearPrewarmedResources` 手动清理场景。
- 未改变：云层 Worker 清理策略、地图内实时帧渲染、并行请求上限、pixelRatio、图层/画质、Service Worker/IndexedDB 持久缓存。
- 后续建议：在真实桌面/手机、DevTools Memory/Performance 上记录 Worker/内存占用；若确认 40MiB 会话缓存对低端设备有压力，可进一步做按设备分档预算；如果未来 `maplibre-gl` 调整 global dispatcher 生命周期，显式 `prewarm()` 仍能把共享 Worker 保活，需要保持 `setWorkerUrl()` 在 `prewarm()` 之前（若使用 `setWorkerCount()` 也同理）。2026-12-22 在 6.23.0 复测：非地图页空闲后创建 1 个 MapLibre Worker，`globalPrewarm=ready / source=idle`，跨路由和二次进图无新增 MapLibre Worker、缓存继续命中。
