import type { PublicArchiveRepository } from './publicArchiveRepository';
import { supabaseArchiveRepository } from './supabaseArchiveRepository';

/** 当前激活的公开档案馆仓库实例（阶段 1 起默认切换至 Supabase 公开视图） */
export const archiveRepository: PublicArchiveRepository = supabaseArchiveRepository;

export type { PublicArchiveRepository } from './publicArchiveRepository';
export {
  SupabaseArchiveRepository,
  supabaseArchiveRepository,
} from './supabaseArchiveRepository';
export { MockArchiveRepository, mockArchiveRepository } from './mockArchiveRepository';
