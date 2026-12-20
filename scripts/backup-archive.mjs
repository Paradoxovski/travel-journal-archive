#!/usr/bin/env node
/**
 * 旅行手账档案馆（Travel Journal Archive）只读备份脚本
 * 用法：
 *   node scripts/backup-archive.mjs --source=cloud
 *   node scripts/backup-archive.mjs --source=local --out=backups/my-local-backup
 *
 * 说明：
 * - 严格只读操作，绝不修改任何源数据库或 Storage 对象
 * - 仅导出 7 张公开业务表与公开媒体文件，不导出 auth.users 密码哈希或 private.admin_users
 * - 自动生成可直接导入空库的 restore-data.sql 与 SHA-256 校验清单 manifest.json
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();
const DEFAULT_SUPABASE_BIN =
  'C:\\Users\\王晟宇\\AppData\\Local\\npm-cache\\_npx\\b96a6bd565c470ce\\node_modules\\.bin\\supabase.cmd';
const LOCAL_CONTAINER = 'supabase_db_travel-journal-archive';
const CLOUD_STORAGE_BASE = 'https://hmtqagnzubtxyebbzfnn.supabase.co/storage/v1/object/public/journal-media';
const LOCAL_STORAGE_BASE = 'http://127.0.0.1:55321/storage/v1/object/public/journal-media';

// 严格按外键依赖顺序排列的 7 张业务表
const BUSINESS_TABLES = [
  { name: 'media', columns: ['id', 'storage_path', 'thumb_path', 'width', 'height', 'mime_type', 'size_bytes', 'caption', 'exif_date', 'created_at', 'updated_at'] },
  { name: 'trips', columns: ['id', 'slug', 'title', 'start_date', 'end_date', 'description', 'status', 'created_at', 'updated_at'] },
  { name: 'locations', columns: ['id', 'slug', 'name', 'country', 'region', 'lng', 'lat', 'stamp_code', 'description', 'cover_media_id', 'created_at', 'updated_at'] },
  { name: 'trip_stops', columns: ['id', 'trip_id', 'location_id', 'stop_order', 'created_at'] },
  { name: 'journals', columns: ['id', 'trip_id', 'title', 'slug', 'subtitle', 'excerpt', 'travel_date', 'node_type', 'status', 'cover_media_id', 'author_name', 'author_nickname', 'author_display_mode', 'permission_status', 'flashback_config', 'published_at', 'created_at', 'updated_at'] },
  { name: 'journal_locations', columns: ['journal_id', 'location_id', 'is_primary', 'sort_order'] },
  { name: 'journal_blocks', columns: ['id', 'journal_id', 'sort_order', 'block_type', 'payload', 'created_at', 'updated_at'] },
];

function parseArgs() {
  const args = { source: 'cloud', out: null, supabaseBin: process.env.SUPABASE_CLI_PATH || DEFAULT_SUPABASE_BIN };
  for (const raw of process.argv.slice(2)) {
    if (raw.startsWith('--source=')) args.source = raw.slice('--source='.length);
    else if (raw.startsWith('--out=')) args.out = raw.slice('--out='.length);
    else if (raw.startsWith('--supabase-bin=')) args.supabaseBin = raw.slice('--supabase-bin='.length);
  }
  if (args.source !== 'cloud' && args.source !== 'local') {
    throw new Error(`Invalid --source=${args.source}, expected cloud or local`);
  }
  if (!args.out) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    args.out = path.join(REPO_ROOT, 'backups', `archive-${args.source}-${stamp}`);
  } else {
    args.out = path.resolve(REPO_ROOT, args.out);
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
    if (start === -1 || end === -1) {
      throw new Error(`无法解析云端查询 JSON 输出:\n${raw.slice(0, 400)}`);
    }
    const parsed = JSON.parse(raw.slice(start, end + 1));
    return parsed.rows ?? [];
  }
  const wrapped = `SELECT COALESCE(json_agg(t), '[]'::json) FROM (${sql.replace(/;\s*$/, '')}) t;`;
  const raw = execFileSync(
    'docker',
    ['exec', LOCAL_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', wrapped],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
  );
  return JSON.parse(raw.trim() || '[]');
}

function sqlLiteral(val, colName) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (colName === 'payload' || colName === 'flashback_config' || typeof val === 'object') {
    const jsonStr = typeof val === 'string' ? val : JSON.stringify(val);
    return `'${jsonStr.replace(/'/g, "''")}'::jsonb`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
}

async function main() {
  const args = parseArgs();
  const dataDir = path.join(args.out, 'data');
  const mediaDir = path.join(args.out, 'storage', 'journal-media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });

  console.log(`开始执行只读备份: source=${args.source}, out=${args.out}`);

  const tableCounts = {};
  const sqlChunks = [
    '-- 旅行手账档案馆脱敏业务数据恢复脚本',
    `-- 来源: ${args.source}`,
    `-- 生成时间: ${new Date().toISOString()}`,
    '-- 注意: 仅包含 7 张业务表公开/业务数据，不含 auth.users 或 private.admin_users',
    'BEGIN;',
    '',
  ];

  const fileManifest = [];

  for (const table of BUSINESS_TABLES) {
    const rows = queryRows(args.source, `SELECT * FROM public.${table.name}`, args.supabaseBin);
    tableCounts[table.name] = rows.length;

    const jsonText = JSON.stringify(rows, null, 2);
    const jsonPath = path.join(dataDir, `${table.name}.json`);
    fs.writeFileSync(jsonPath, jsonText, 'utf8');
    fileManifest.push({
      path: `data/${table.name}.json`,
      bytes: Buffer.byteLength(jsonText, 'utf8'),
      sha256: sha256Buffer(Buffer.from(jsonText, 'utf8')),
    });

    sqlChunks.push(`-- table: public.${table.name} (${rows.length} rows)`);
    for (const row of rows) {
      const cols = table.columns.filter((c) => c in row);
      const vals = cols.map((c) => sqlLiteral(row[c], c));
      sqlChunks.push(`INSERT INTO public.${table.name} (${cols.join(', ')}) VALUES (${vals.join(', ')});`);
    }
    sqlChunks.push('');
  }

  sqlChunks.push('COMMIT;', '');
  const restoreSql = sqlChunks.join('\n');
  const restoreSqlPath = path.join(args.out, 'restore-data.sql');
  fs.writeFileSync(restoreSqlPath, restoreSql, 'utf8');
  fileManifest.push({
    path: 'restore-data.sql',
    bytes: Buffer.byteLength(restoreSql, 'utf8'),
    sha256: sha256Buffer(Buffer.from(restoreSql, 'utf8')),
  });

  // 备份 Storage 对象清单并下载公开图片文件
  const storageObjects = queryRows(
    args.source,
    `SELECT name, bucket_id, metadata, created_at, updated_at FROM storage.objects WHERE bucket_id = 'journal-media' ORDER BY name`,
    args.supabaseBin
  );
  const storageListText = JSON.stringify(storageObjects, null, 2);
  fs.writeFileSync(path.join(dataDir, 'storage_objects.json'), storageListText, 'utf8');
  fileManifest.push({
    path: 'data/storage_objects.json',
    bytes: Buffer.byteLength(storageListText, 'utf8'),
    sha256: sha256Buffer(Buffer.from(storageListText, 'utf8')),
  });

  const storageBase = args.source === 'cloud' ? CLOUD_STORAGE_BASE : LOCAL_STORAGE_BASE;
  const downloaded = [];
  const downloadFailed = [];

  for (const obj of storageObjects) {
    const objectName = String(obj.name || '').trim();
    if (!objectName) continue;
    const targetFile = path.join(mediaDir, ...objectName.split('/'));
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    const url = `${storageBase}/${objectName.split('/').map(encodeURIComponent).join('/')}`;
    let saved = false;
    let lastError = null;
    for (let attempt = 1; attempt <= 3 && !saved; attempt += 1) {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          lastError = { name: objectName, status: res.status };
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(targetFile, buf);
        downloaded.push(objectName);
        fileManifest.push({
          path: `storage/journal-media/${objectName}`,
          bytes: buf.length,
          sha256: sha256Buffer(buf),
        });
        saved = true;
      } catch (err) {
        lastError = { name: objectName, error: String(err) };
      }
    }
    if (!saved && lastError) {
      downloadFailed.push(lastError);
    }
  }

  const manifest = {
    source: args.source,
    createdAt: new Date().toISOString(),
    tableCounts,
    storageObjectCount: storageObjects.length,
    downloadedMediaCount: downloaded.length,
    downloadFailed,
    files: fileManifest,
  };
  fs.writeFileSync(path.join(args.out, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  console.log('备份完成摘要:', JSON.stringify({
    outDir: args.out,
    tableCounts,
    storageObjectCount: storageObjects.length,
    downloadedMediaCount: downloaded.length,
    downloadFailedCount: downloadFailed.length,
  }, null, 2));
}

main().catch((err) => {
  console.error('BACKUP_FAILED:', err);
  process.exit(1);
});
