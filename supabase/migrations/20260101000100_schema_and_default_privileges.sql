-- ============================================================================
-- Migration 0001: Schema 创建、客户端建对象权限撤销与默认权限收敛
-- 依据：docs/baseline/v1.1.1/DATABASE_SCHEMA_v1.1.1.md 第 4.1 节
-- 说明：
--   1. private Schema 不加入 PostgREST Exposed schemas（见 supabase/config.jsonc）
--   2. 保留 public Schema 的 USAGE 权限以保障 Supabase Data API 正常运行
--   3. ALTER DEFAULT PRIVILEGES FOR ROLE postgres 仅覆盖 postgres 创建的未来项目对象；
--      迁移后仍须以 \ddp / \dp 与角色权限查询实测核对有效权限
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS private;

-- 撤销客户端角色在 public / private 的建对象权限，同时保留 public 的 USAGE（保障 Data API 正常）
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

REVOKE ALL ON SCHEMA private FROM PUBLIC;
REVOKE CREATE ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- 全局撤销未来由 postgres 创建的函数的 PUBLIC 执行权
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- 收紧未来由 postgres 在 public / private 创建的项目表、序列、函数默认权限（含 service_role）
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated, service_role;
