# MapLibre Globe 国际日期变更线卡顿专项：MapLibre 6.23.0 升级报告

> 日期：2026-12-22。分支 `dev`，代码基线 `8f270d76d94e3cc30f3097b37fbbc267a7d0b0b1`。
> 本报告记录用户验收前的开发与本地验证。验收后按用户明确授权完成 Commit / Push，提交与推送状态以当前 Git 历史为准；未发布生产、未改 Supabase。
> **结论：已解决（针对 Globe 跨越国际日期变更线的异常实时渲染卡顿）。** 根因确认为 MapLibre 上游 #7672 / #8187；采用官方 6.23.0 修复并完成版本升级。DEM/Hillshade 接缝在本次受管 Chrome 环境中受外部 DEM 访问失败限制，未能完成可靠视觉验收，见 §5.4；这不改变核心 FPS 修复的实测结论。

## 1. 范围、基线与已有未提交工作的保护

- 修改前实测版本：`package.json`、`package-lock.json`、`node_modules/maplibre-gl/package.json` 均为 **5.24.2**。
- 开始本轮时 `dev` 工作区已经带有上一轮未提交的“全局地图资源预热 / instant-sat 会话缓存”工作（`App.tsx`、`globePreloadScheduler.ts`、`instantSatProtocol.ts`、`mapController.ts`、`globalMapPrewarm.ts` 与两份交付文档）。它们全部保留。
- 在切换测试版本前，先把原工作文件、完整 tracked diff 与未跟踪文件备份到仓库外，并快照了本轮验证通过的 6.23.0 版本；没有 reset / clean / 强制 checkout。
- 为做 A/B，临时切到 5.24.2 时只把 `globalMapPrewarm.ts` 还原为不含 6.x `?url` import 的前一轮版本，同时保留与版本无关的 `isMoving()` 兼容替换；基线测完已恢复 6.23.0 文件和 `npm ci` 锁定依赖，并重新确认版本、类型检查、构建与预加载生命周期。
- 本轮没有重做全局预热/缓存方案；只在升级必需的兼容点修改了 `globalMapPrewarm.ts` 的 Worker URL 配置。

## 2. 上游依据与根因结论

官方记录（2026-12-22 通过 GitHub API 核对）：

