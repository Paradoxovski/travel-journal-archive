# 旅行手账档案馆 · 产品原型样板目录（Prototypes）

本目录用于集中管理与版本化归档项目的设计探索样板。**所有 HTML 样板仅作为产品体验与视觉交互参考，绝不直接用于生产构建或上线。**

---

## 一、当前有效样板

| 版本 | 文件路径 | 状态 | 归档日期 | 字节大小 | SHA-256 |
| :--- | :--- | :---: | :--- | ---: | :--- |
| **`v2.1.3`** | [`v2.1.3.html`](./v2.1.3.html) | **当前有效** | 2026-12-20 | `1,196,631` | `DF463B95D19019251E0298D518F85BE4D5B6FC5CD6E9B30354A16E7F23420FC7` |

### 当前有效入口方向（「地球本身就是入口」）

`v2.1.3.html` 确立了当前认可的三阶段连续体验（全部共享同一个单实例 MapLibre 3D 地球）：

1. **进场加载阶段（Intro Preloader）**：线框经纬织球 + 地平线光弧 + 曙光扫掠 + 实时资源遥测进度条。
2. **地球封面阶段（Editorial Cover Overlay）**：纯黑顶部渐隐遮罩、极简顶栏（探索地球 / 日本秋行 / 欧洲与冰岛 / 关于）、左上叙事文案、底部实时自转且可自由拖拽的 3D 地球、桌面端经纬度坐标瞄准镜（点击地球任意坐标无缝飞入）。
3. **档案馆主体阶段（Archive Globe View）**：平滑镜头飞入、地球微缩地标 + 四象限避让扇形相纸挂卡、深色暗夜液态玻璃（Obsidian Glass）地点详情卡与右侧控制菜单、回忆闪回与全屏深色画廊阅读页；同时支持点击品牌胶囊或最远端连续下滑滚轮平滑返回封面。

### 主要变化摘要（相对 V1.1.1 历史样板）

- **入口方向升级**：以「地球本身就是入口」替代早期推门/门铃构想，并新增三阶段连续转场。
- **视觉语言演进**：从「暖米白纸感抽屉 + 复古宋体 + 红色虚线邮戳 + 暖金色强调」全面转向「暗夜黑曜石液态玻璃 + Inter / JetBrains Mono + 纯白画廊薄边扇形相纸 + 极克制朱砂红微圆点」。
- **地图视觉增强**：新增程序化 3D 球面云层协议（`clouds://`）、Mapterhorn 地形 DEM 与山体阴影、微缩实景 3D 地标 WebP 模型、四象限智能防碰撞扇形挂卡。
- **保留的核心契约**：仍沿用 8 表精简模型、相对媒体路径、UUID 级 `MapBrowsingSnapshot`、`Location` 挂卡与一地多篇、手记级 `node_type = 'special'` 与 4 类正文 Block 契约。

---

## 二、历史版本与入口变更记录

| 版本 / 方案 | 文件位置 | 当前状态 | 备注 |
| :--- | :--- | :---: | :--- |
| **V1.1.1 技术校订样板** | [`../travel_archive_globe_v1.1.1_demo.html`](../travel_archive_globe_v1.1.1_demo.html) | 历史参考（只读保留原位） | 因四份只读 V1.1.1 正式基准文档（`ENGINEERING_BREAKDOWN_v1.1.1.md`、`DATABASE_SCHEMA_v1.1.1.md`）及 `src/features/map/styleConfig.ts` 注释引用该原路径，为避免断链**保留在 `docs/reference/` 原位**，不移动、不覆盖、不删除 |
| **旧推门 / 门铃入口构想** | 历史讨论与项目方案储备章节 | **已被 `v2.1.3` 取代** | 不再作为后续开发默认设计依据，相关历史资料保留备查 |

---

## 三、版本管理规范

1. **递增命名，只增不覆**：后续新样板统一按语义化版本号递增命名（如 `v2.2.html`、`v2.3.html`），严禁覆盖既有版本文件。
2. **历史归档目录**：`./archive/` 用于存放未来被新版本取代的历史 `prototypes/` 样板文件（迁入 `archive/` 时需同步更新本 `README.md`）。
3. **保留既有文档引用**：未经项目负责人明确授权并同步更新引用路径前，不得移动或删除 `../travel_archive_globe_v1.1.1_demo.html`。

---

## 四、原型与生产工程边界提醒

不得将 `v2.1.3.html` 中的以下原型实现直接照搬进正式项目：

1. **外部 CDN 与样式方案**：样板引入了 Tailwind CDN、Google Fonts CDN、MapLibre CDN；正式工程继续坚持 React + Vite + TypeScript strict + CSS Modules + Design Tokens + 本地锁定 `maplibre-gl@5.16.0`。
2. **内联 Base64 资源与第三方服务**：样板内联了大批 Z0–Z2 Base64 瓦片、手记图片及 3D 地标 WebP，并直连 `https://tiles.mapterhorn.com/tilejson.json`；正式工程严禁打包未授权瓦片或内联大批 Base64，新增外部瓦片/DEM 服务前须先核实许可与国内连通性。
3. **可选外部脚本引用**：`v2.1.3.html` 第 1644 行引用了同目录 `./landmark_models_v1_1_1_8.js`（源目录 `d:\旅行手账网站设计\` 中未附带该文件，样板第 3740 行已通过内置 `LANDMARK_MODEL_ASSETS` 兜底，不影响打开参考）。
4. **硬编码与全局状态**：样板中的硬编码日本单旅程聚合（`JAPAN_CLUSTER_LNGLAT`）、全量预加载数百张卫星瓦片（最高 60s 阻塞等待）、全局 `state` 与 `innerHTML` 拼接均不得进入生产代码；正式版须基于现有 `MapController` / `instantSatProtocol` / `clusterEngine` / `routeLayer` / `PublicArchiveRepository` 架构增量演进。
5. **`maxParallelImageRequests: 32` 误入 `MapOptions`**：`v2.1.3.html` 第 2526 行仍将该属性写入 `new maplibregl.Map(...)`，正式工程须继续使用已核验的全局函数 `setMaxParallelImageRequests(...)`。
