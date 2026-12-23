# AGENTS.md — 旅行手账档案馆协作规范

本文件适用于所有在本仓库工作的 AI Agent（包括本机的 DeepSeek Harness 与另一台电脑上的 Antigravity / Gemini）及协助开发的成员。目标是共享同一套事实来源、修改边界和交接方式，而不是替代产品文档或重复实现细节。

**规则优先级：** 用户本次明确授权与要求 ＞ 本文件 ＞ README / 交付文档中的操作说明 ＞ 历史基准与原型。若新任务与现有规则冲突，先记录冲突并请用户裁决，不静默覆盖重要约定。

## 1. 工作区、工具与启动

- **项目根目录：** 始终以本仓库的根目录作为工作区。DSH 本机的检出位于 `C:\0AFTERrun\Project\travel-journal-archive`；协作者电脑使用自己的本地克隆根目录。不要把某一端的绝对路径写入业务配置，也不要假定另一端存在相同盘符或目录。不移动项目、不重新 Clone、不创建第二份工作副本。
- 修改前先读取本文件、相关源码、配置和文档。先确认真实实现，再提出或实施修改；不要凭文件名、旧文档或习惯推断。
- 使用项目锁文件对应的 **npm + Node.js 22**。DSH 本机已安装便携版 Node `v22.24.0`（`C:\0AFTERrun\Project\.tools\node-v22.24.0-win-x64`）与 npm `10.9.9`；协作者使用其本机 Node 22，不要求 `.tools` 同路径。不要用 Harness 内置的 Node 24 运行项目脚本。
- 本项目使用 `package-lock.json`（lockfile v3），不引入 pnpm/yarn。依赖必须按锁文件安装：`npm ci`；不随意升级、重生成锁文件或新增大型依赖。

在 DSH 本机的 Windows PowerShell 5.1 新终端中，可仅在当前进程启用项目工具，再运行脚本（本机 `npm.ps1` 被执行策略拦截，故用 `npm.cmd`）：

```powershell
$env:Path = "C:\0AFTERrun\Project\.tools\node-v22.24.0-win-x64;$env:Path"
Set-Location -LiteralPath "C:\0AFTERrun\Project\travel-journal-archive"

npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd run dev -- --host 127.0.0.1 --port 5173
npm.cmd run preview -- --host 127.0.0.1 --port 4173
```

- `dev` 是 Vite 本地开发；`typecheck` 是 `tsc --noEmit`；`build` 已包含 typecheck 和 Vite 构建；`preview` 服务 `dist/`。
- 当前**没有** `test`、lint 或前端测试脚本。不要声称运行了 `npm test`；需要自动化验证时按任务授权另建验证，不将临时脚本混入业务提交。数据库 pgTAP 需隔离本地 Supabase 栈，详见 §8。
- 不安装无关工具，不无必要修改系统 PATH、注册表、全局包或执行策略。发现环境阻碍时优先用进程级方式解决并如实记录。

## 2. 项目现状速览

本节只帮助快速定位，不能替代实际代码；最近核对时间与基线见文末。