- [Issue #7672](https://github.com/maplibre/maplibre-gl-js/issues/7672)：`Severe FPS drop under globe projection with pitch, zoom > 5, and bearing pointing across the antimeridian`。2026-05-21 创建，报告版本 5.24.0 / Chrome / Windows 11；2026-09-05 关闭。最小参数为 Globe、`center [175.596, -39.221]`、`zoom 5.5`、`pitch 60`、`bearing 270`。官方场景即使没有 GeoJSON/自定义图层也可触发，停止拖动仍可能持续异常。
- 维护者在 Issue 的回复（2026-09-05）确认：#8187 已修复错误相机位置，修复在 **v6.6.0**。
- [PR #8187](https://github.com/maplibre/maplibre-gl-js/pull/8187)：`fix: tile renderer recovering the wrong camera position on globe`，2026-08-23 合并。根因是 Globe 有俯仰时，瓦片细节计算先把相机 ground point 投到屏幕再反投影，返回的位置偏移到另一个 world copy；结果选择了过密的瓦片（最坏 z5 相机选到 z9）。修复直接从 transform 的相机坐标推导，不再经过屏幕反投影。
- [v6.6.0 Release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v6.6.0) 明确列出 #8187；[v6.23.0 Release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v6.23.0)（2026-12-18 发布、npm `latest`）还包含后续 hillshade/DEM 接缝、GPU 资源释放与 Worker 清理修复（如 #9333、#9324 等）。

### 2.1 在本项目真实复现（5.24.2）

测试入口不是独立示例，而是现有项目：`dev` 本地 Vite、真实 Chrome 二进制、`--headless=new` 但未强制软件渲染。`WEBGL_debug_renderer_info` 报告 **ANGLE / NVIDIA GeForce RTX 4060 Laptop GPU / Direct3D11**，空页 rAF 约 240Hz；窗口 1440×1000、DPR=1。对 5.24.2 与 6.23.0 保持同一设置、同一相机、同一测试脚本。地图实例通过现有 React ref 读取，仅供仓库外验证脚本使用，没有为测试修改产品代码或加入全局调试句柄。

在完整默认项目图层下，用 `map.jumpTo` 行至官方参数（Globe、中心 `175.596,-39.221`、zoom 5.5、pitch 60、bearing 270，MapLibre 返回归一化 -90）后：

- 5.24.2 在 zoom 5.5 的首个窗口立即请求了 **22 张 z9 卫星瓦片**（`performance` 与 fetch 日志交叉确认），而正常应为更低层级瓦片；相邻控制经度不出现。
- 静止保持也出现周期性的瓦片加载卡顿：首窗偶发 FPS 降到 151–172（240Hz 上限），窗口 p95 到 12.5–12.7ms、p99 到 41.7–58.6ms；在更早的一次基线运行中首窗仅 108 FPS、p99 108.2ms、最大帧 403.9ms。之后仍有多次波峰，不是一直低帧，但属于同一异常瓦片选择造成的间歇重负载。
- **真实鼠标交互下稳定复现最严重现象：**

| 5.24.2 交互（每项 3.5s rAF 采样，真实 Input 鼠标事件或相机动画） | FPS | 帧 p95 | 帧 p99 | 最大帧 | >50ms 帧 | Long Tasks 数 / 最长 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 东亚正常区域拖动（同 zoom/pitch/bearing） | 238.89 | 4.4ms | 5.0ms | 9.1ms | 0 | 0 / 0 |
| 从 177°E 上拖真实箭头/鼠标跨越 ±180° | **6.17** | **487.3ms** | 491.5ms | 745.8ms | 10 | **24 / 3340ms** |
| 从 177°W、bearing 90 反方向拖过日期变更线 | **5.79** | **500ms** | 500ms | 775.1ms | 10 | **24 / 3393ms** |
| 问题视角附近持续滚轮放大（5.1 → 6.77+） | **7.39** | **820.8ms** | 1320.8ms | 2037.5ms | 3 | **51 / 36380ms** |
| 从 170°E `flyTo` 跨到 175°W（duration 2400ms） | **1.16** | **466.7ms** | 466.7ms | 4512.2ms | 3 | **4 / 4506ms** |

拖动交互抓到的 fetch 日志中，跨线时出现大量 z9 瓦片；滚轮放大时还出现 z11 请求。正常东亚基线无 Long Task、p95 4.4ms。以上 4 个问题场景与 #7672 描述的条件、持续停止后仍可能异常、拖动/缩放会放大现象以及 PR #8187 的过密瓦片根因一致，**确认是同一个上游缺陷，而不是本项目的标记/图层或经度归一化逻辑单独造成**。项目额外的 Marker/卡片会放大视觉负载，但不是根因。

### 2.2 上游修复验证

- **6.6.0** 最小验证：同一官方参数首次 2.5s 窗口 FPS 234.4、p95 4.4ms、p99 8.3ms、最大 12.5ms；fetch 层级 z5–z8，无 z9。足以确认核心修复进入发布版本，未将 6.6.0 作为最终版本做完整 UI 回归。
- **6.23.0** 最终版本：同一组跨线拖动/滚轮/飞行动画全部回到正常区域水平（见 §4），并叠加后续修复与当前最新稳定发布。

## 3. 版本选择与修改内容

| 版本 | 状态 | 依据 |
| --- | --- | --- |
| 5.24.2 | 基线，未采用 | 真实项目稳定复现 z9 过量瓦片、跨线拖动 5–7 FPS、tens of ms Long Task 到秒级 |
| 6.6.0 | 已验证核心修复，未采用为最终 | 官方修复最低版本；同一相机测试 FPS/长任务明显恢复、无 z9；未完成完整回归 |
| **6.23.0** | **最终采用** | npm 最新稳定版；包含 #8187 及 6.6 后多轮 Globe/地形/瓦片/Worker 修复；完整通过本轮地图、动画、UI 和构建验证 |

未直接测试 6.22.0；6.23.0 是其后续稳定版并额外含 hillshade 修复。没有升级其它 npm 依赖或新增地图库；`npm install maplibre-gl@6.23.0 --save-exact` 只引起 MapLibre 6.23.0 及必要传递依赖变化（如 pbf 4→5、bidi-js 新增），最终 `npm ci` 通过。

| 修改文件 | 本轮改动 | 原因 / 风险 |
| --- | --- | --- |
| `package.json`、`package-lock.json` | `maplibre-gl` 精确锁定 `5.24.2 → 6.23.0` 及锁文件传递依赖 | 采用上游修复。6.x 是 ESM-only、内部 Camera 重构；本项目未访问 `.transform`，无其它新增类型错误 |
| `src/features/map/mapController.ts` | 仅把两处 `map.isEasing()` 改成公开的 `map.isMoving()`，并加注释 | 6.x 的 `Map` 公共类型不再暴露 `isEasing()`。`easeTo()` 同步把 Camera `_moving` 置 true，实测动画期间 `isMoving=true`、结束 false。注意 `isMoving()` 也覆盖用户手势，`resetGlobeView` 的早退条件语义略宽于旧内部 easing 判断；实际放大/复位动画回归通过 |
| `src/features/map/globalMapPrewarm.ts`（上一轮新增文件的兼容补充） | `import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'`，在 `prewarm()` / 首个 Map 前幂等调用 `setWorkerUrl(workerUrl)` | 6.x ESM Worker 用 `import.meta.url` 找相对 `maplibre-gl-worker.mjs`，经 Vite 预构建/打包会失配并出现 “Worker failed to load”。使用 Vite 正式资源 URL 后 dev 与 build/preview 均正常。没有覆盖 `workerCount` |
| `docs/delivery/MAP_RESOURCE_PREWARM_LIFECYCLE.md` | 补充 6.23 的 Worker URL 说明与复测结果 | 避免旧“没有 setWorkerUrl”陈述误导 |
| `docs/delivery/MAPLIBRE6_ANTIMERIDIAN_REPORT.md`（新增） | 本报告 | 留档 |

`vite.config.ts` 未改动：最终用 `setWorkerUrl(?url)` 解决，未采用 `optimizeDeps.exclude` 的额外绕过。生产构建确认生成 `dist/assets/maplibre-gl-worker-twojjfEQ.mjs`（506,608 字节）且 `maplibre-vendor` 中浏览器 URL 指向该资源；dev 与 build preview 均无 Worker 加载错误。

## 4. 修复后性能对照（6.23.0）

### 4.1 真实拖动 / 缩放 / 飞行（相同脚本、同一 RTX 4060、硬件 WebGL）

| 场景 | 5.24.2 FPS | 6.23.0 FPS | 5.24.2 帧 p95 | 6.23.0 帧 p95 | 5.24.2 Long Tasks | 6.23.0 Long Tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 东亚正常区域拖动（对照） | 238.89 | 237.05 | 4.4ms | 4.4ms | 0（最长 0） | 0（最长 0） |
| 东侧→跨越 +180° 拖动 | 6.17 | **237.31** | 487.3ms | **4.4ms** | 24（最长 3340ms） | **0** |
| 西侧→反方向跨越 -180° 拖动 | 5.79 | **234.15** | 500ms | **4.7ms** | 24（最长 3393ms） | **0** |
| 问题视角附近滚轮放大 | 7.39 | **230.39** | 820.8ms | **5.3ms** | 51（最长 36380ms） | **0** |
| flyTo 跨越日期变更线 | 1.16 | **237.42** | 466.7ms | **4.5ms** | 4（最长 4506ms） | **0** |

6.23.0 最终交互 p99 分别为 8.1 / 8.3 / 8.4 / 6.5ms，最大帧 8.4 / 12.8 / 16.7 / 9.6ms，均无 >50ms 帧。正常区域拖动与修复前后基本一致（240Hz 显示上限内的噪声）。这是本轮最直接、最稳定的验收证据：问题视角不再出现持续低帧/秒级主线程 Long Task，跨越及反方向跨越都恢复正常。

### 4.2 官方参数静止保持 30s（12×2.5s 窗口，完整默认项目图层）

代表性 dev 运行（Baseline `map-lifecycle` 全图层、final `full-longtask`）：

| 指标 | 5.24.2 | 6.23.0 |
| --- | ---: | ---: |
| 首个 2.5s 窗口 FPS | 172.37 | 233.12 |
| 30s 总平均 FPS（240Hz 上限） | 228.4 | **239.3** |
| 最差窗口 p95 | 12.5ms | **4.4ms** |
| 最差窗口 p99 | 41.7ms | **6.4ms** |
| >50ms 的 rAF 间隔总数 | 1 | 1（62.2ms，首窗单次） |
| 主线程 Long Tasks 总数 / 最长 | 3 / 60ms | **0 / 0** |
| 首窗 z9 瓦片请求 | **22** | **0**（仅 z5–z8） |

重复与生产预览：5.24.2 另有全图层首窗 **151.8 FPS、p95 12.7ms、p99 58.6ms、z9=22**；6.23.0 另两次首窗为 **182.65 FPS（dev）**、**192.35 FPS（生产 `dist` preview）**，最差窗口 p95 5.2ms、p99 12.5ms，均无 Long Task、无 Worker load error、首窗无 z9。6.23.0 其中一次运行出现首窗单帧 270–304ms（首次瓦片上传阶段）的离群值，但随后所有窗口稳定 239–240 FPS，未复现持续病理性渲染；没有用该离群值宣称静止首帧一致改善。

**如何解读：** 该 RTX 4060/240Hz 环境比 Issue 报告者的机器强，静止时基线仍能在两次瓦片选择错误之间回到显示器上限，所以仅看“平均 FPS”会掩盖间歇冻结；真实拖动/滚轮/飞行会立即持续落入 1–7 FPS、数十 ms 到秒级 Long Task，且 z9 过量瓦片是可重复的根因级信号。升级后这些指标全部恢复到正常区域水平。对 5.24.2 不把个别首帧最大耗时当独立结论；最可靠指标是跨线交互、主线程 Long Tasks 与瓦片层级。

### 4.3 普通经度区域回归（6.23.0，相同 Globe、zoom 5.5、pitch 60、bearing 270）

| 区域（中心） | FPS | 帧 p50 | 帧 p95 | 帧 p99 | >50ms / Long Tasks |
| --- | ---: | ---: | ---: | ---: | ---: |
| 欧洲（10,50） | 239.40 | 4.2ms | 4.4ms | 4.5ms | 0 / 0 |
| 东亚（135,35） | 240.18 | 4.2ms | 4.3ms | 4.5ms | 0 / 0 |
| 北美（-100,40） | 240.32 | 4.2ms | 4.4ms | 4.4ms | 0 / 0 |
| 南美（-60,-15） | 240.24 | 4.2ms | 4.3ms | 4.4ms | 0 / 0 |
| 非洲（20,0） | 239.88 | 4.2ms | 4.4ms | 5.4ms | 0 / 0 |
| 印度洋（75,-20） | 239.90 | 4.2ms | 4.3ms | 4.5ms | 0 / 0 |

未观察到版本升级导致的正常区域实时渲染退化。

## 5. 功能与工程回归

### 5.1 工程验证

- `npm.cmd run typecheck`：通过（exit 0）。第一次用 6.6.0 检查只报两处 `isEasing` 不存在；兼容修改后 6.6.0 与 6.23.0 类型检查均通过。
- `npm.cmd run build`：通过（exit 0）。仅既有 Vite “chunk >500kB”非阻断提示；最后确认产物含独立 `maplibre-gl-worker-*.mjs`，preview 可正常返回 Worker 资源。
- 仓库没有 `npm test`/lint 脚本；没有声称执行过不存在的测试。自动化验证脚本、JSON 记录、截图均在仓库外，不进入提交。

### 5.2 真实浏览器地图/UI 回归（6.23.0 dev，硬件 WebGL，正常动画偏好）

- 封面加载并进入档案地球成功；初始相机 Globe / [42,30] / zoom2.55 / pitch36 / bearing -10；底图、卫星、云层、路网、标注、路线 6 个源正常创建，6 个地点挂卡出现。
- `放大地球`：点击后 80ms 内 zoom 正在变化且 `map.isMoving()=true`、`controller.isCameraAnimating=true`，结束后 3.55、`moving=false`、`animating=false`、DOM 读数 Z3.55；证明新 `isMoving()` 兼容分支能收到 moveend 并清状态。
- `回到默认全球视角`：动画期间 moving/animating=true，结束后回到 2.55/36/-10，moving/animating=false，读数 Z2.55。旧 `isEasing` 语义替换没有使相机动画卡死。
- 菜单打开、地图工具 tab 切换、搜索框存在；地球自转开关 ON 后 900ms 中心经度从 42.9734°→46.0756°（约 3.10°，约 3.45°/s），关闭成功；3D↔2D 投影开关能到 `mercator` 再回 `globe` 并结束动画。
- 点击「无锡」地点挂卡：选中样式 1 个，地点档案抽屉打开、标题“无锡”；截图已保存为仓库外验证证据。
- 已检查 `s.exceptions=0`、控制台无 error/warn。
- 既有预加载/缓存兼容复测（6.23）：非地图页空闲后 `globalPrewarm=ready, source=idle`，创建 1 个 MapLibre Worker；首次进图新增云层 Worker，离开后 MapLibre Worker 保留、云层 Worker 按原策略终止；二次进图/切路由无额外 MapLibre Worker 创建。instant-sat 命中继续增长、无异常。上一轮未提交工作未被升级破坏。

### 5.3 生产构建预览

用最终 6.23 产物的 `vite preview`（127.0.0.1:4173，真实浏览器 + GPU）在相同官方参数运行：无 Worker 加载错误、无控制台 error/warn，首窗 192.35 FPS、最差窗口 p95 5.2ms，后续回到 240 FPS。说明 Vite 产物中的显式 Worker URL 不只是 dev 可用。

### 5.4 DEM / Hillshade 与未能完整验收的部分

- 应用的 DEM 探测（`public` S3 Terrarium 的 `mode:'cors'` 请求）在本受管 Chrome 环境里多次返回 `TypeError: Failed to fetch`，`terrainAvailable` 一直为 false；但 Node 侧同 URL 加浏览器 `Origin` 可 200 且返回 `Access-Control-Allow-Origin: *`，说明是当前 headless/代理网络波动，不能据此断言应用逻辑坏了或版本坏了。因应用 UI 无法点亮 DEM，默认路径的“真实 DEM 开关”未完成验收。
- 为尽量验证库层，用仓库外脚本把等价 raster-dem 瓦片经本地带 CORS 的代理注入真实 6.23 map，`map.setTerrain` 返回 true、两个 DEM 源与 hillshade 层创建、跨到 ±177° 可切换无 JS 异常；但上游 S3 代理请求不稳定/瓦片未完整加载，截图出现临时缺块，不能把该图当作接缝验收通过。**结论：DEM/Hillshade 的跨线/加载期间接缝没有在本环境取得可靠视觉结论，保留为待验收项。** 这不影响默认路径（DEM 本就默认关闭）的核心 FPS 修复结论；6.23.0 已包含官方相关的 Hillshade/DEM 修复。建议在真实桌面 Chrome + 可用 DEM 网络下，用完整默认数据做一次开启地形的跨线录屏确认。
- 未做的外部环境项：真实手机/平板、移动 GPU、蜂窝弱网、Firefox/Safari、低端 GPU；本轮只承诺当前 Windows/Chrome 硬件加速环境实测。没有修改 CSS、pixelRatio、画质或图层来换性能。
- `isMoving()` 语义较宽：用户拖动中点击“复位”可能比之前更容易中断手势/触发复位；交互回归未观察到异常，后续可考虑更精确的公开动画状态封装（不依赖内部 `_camera.isEasing`）。

## 6. 验收前 Git 状态（提交前核对）

- 验收前分支 `dev`，HEAD 仍为本轮基线 `8f270d76d94e3cc30f3097b37fbbc267a7d0b0b1`；报告编写时未产生 Commit、未 Push。随后用户验收通过并明确授权 Commit / Push，以实际 Git 历史为准。
- 开始前已有的上一轮未提交改动继续保留（不应算作本轮改动）：`src/app/App.tsx`、`src/features/map/globePreloadScheduler.ts`、`src/features/map/instantSatProtocol.ts`、`src/features/map/mapController.ts` 的预热/缓存部分、`src/features/map/globalMapPrewarm.ts`、`docs/delivery/MAP_RESOURCE_PREWARM_LIFECYCLE.md`、`docs/delivery/MAP_RENDERING_PERF_REVIEW.md`。
- 本轮新增/叠加：`package.json`、`package-lock.json`（6.23.0）；`mapController.ts` 两处 `isMoving()` 兼容替换；`globalMapPrewarm.ts` 的 `?url` + `setWorkerUrl` 兼容补充；`MAP_RESOURCE_PREWARM_LIFECYCLE.md` 的 6.23 注记；新增本报告。
- `vite.config.ts` 最终无 diff。没有改动 Supabase、Netlify 配置、环境变量、锁文件以外依赖配置或生产环境。`node_modules/`、`dist/` 与仓库外验证产物仍是忽略/未跟踪状态，不提交。
- 验证脚本/截图/JSON 与备份都在仓库外，不混入业务提交。若后续要提交，建议先由用户审阅并决定是否将上一轮预热/缓存工作与本轮升级拆分提交；本轮未自行提交。
