import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';

const journalId = '10000000-0000-4000-8000-000000000001';
const locationId = '20000000-0000-4000-8000-000000000001';
const journalMediaId = '30000000-0000-4000-8000-000000000001';
const locationMediaId = '30000000-0000-4000-8000-000000000002';
const userId = '40000000-0000-4000-8000-000000000001';
let server;
let Repository;
let engagement;

before(async () => {
  server = await createServer({
    configFile: false,
    envFile: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true },
  });
  ({ SupabaseArchiveRepository: Repository } = await server.ssrLoadModule('/src/lib/archive/supabaseArchiveRepository.ts'));
  engagement = await server.ssrLoadModule('/src/lib/supabase/engagementApi.ts');
});

after(async () => { await server?.close(); });

function createClient(failCoverLookup = false) {
  const tables = {
    public_journals: [{ id: journalId, slug: 'journal', cover_media_id: journalMediaId,
      travel_date: '2026-01-01', published_at: null, flashback_config: null, node_type: 'normal' }],
    journal_locations: [{ journal_id: journalId, location_id: locationId, is_primary: true, sort_order: 0 }],
    location_map_cards: [{ id: locationId, has_special_journal: false,
      resolved_storage_path: 'media/location.jpg', resolved_thumb_path: 'thumbs/location.jpg' }],
    journal_blocks: [],
    media: [{ id: journalMediaId, storage_path: 'media/journal.jpg', thumb_path: 'thumbs/journal.jpg' },
      { id: locationMediaId, storage_path: 'media/location.jpg', thumb_path: 'thumbs/location.jpg' }],
  };
  return {
    storage: { from: () => ({ getPublicUrl: (path) => ({ data: { publicUrl: `https://example.test/${path}` } }) }) },
    from(table) {
      let rows = tables[table];
      let error = null;
      return {
        select() { return this; },
        in(column, values) {
          if (failCoverLookup && table === 'media' && column === 'storage_path') {
            error = { message: 'lookup unavailable' };
          }
          rows = rows.filter((row) => values.includes(row[column]));
          return this;
        },
        order() { return this; },
        then(resolve, reject) { return Promise.resolve({ data: error ? null : rows, error }).then(resolve, reject); },
      };
    },
  };
}

test('location cover uses its media UUID for likes while retaining its display key', async () => {
  const repository = new Repository({ clientProvider: () => createClient() });
  const photos = await repository.listPublicGalleryPhotos();
  assert.equal(photos.find((photo) => photo.id === journalMediaId)?.mediaId, journalMediaId);
  assert.equal(photos.find((photo) => photo.id === `loc-cover:${locationId}`)?.mediaId, locationMediaId);
});

test('unresolved location covers remain visible without a media UUID', async () => {
  const repository = new Repository({ clientProvider: () => createClient(true) });
  const photos = await repository.listPublicGalleryPhotos();
  const cover = photos.find((photo) => photo.id === `loc-cover:${locationId}`);
  assert.equal(cover?.mediaId, null);
  assert.equal(cover?.storageUrl, 'https://example.test/media/location.jpg');
});

test('display keys never reach the like API as UUIDs', async () => {
  const displayKey = `loc-cover:${locationId}`;
  assert.deepEqual(await engagement.listMediaLikeStates([displayKey], null), {});
  await assert.rejects(engagement.likeMedia(displayKey, userId), /媒体标识/);
  await assert.rejects(engagement.unlikeMedia(displayKey, userId), /媒体标识/);
});