- **产品：** “旅行手账档案馆”是以真实 3D 卫星地球为入口、经纬度为索引的个人旅行档案馆。访客匿名只读公开内容；项目所有者/白名单管理员通过后台维护旅程、地点、手记与媒体。
- **核心关系：** 已发布手记关联一个或多个地点；只有至少关联一篇已发布手记的地点才进入地图挂卡/公开画廊关联。旅程通过有序 `trip_stops` 串联地点，但有站点不等于有挂卡。手记正文是离散、可排序的 JSONB 块；`flashback_config` 是手记级播放配置，不是正文块类型。
- **公开端已实现的主路径：** 共享 3D 地球封面 → 档案地球/地图工具 → 旅图橱窗/地点档案抽屉 → 手记阅读；含实时搜索、时间线、路线/图层、四类正文块、Special 闪回、图片灯箱、浏览快照恢复、直链三级回退及无 WebGL 的 `ArchivalDirectory` 静态降级。
- **管理端已实现的主路径：** Supabase Auth 登录与 `private.admin_users` 白名单 → `/admin/*` 概览、旅程/站点、地点、手记编辑器、媒体库；含排序 RPC、草稿/发布、IndexedDB 崩溃恢复、浏览器端去 EXIF 双规格图片处理、安全删图状态机、媒体文件夹与批量上传。
- **技术栈（实际锁文件）：** React `19.3.1` + React DOM `19.3.1`、React Router DOM `7.18.8`、Vite `6.4.6`、TypeScript `5.9.3` strict、MapLibre GL JS `5.24.2`（package.json 精确锁定）、Zustand `5.1.0`、`@supabase/supabase-js` `2.120.1`、`netlify-cli@27.31.0`（devDependency）。样式为 CSS Modules + 全局 Design Tokens，无 UI 框架/额外状态库。
- **技术形态：** 纯前端 SPA，无自建业务后端或 Edge Functions。浏览器经 Supabase 官方客户端直接访问 PostgREST/Auth/Storage；权限由数据库 GRANT、RLS、受控 RPC 和 Storage Policies 强制，不靠前端隐藏按钮。
- **代码布局：**
  - `src/app/` 路由与全局样式；`src/pages/` 页面；`src/components/` 通用组件；`src/stores/` Zustand；`src/lib/` Repository、Supabase、Storage、数据库类型；`src/types/` 领域/JSONB/地图/快照契约；`src/utils/`、`src/hooks/` 小型公共工具。
  - `src/features/map/` 封装唯一 MapLibre 实例、GPU 地球/星空/云层、DEM/瓦片协议/缓存、分级预加载、Marker 聚合与路线；`MapCanvas` 对外暴露命令式句柄，React 页面不直接 `new Map()`。
  - `src/features/{cover,gallery,locations,journals,flashback,navigation,archive}/` 为公开体验；`{admin,editor,media}/` 为后台/编辑/媒体能力。`gallery` 的 `TravelGalleryPanel` 用真实公开图片，有 `locationId` 才允许定位揭晓，无定位只静赏。
  - `supabase/migrations/` 为数据库结构真源；`supabase/tests/` 为 SQL 测试；`scripts/` 为运维备份/体检脚本；`docs/` 为历史基准、参考原型与交付文档。
- **状态边界：** 相机/地图运行时由 `MapController` 管理，禁止逐帧把相机写入 Zustand；`useBrowsingStore` 只保留 UUID 级跨页状态和一次性内存快照；`useAuthStore` 只存派生登录态，不复制 Supabase Session；`useTransitionStore` 管阅读转场防重入。IndexedDB 仅用于编辑器崩溃恢复与删图清理恢复。

## 3. 事实来源、历史文档与已知漂移

1. **当前事实：** 最新实际 `src/`、`supabase/migrations/*.sql`、配置、锁文件、Git 提交与运行结果。若新提交与本文速览不同，以新提交的实际代码为准，并同步修正规范中的稳定事实（先获文档修改授权）。
2. **`docs/baseline/v1.1.1/`：** V1.1.1 设计基准的历史快照，保留设计理由、数据契约和坑点，但其中“待实施/待测试/未来阶段”的状态、旧版本号（如 MapLibre 5.16.0、PG 15+、仅 7 公开表等）不能当作当前进度或版本。README 称其为只读正式基准；**不得擅自修改或删除**。需要澄清时在任务允许的文档中添加说明，不改历史原文。
3. **旧串行约定已被本次授权更新：** baseline 的 `ENGINEERING_BREAKDOWN` §8.1/§9.1 曾限定单 Agent 串行、仅 `dev` 直接开发。项目所有者在本阶段明确允许两个 Agent 在不同模块并行，并采用 `feature/*`、`fix/*`；并行必须遵守 §6 的协调规则。该历史文本不删除，但协作行为以本文件为准。
4. **README 与 `docs/delivery/`：** 适合了解产品、命令与既往交付。README 的功能概览、依赖版本与迁移清单已同步到当前 `dev`（10 份迁移、公开互动、账号与闪回重设计）；`docs/delivery/` 的旧阶段交付细节仍可能滞后。备份脚本的固定列清单尚未覆盖所有新列，不能把旧“全量恢复已实测”外推到新结构。
5. **`docs/reference/prototypes/`：** 所有 HTML 样板仅用于体验/视觉参考，只增不覆，绝不直接进入 Vite 生产构建，不照搬 CDN、内嵌 Base64 瓦片、硬编码旅程或旧 API 写法。
6. **仓库不能证明线上状态：** 迁移/工作流写入 Git 不代表已应用到现有 Supabase/Netlify；线上配置、密钥、RLS 实际状态须由用户授权后用合适工具只读核对。不要用本地源码推断或重放线上管理操作。

