import { mockArchiveRepository } from './mockArchiveRepository';
import type { PublicArchiveRepository } from './publicArchiveRepository';

/** 当前激活的公开档案馆仓库实例（阶段 0 使用本地同构 Mock，阶段 1+ 切换为 Supabase） */
export const archiveRepository: PublicArchiveRepository = mockArchiveRepository;

export type { PublicArchiveRepository } from './publicArchiveRepository';
export { MockArchiveRepository, mockArchiveRepository } from './mockArchiveRepository';
