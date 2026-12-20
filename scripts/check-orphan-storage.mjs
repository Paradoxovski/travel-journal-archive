#!/usr/bin/env node
/**
 * 旅行手账档案馆（Travel Journal Archive）Storage 孤立文件与缺失文件只读体检脚本
 * 依据：ENGINEERING_BREAKDOWN_v1.1.1.md 第 10 节「Storage 偶发孤立文件」
 *
 * 用法：
 *   node scripts/check-orphan-storage.mjs --source=cloud
 *   node scripts/check-orphan-storage.mjs --source=local
 *
 * 说明：纯只读比对 public.media（storage_path / thumb_path）与 storage.objects（journal-media），绝不删除任何文件。
 */

import { execFileSync } from 'node:child_process';

const DEFAULT_SUPABASE_BIN =
  'C:\\Users\\王晟宇\\AppData\\Local\\npm-cache\\_npx\\b96a6bd565c470ce\\node_modules\\.bin\\supabase.cmd';
const LOCAL_CONTAINER = 'supabase_db_travel-journal-archive';

function parseArgs() {
  const args = { source: 'cloud', supabaseBin: process.env.SUPABASE_CLI_PATH || DEFAULT_SUPABASE_BIN };
  for (const raw of process.argv.slice(2)) {
    if (raw.startsWith('--source=')) args.source = raw.slice('--source='.length);
    else if (raw.startsWith('--supabase-bin=')) args.supabaseBin = raw.slice('--supabase-bin='.length);
  }
  return args;
}

function queryRows(source, sql, supabaseBin) {
  if (source === 'cloud') {
    const raw =
      process.platform === 'win32'
        ? execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `& '${supabaseBin.replace(/'/g, "''")}' db query --remote --read-only '${sql.replace(/'/g, "''")}'`,
            ],
            { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
          )
        : execFileSync(supabaseBin, ['db', 'query', '--remote', '--read-only', sql], {
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
          });
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    return JSON.parse(raw.slice(start, end + 1)).rows ?? [];
  }
  const wrapped = `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sql.replace(/;\s*$/, '')}) t;`;
  const raw = execFileSync(
    'docker',
    ['exec', LOCAL_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', wrapped],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
  );
  return JSON.parse(raw.trim() || '[]');
}

const args = parseArgs();
const mediaRows = queryRows(args.source, 'SELECT id, storage_path, thumb_path FROM public.media', args.supabaseBin);
const storageRows = queryRows(
  args.source,
  `SELECT name FROM storage.objects WHERE bucket_id = 'journal-media'`,
  args.supabaseBin
);

const referenced = new Set();
for (const row of mediaRows) {
  if (row.storage_path) referenced.add(row.storage_path);
  if (row.thumb_path) referenced.add(row.thumb_path);
}
const stored = new Set(storageRows.map((r) => r.name));

const orphanStorageFiles = Array.from(stored).filter((name) => !referenced.has(name)).sort();
const missingStorageFiles = Array.from(referenced).filter((name) => !stored.has(name)).sort();

console.log(JSON.stringify({
  source: args.source,
  mediaRecordCount: mediaRows.length,
  expectedPathCount: referenced.size,
  storageObjectCount: stored.size,
  orphanStorageFiles,
  missingStorageFiles,
  healthy: orphanStorageFiles.length === 0 && missingStorageFiles.length === 0,
}, null, 2));