## 4. 开发约定

- **任务范围内默认可以做：** 阅读项目；按授权创建或修改业务代码、组件和文档；执行本地开发、类型检查、构建及必要测试；提出修改方案、提交建议和验收报告。涉及提交/推送、云端写入或生产配置等，仍须遵守下文及 §7 的单独授权边界。
- 先沿用现有 React/Vite/TS/CSS Modules/Zustand/MapLibre/Supabase 体系；不为局部需求引入第二套框架、状态库、地图库或大型 UI 依赖。确需新增/升级依赖时先说明必要性与体积/锁文件影响并取得授权。
- TypeScript 严格模式含未使用局部变量/参数等检查；不以 `any`/`@ts-ignore`/删检查来掩盖问题。构建告警需区分阻断错误与非阻断提示，报告真实结果。
- 保持模块边界：
  - 只有 `src/features/map/` 直接依赖 `maplibre-gl`；其他层通过 `MapCanvasHandle`、领域对象与类型通信。地图核心不直接访问 Supabase，不在状态更新时反复销毁/新建地图。
  - 页面不拼装跨模块的复杂数据库联表；公开读取统一经 `PublicArchiveRepository` / `archiveRepository`。当前活动实现是 `supabaseArchiveRepository`，Mock 仅显式测试/参考，不是缺配置时的自动回退。修改公共接口/字段须同步接口、Supabase 实现、Mock 及类型。
  - 公共 UI 外壳、Design Tokens、共享组件及 `BlockRenderer` 被多处复用，先查引用再改；不要复制出第二套分叉实现。
- **四类正文块契约：** `heading`（level 2/3 + 非空 text）、`text`（非空 content）、`image`（media_id + 可选 caption/aspect_ratio）、`dual_image`（恰 2 项）。手记级 `flashback_config` 为 `{default_preset?: slow|cinema|fast, items?: [...]}`，不是第五种块；只有 `node_type='special'` 且配置可播才触发，失败/无图必须能跳过正文，不阻塞阅读。改契约先协调数据库约束/触发器、TS 类型、Repository、编辑器适配和渲染器。
- 公开浏览快照只保存 UUID 与视图状态，不保存 slug；离页前保存，消费一次即清；直链返回顺序为“主地点 → 首个关联地点 → 全球默认”。不要用旧状态覆盖新页面状态。
- 不退步既有可访问性/降级/响应式与中文界面行为；不为了通过测试而删除测试、跳检查或改业务逻辑。真实外部服务波动与应用缺陷分开记录。

## 5. Git 协作机制

### 分支与开发方式

| 分支 | 用途 |
| --- | --- |
| `main` | 已验收稳定版本；**只有用户明确验收并授权后才可更新** |
| `dev` | 日常集成与待验收；`origin/dev` 是协作最新基线 |
| `feature/<短主题>` | 独立功能开发，从最新 `dev` 建分支 |
| `fix/<短主题>` | 独立缺陷修复，从最新 `dev` 建分支 |

允许双方并行开发不同模块，但每个任务必须边界清楚。独立功能优先在自己的功能/修复分支完成并自测；进入 `dev` 的方式（合并、PR 或用户指定流程）及具体 Commit/Push 必须得到用户当次明确授权。纯文档/小任务可按用户指示在指定分支工作，不因此自行发起提交。

