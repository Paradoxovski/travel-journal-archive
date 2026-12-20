# 数据备份、体检与恢复指南（Backup & Recovery）

本文档说明「旅行手账档案馆」的备份范围、常用脚本、从空库恢复的完整步骤，以及 Phase 5 的真实隔离恢复实测结果与边界声明。

---

## 一、备份内容范围

| 资产 | 来源 | 是否纳入 Git | 说明 |
| :--- | :--- | :---: | :--- |
| 数据库表结构与策略 | `supabase/migrations/*.sql`（7 份） | 是 | 唯一正式结构真源，顺序不可更改 |
| 7 张公开业务表数据 | `scripts/backup-archive.mjs` 导出 `data/*.json` 与 `restore-data.sql` | 否（`backups/` 已忽略） | `media`、`trips`、`locations`、`trip_stops`、`journals`、`journal_locations`、`journal_blocks` |
| Storage 媒体文件 | `scripts/backup-archive.mjs` 下载 `storage/journal-media/**` | 否 | 同步导出 `data/storage_objects.json` 与逐文件 SHA-256 |
| 前端环境变量清单 | `.env.example` | 是 | 仅保留变量名，不含实际值 |
| 认证账号与白名单 | `auth.users` / `private.admin_users` | 否 | **脱敏导出绝不包含密码哈希**；需通过 Supabase Dashboard 物理备份或重建管理员账号 |

---

## 二、执行只读备份与孤立文件体检

```bash
# 1. 只读备份云端真实业务数据与 Storage 公开图片（内置 3 次下载重试）
node scripts/backup-archive.mjs --source=cloud --out=backups/cloud-YYYYMMDD

# 2. 只读体检 public.media 与 storage.objects 是否一致（零删除操作）
node scripts/check-orphan-storage.mjs --source=cloud
```

备份目录结构：
```text
backups/cloud-YYYYMMDD/
├── manifest.json            # 表行数、媒体计数与所有文件的字节数 + SHA-256
├── restore-data.sql         # 严格按外键依赖顺序排列的单事务 INSERT 脚本
├── data/                    # 7 张业务表 JSON 与 storage_objects.json
└── storage/journal-media/   # 公开桶内的原始展示图与缩略图（.webp）
```

> 也可以传入 `--source=local` 对本地 Docker Supabase 容器执行备份与体检。

---

## 三、从备份恢复到全新空库的步骤

### 1. 准备新项目与结构
1. 创建新的 Supabase PostgreSQL 17 项目（或本地 Docker 空库）。
2. 将全部 7 份 `supabase/migrations/20260101000100_*.sql` → `20260101000700_*.sql` 按文件名升序执行（推荐使用 `supabase db push`）。
3. 确认 Storage 存在公开桶 `journal-media`。

### 2. 导入脱敏业务数据
1. 对照 `manifest.json` 核验 `restore-data.sql` 的 SHA-256。
2. 在目标数据库中执行 `restore-data.sql`（脚本已包含 `BEGIN ... COMMIT` 事务与外键安全顺序：`media → trips → locations → trip_stops → journals → journal_locations → journal_blocks`）。

### 3. 恢复 Storage 媒体文件
1. 将 `storage/journal-media/media/*` 与 `storage/journal-media/thumbs/*` 保持原有相对路径上传回新项目的 `journal-media` 桶。
2. 运行 `node scripts/check-orphan-storage.mjs` 确认 `orphanStorageFiles` 与 `missingStorageFiles` 均为空数组、`healthy: true`。

### 4. 重建管理员与重新连接前端
1. 在新项目 Supabase Auth 控制台创建管理员账户，并在 SQL Editor 中将该账户 `user_id` 插入 `private.admin_users`：
   ```sql
   INSERT INTO private.admin_users (user_id, role) VALUES ('<auth-user-uuid>', 'admin');
   ```
2. 更新本地 `.env.local` 与 GitHub Actions Variables 中的 `VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY`（可选 `VITE_MEDIA_BUCKET`），重新构建部署前端即可。

---

## 四、Phase 5 实测记录与边界说明

- **云端只读备份（`backups/cloud-phase5-verified`）**：
  - 时间：2026-12-20T17:49Z
  - 导出业务表行数：`media: 5`、`trips: 0`、`locations: 2`、`trip_stops: 0`、`journals: 2`、`journal_locations: 2`、`journal_blocks: 4`
  - Storage 对象：`10` 个（首次自动下载 `9/10`，`media/0a851a16-5a57-466a-9689-c8115ed00f03.webp` 因单次 `fetch failed` 已重试补齐，现 `10/10` 齐全；`scripts/backup-archive.mjs` 已内置 3 次重试）
- **云端孤立文件体检**：`healthy: true`（`expectedPathCount: 10`、`storageObjectCount: 10`、`orphanStorageFiles: []`、`missingStorageFiles: []`）。
- **本地隔离空库恢复实测（`tja_restore_verify`，已清理）**：
  - 在本地 Docker PG 17 容器中新建临时空库，注入最小 `auth`/`storage` 兼容 stub 后，依次零错误执行全部 7 份正式 Migration；
  - 零错误导入 `restore-data.sql`，校验 7 张业务表行数与 `manifest.json` **100% 一致**；
  - 公开视图 `public.public_journals`（`2` 行）与 `public.location_map_cards`（`2` 行）正常返回；
  - 权限校验确认：`anon` 对 `private.admin_users` 无 `SELECT` 权限、对 `private` schema 无 `CREATE` 权限；
  - 验证完成后已 `DROP DATABASE tja_restore_verify`，未触碰云端生产库或本地开发库。
- **边界声明**：
  - 完整物理灾难恢复（包含 `auth.users` 登录凭据与加密配置）依赖 Supabase 平台自身的定时备份能力；免费版可能存在自动备份限制或 7 天无活跃暂停策略，建议项目所有者在重要演示或更新前后定期运行上述只读备份脚本留存本地副本。
  - 本次验证未向云端或新建真实 Supabase 项目回写媒体文件（仅完成本地下载校验与空库 SQL 恢复实测）。
