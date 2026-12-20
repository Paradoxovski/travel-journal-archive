# AI 辅助开发过程记录（AI Development Log）

本记录严格依据仓库真实 Git 提交历史（`7b8fa87` → `ce0491d`）、各阶段验收记录与实际协作过程整理，如实反映人机分工与关键工程决策。

---

## 一、协作模式与职责分工

- **项目所有者（人类）**：拥有 GitHub 私有仓库、Supabase 云端项目与 Netlify 站点，负责需求拍板、阶段签收、真实云端管理员账号创建、视觉方向判断及生产合并授权。
- **协作者与项目负责人（人类）**：协助组织阶段任务书、准备参考样板（`v2.1.3.html`、`v3.1.3.html`）、协调阶段审查与独立验收。
- **Antigravity（主开发 Agent）**：在单一 `dev` 分支上串行执行代码编写、数据库迁移、单元测试、无头 Chrome 端到端验证、文档编写、备份恢复实测与部署核验；严格遵守不擅自改写只读基准文档、不泄露凭据、不提前合并 `main` 等红线。

---

## 二、阶段里程碑与真实提交脉络

| 阶段 | 代表 Commit / Tag | 核心交付 |
| :--- | :--- | :--- |
| **基建与基准** | `7b8fa87` → `9b54018` | 仓库初始化与 V1.1.1 四份只读正式基准文档 + 参考 HTML 样板入仓 |
| **Phase 0（3D 地球工程原型）** | `b153370` → `eb66181`（`v1.1.1-phase-0`） | React+Vite+TS strict 初始化、MapLibre Globe、`instant-sat://` 协议与双上限缓存、四层 Marker/聚合/路线、地点抽屉、快照恢复、基础无 WebGL 目录、Netlify 部署配置及 `v2.1.3` 样板归档 |
| **CI/CD 与地图升级** | `e928c9e` → `f3f0d2e` | 从 Netlify Build Hooks 演进为 GitHub Actions + 固定版 `netlify-cli@27.31.0` 双分支严格隔离部署（`dev` Draft Preview / `main` Production）；升级 `maplibre-gl@5.24.2` 并适配本地 GeoJSON 类型 |
| **Phase 1（数据库与公开阅读）** | `9cf2a57`（`v1.1.1-phase-1`） | 7 份有序 Migration、44/44 `pgTAP` + 4/4 `READ COMMITTED` 双会话并发测试 PASS、云端建库同步、`SupabaseArchiveRepository`、`BlockRenderer` 与 `JournalReaderPage`（含三级回退） |
| **Phase 2（管理后台与媒体安全）** | `bf59bc5`（`v1.1.1-phase-2`） | Auth 登录与路由守卫、旅程/站点重排 RPC/地点/手记 CRUD、去 EXIF 双规格 WebP 上传、前置 IndexedDB 三态安全删图状态机；云端真实管理员与匿名隔离验收 PASS |
| **Phase 3（4 块编辑器与崩溃恢复）** | `d7d42ed`、`0e97c10`（`v1.1.1-phase-3`） | 4 类正文块编辑器、共用 `BlockRenderer` 实时预览、`FlashbackConfigPanel`、IndexedDB 崩溃恢复深度修复（`cachedDb` 单例、`putImmediate` 防抖窗口同步落盘、实质差异去重、吸顶工具栏） |
| **Phase 4（核心交互与检索闪回）** | `ce0491d`（`dev`） | 归档 `v3.1.3.html`、`listAllPublishedJournals()` 与 `archiveSearch.ts`、共享单实例 `GlobeCoverOverlay`、主菜单实时搜索/时间线/图层/关于、无 WebGL 双视图、`FlashbackOverlay` 三档节奏与无阻塞降级、阅读页灯箱、高 DPI 与背面标记防误触 |
| **Phase 5（验收、备份与交付）** | 当前 `dev` | 跨阶段集成回归、云端匿名权限与构建/历史密钥扫描、部署缓存与冷热加载验收、云端只读备份 + 孤立文件体检 + 本地隔离空库 7 份 Migration 恢复实测、全套交付文档编制 |

---

## 三、关键技术决策演进与排障案例

1. **MapLibre 5.16.0 → 5.24.2 升级与 API 核验**：核验 `.d.ts` 后将 `maxParallelImageRequests` 改为顶层 `setMaxParallelImageRequests(24)`（拒绝样板中误写入 `MapOptions` 的做法）；升级至 `5.24.2` 后在 `routeLayer.ts` 补齐本地 RFC 7946 接口适配移除的全局 `GeoJSON` 命名空间。
2. **双分支部署严格隔离**：最初尝试 Build Hooks，后续调整为 GitHub Actions + 固定版 `netlify-cli@27.31.0` 配合 `netlify.toml` 中 `ignore = "exit 0"`，彻底避免 Netlify 原生重复构建，同时以分支条件强制确保 `dev` 推送永不触发生产 `--prod`。
3. **Windows 环境排障**：适配 PowerShell 5.1 语法差异；避开 WinNAT 保留端口段（`54307–54406`），将本地 Supabase 端口平移至 `55320–55329`；针对本机代理重置 TCP `5432` 问题，远程只读核查统一走 HTTPS 443 通道 `supabase db query --remote --read-only`。
4. **编辑器崩溃恢复 5 处真实缺陷修复（`0e97c10`）**：通过 IndexedDB 原始记录 E2E 测试捕捉到防抖窗口内刷新丢数据与 50ms 竞态，以 `cachedDb` 单例、`putImmediate` 与 `hasMeaningfulSnapshotDiff` 彻底修复。
5. **产品范围与视觉重构冷静拆分**：Phase 4 功能验收通过后，项目负责人认为美术表现与空间感仍需深度提升，明确决定**不在 Phase 5 仓促返工视觉**，将视觉与空间设计重构列为独立的后续专项工作。