### 每次开始前

1. `git status --short --branch`：先看当前分支、未提交改动、是否已经有人在工作，不覆盖或带入别人的改动。
2. 获取远端最新引用并比较，不假设其他电脑没有新提交：`git fetch origin --prune`、`git rev-list --left-right --count HEAD...origin/dev`。
3. 工作区干净且仅落后时，才可对目标分支使用 `git pull --ff-only origin dev` 快进；若已分叉或有本地改动，先保存/报告并分析，不硬重置、不盲拉、不覆盖。
4. 确认远程分支/基线与任务授权一致再修改。普通同步遇到 TLS/网络偶发失败可稍后重试；多次失败则报告，不改验证方式绕过安全要求。

### 提交、推送与冲突

- **未经用户明确授权，不执行 `git commit`、`git push`、创建/删除远端分支/Tag/Release、合并到 `main` 或修改 GitHub 仓库设置。** 任务收尾可给出建议的提交说明与文件清单，等待授权。
- 获得提交授权后，沿用语义化风格（如 `feat(map): ...`、`fix(media): ...`、`docs(agents): ...`），一个提交只含本任务必要改动；绝不提交 `.env.local`、真实密钥、`node_modules/`、`dist/`、`backups/`、验证截图或临时脚本。
- **禁止 `git push --force` / `--force-with-lease` 覆盖共享历史；禁止用 `git reset --hard`、`git clean -fdx` 等破坏性命令处理普通同步问题。**
- 推送被拒绝或发现远端有新提交：先 `git fetch` 并检查远端差异；保留双方提交，在工作分支或经确认的整合分支中非破坏性整合并重测。需要改写共享 `dev` 历史时先取得明确同意，不擅自强推。
- 冲突先看双方修改意图与相关代码/契约，不用 `--ours`/`--theirs` 整片覆盖；数据契约、业务语义或无法两全时向用户说明冲突点并请协调。不要删除他人提交/分支；已集成问题优先考虑 `git revert`（需授权）。
- 推送副作用：**向 `dev` 推送会触发 GitHub Actions 的 Draft Preview 部署；向 `main` 推送会触发生产部署**（见 §7）。任何授权必须明确包含要推送的分支及理解该影响；没有 Push 授权就不会有本次部署。
- 不自行创建新阶段、Release 或修改历史文档来掩盖冲突。任务范围以用户原话为准，完成后停止等待验收。

## 6. 并行协作与文件边界

- 并行按**模块**划分，不按同一文件的零碎行并行改。任务开始用交接单或简短消息公开：目标、分支/基线、预计修改目录、是否影响数据库/公共契约、预计验证。
- 下列属于**共享热点**，改前必须协调并告知另一方；在用户已授权本次推送后，必要时由一人先完成并推送、另一人再拉取：
  - 地图/总页面：`src/pages/MapPage.tsx`、`src/pages/JournalReaderPage.tsx`、`src/features/map/*`（含 `MapCanvas`、`MapController`、云层/瓦片/预加载）、`src/types/map.ts`。
  - 领域与数据契约：`src/types/{domain,blocks,snapshot}.ts`、`src/lib/archive/*`、`src/lib/supabase/{client,authApi,adminApi}.ts`、`src/lib/db/database.types.ts`。
  - 全局/公共 UI：`src/app/router.tsx`、`src/app/styles/tokens.css`、`src/stores/*`、`src/components/*`、`src/features/journals/BlockRenderer.tsx`、`src/features/journals/JournalMetaHeader.tsx` 等跨功能组件。
  - 工程配置：`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`netlify.toml`、`.github/workflows/*`、`.env.example`、`.gitignore`、所有 `supabase/migrations/*` 与数据库/Storage 契约。
- 数据库结构、公共接口/契约或全局状态变更要**先协商、后编码**；不能在同一时间段各自加冲突的迁移、字段、枚举或排序规则。新迁移按时间戳追加，谁先合并谁占用顺序，另一方基于最新 `dev` 重排其尚未合并迁移并重验，不覆写已共享迁移。
- 独立功能分别本地测试，完成并获授权后再集成；集成者先拉最新并重跑类型检查/构建及相关验证，再交付。若两人确需改同一文件，明确先后顺序或由一人代为整合，另一人复核。

## 7. 本地配置、Supabase 与 Netlify 边界

### 本地环境与公开配置

- `.env.local` 是每台电脑自己的私有本地文件，被 `.gitignore` 的 `*.local` 忽略；**GitHub 不会同步它**，也不得提交、贴出、截图、写入报告或用脚本打印真实值。另一台电脑/协作者各自维护自己的本地配置。
- `.env.example` 只维护变量名、空值/非敏感示例与注释，不写真实项目秘密。模板当前公开项：
  - `VITE_SUPABASE_URL`：Supabase 项目 URL，公开客户端地址。
  - `VITE_SUPABASE_PUBLISHABLE_KEY`：仅 `sb_publishable_…` 客户端 key，设计上可进浏览器；安全性依赖 RLS。
  - `VITE_MEDIA_BUCKET`：公开媒体桶名，缺省 `journal-media`；仅确需改实际桶时才变。它只是客户端路径名，迁移/策略中的 `journal-media` 是硬编码的，目标桶、Storage RLS 与生产配置必须另行经授权安全配置，不能仅改这个变量就宣称切换完成。
- **所有 `VITE_*` 值都会进入浏览器 bundle，绝不视为秘密。** 不编造 URL/key，不把真实密钥写入 `VITE_*`，不把 `sb_secret_…`、旧 `service_role` JWT、数据库密码、Postgres 直连串、Supabase access token、`NETLIFY_AUTH_TOKEN`、GitHub Actions secrets 等放进前端、`.env.local`、源码、文档、Git、构建日志或聊天/报告。
- 本地 `npm run dev` 使用公开配置直连现有 Supabase；`vite.config.ts` 与 `netlify.toml` 的反代示例被注释且非默认，不因网络偶发失败擅自启用、改指别的项目或伪造本地后端。需要读取现有云端公开配置时优先既有授权方式；遇到登录缺口只报告需用户完成，不索取凭据。
- 本地 `node_modules/`、`dist/`、`.env.local`、`backups/` 为被忽略产物；不提交，也不在业务配置或可移植文档中硬编码本机路径，或把临时验证报告混入项目跟踪文件。本文件明确标为“DSH 本机”的环境与启动示例是有意保留的本机说明，协作者使用各自的本地路径。

### Supabase：结构、数据与密钥

- 用户是 Supabase 项目所有者。**默认只读与本地公开客户端使用**。未经明确授权，不修改生产数据库结构、不执行 Migration/重置/清库/写入、不改 RLS/GRANT/Storage 权限、不删/覆盖数据、不操作服务端密钥、不重建项目。授权只覆盖当次明确对象/环境；不能把“可本地改代码”推定为可写云库。
- 实际结构以 `supabase/migrations/` 为准，当前 **10 份有序迁移**（0001 schema/default privileges → 0002 admin/helpers → 0003 核心表/CHECK/索引 → 0004 JSONB 媒体/路径不可变触发器 → 0005 GRANT/RLS → 0006 公开视图/受控删图/重排 RPC → 0007 Storage policies → 0008 `media_folders`/`media.folder_id` → 0009 `media_folders.parent_id` 嵌套树 → 0010 `journal_comments`/`media_likes` 公开互动）。**生产迁移状态（2026-12-24 已核对）：目标 Supabase 项目 `hmtqagnzubtxyebbzfnn` 已应用 0010，远程迁移记录包含 0001 至 0010，`public.journal_comments` 与 `public.media_likes` 已创建；两表的 RLS、策略、索引与授权已在生产库直接查询确认，此次迁移未修改此前数据库对象。该状态只表示数据库迁移已完成，不代表前端访客账户、评论或点赞功能已经实现或已启用；不得据此擅自开启相关功能。** 已共享/应用的迁移不重写，需要变更时追加新时间戳迁移并在授权范围/隔离环境验证；`supabase/seed.sql` 仅本地。仓库里有迁移不代表云端已应用，未经授权只报告差异。
- 当前数据库：7 张原公开业务表 `media/trips/locations/trip_stops/journals/journal_locations/journal_blocks` + `media_folders` + 0010 新增的公开互动表 `journal_comments`/`media_likes`，加私有 `private.admin_users`；2 个公开视图 `public_journals/location_map_cards` 均为 `security_invoker=true`。状态用 text+CHECK，无 Postgres enum。公开端只读已发布内容；匿名/普通登录对管理员维护的内容表写被 RLS 拒绝（UPDATE 可能表现 0 行）；管理员写策略走 `private.is_admin()` 白名单；0010 的评论/点赞表另有各自的 RLS 与授权（评论按已发布手记公开、点赞公开读取；登录用户仅写入/删除本人记录，管理员可协助删除）。浏览器只调公开包装 `public.is_current_user_admin()`，不暴露/直调 `private` 对象。
- 现有自建 `SECURITY DEFINER` 业务函数仅 `private.is_admin()` 与删图内层函数。未经用户明确授权，不新增/修改特权函数或放宽其 EXECUTE/GRANT/owner/search_path；如经授权新增或调整，必须固定 `search_path`、最小化 EXECUTE、保留管理员校验，不得用来绕过 RLS/GRANT。不要禁用 RLS、放宽 GRANT 或以 service_role/postgres 客户机直连来“暂时让功能跑通”。安全由数据库/RLS/Storage policy/RPC 强制，`AdminRouteGuard` 只是体验守卫，不是授权边界。
- **媒体不变量：** 引入新图片走浏览器去 EXIF/双规格处理 → 先上传两个不可变对象 → 写 `public.media`；`media.storage_path`/`thumb_path` 创建后不可改，要换图就新建媒体。`journal-media` 为公开读桶，写/删仅管理员策略。**不得直接 `DELETE FROM public.media` 或绕过 RPC 删 Storage**：删图必须先持久化 IndexedDB 清理状态（`prepared`/`db_deleted`/`unknown`）→ 调 `public.admin_delete_media_checked(uuid)`（数据库再查封面、正文块、闪回的全部引用，引用则 23503）→ 只有 DB 确认/正确恢复路径后才删 Storage，剩余路径保留重试；超时/不确定不盲删。删除 `media_folders` 只把 `media.folder_id` 置空，不等于删图。
- **JSONB 与排序：** 正文/闪回引用由 CHECK+触发器校验，媒体 `FOR KEY SHARE`、删图 `FOR UPDATE`、重排锁父/子行均为 `READ COMMITTED` 并发设计，不擅自改隔离级别假设。`journal_blocks(journal_id,sort_order)`、`trip_stops(trip_id,stop_order)` 为命名 `DEFERRABLE INITIALLY IMMEDIATE` 唯一约束，**不可用作 `INSERT ... ON CONFLICT` 仲裁键**；排序必须调用 `admin_reorder_journal_blocks` / `admin_reorder_trip_stops` 的单事务 RPC 并传完整有序 ID 集，不前端循环交换序号。`journals` 的 `draft/published/archived` 与 `permission_status='pending'` 禁发布约束不可绕开；删除文件夹/记录的影响先读 SQL 的 CASCADE/RESTRICT/SET NULL。
- 当前后台保存并非全部单事务：手记/关联地点/块写入是多个请求，上传后入库失败仅尽力回滚，媒体文件夹重排目前是并发独立 UPDATE。修改这些流程须考虑部分成功、重试/恢复顺序与一致性，不能假定全有或全无。
- 生产只读诊断/备份脚本按需使用且需用户明确授权；不把本地 seed、pgTAP 或备份恢复命令指向共享/生产库。云端角色有效权限不能仅凭迁移文档宣称，需授权后在正确环境实测。

### Netlify 与 GitHub Actions 实际部署

- **代码托管与部署链：** GitHub 存代码；实际仓库工作流是 GitHub Actions，在 `push` 到 `dev` 或 `main` 时于 GitHub 托管的 `ubuntu-latest` 上 `actions/checkout`、Node 22、`npm ci`、`npm run typecheck`、`npm run build`、检查 `dist/index.html`，再用锁定的 `npx --no-install netlify deploy --no-build --dir=dist` 上传 Actions 构建产物。`NETLIFY_AUTH_TOKEN` 与 `NETLIFY_SITE_ID` 只由 Actions secrets 注入部署步骤；前端 `VITE_SUPABASE_URL` 与 `VITE_SUPABASE_PUBLISHABLE_KEY` 取自 `vars.VITE_* || secrets.VITE_*`，`VITE_MEDIA_BUCKET` 只取 `vars.VITE_MEDIA_BUCKET || 'journal-media'`，后者没有 secrets 回退。不要把 `.env.local` 或本地登录当作 CI 凭据。
- **`netlify.toml`：** `command="npm run build"`、`publish="dist"`、`NODE_VERSION="22"`、`ignore="exit 0"`、SPA `/* → /index.html 200`、`assets` 长缓存、`index.html` no-cache。`ignore` 跳过 Netlify 原生重复构建；当前有效发布是 Actions 产物。不要为了“调试”删 `ignore`、改发布目录或触发另一套构建。
- **分支到环境（当前 workflow 实际规则）：**
  - `dev` → `deploy-dev-preview`：Concurrency `netlify-dev-preview`，`--alias=dev-preview` 的 **Draft Preview**，不是生产。
  - `main` → `deploy-main-production`：Concurrency `netlify-main-production`，`--prod` 的生产发布。`main` 只有明确验收才更新；严禁擅自触发。
- 本地 Vite 开发**不依赖** Netlify CLI 登录或 `netlify dev`。未经明确授权：不 `netlify deploy`（尤其 `--prod`）、不改正式域名/生产环境变量/站点/部署配置/账号、不删除站点、不调用 Netlify API 改状态。Netlify CLI 的登录状态只影响管理/部署命令，不妨碍本地 `dev/preview`。线上控制台/变量/域名是否与仓库一致，仓库本身不能证明；需授权工具只读核对并报告不确定性。

## 8. 验证与交付

- 默认最低验证：`npm.cmd run typecheck` 与 `npm.cmd run build`（或明确记录为何无法运行）；只改文档且不涉代码时可按任务缩小，但最终仍复核 `git diff`/状态。
- 涉及交互/视觉/地图/鉴权/媒体/路由的变更，除类型/构建外，执行与风险相称的真实浏览器或集成冒烟，记录环境、路径、观察与未测项。外部地图瓦片/地形网络偶发 `ERR_CONNECTION_CLOSED` 与应用代码错误分开报告，不能隐瞒。
- 涉及 SQL/RLS/RPC/Storage 的变更，仅按授权在隔离环境撰写/运行/报告测试；仓库当前只有 `plan(44)` 的旧 pgTAP 套件，未覆盖后来新增的媒体文件夹等，且不在 npm/CI 中自动执行。不得把“未运行/未覆盖”写成通过。
- 收尾报告至少列出：任务/范围、实际改动文件、执行的验证与结果、未执行项和原因、云端或系统侧影响、遗留风险、是否提交/推送。若授权提交，提交后再核对分支/上游/工作树并写实际 SHA。
- 每次可交付开发/调查结束后，按 [协作交接模板](docs/COLLABORATION_HANDOFF_TEMPLATE.md) 给对方一份简短交接；只写事实与必要证据，不放真实密钥、本地 `.env.local` 值、个人隐私或大段日志。无变化的栏目写“无/不适用”，不以“应该”“大概”代替验证。

---

**最近事实核对：** 2026-12-21，`dev` = `3f4a89e3e55abfa5db6a9c1d2de2566d441d4146`。该 SHA 只是修订时的观察，不是永久开发目标；实际分支状态与实现以最新 Git 与源码为准。
