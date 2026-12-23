import assert from 'node:assert/strict';
import test from 'node:test';
import { CoverReadinessCoordinator } from '../../src/features/map/coverReadiness.ts';

const a = { z: 3, x: 1, y: 1, wrap: 0 };
const b = { z: 3, x: 2, y: 1, wrap: 0 };
const c = { z: 3, x: 3, y: 1, wrap: 0 };

function createCoordinator(options = {}) {
  const terminals = [];
  const coordinator = new CoverReadinessCoordinator({
    satelliteSourceId: 'sat',
    isBasePinTileCached: () => true,
    onTerminal: (reason) => terminals.push(reason),
    ...options,
  });
  coordinator.setStyleLoaded(true, true);
  return { coordinator, terminals };
}

function makeTile(id) {
  return { tileID: { canonical: { z: id.z, x: id.x, y: id.y }, wrap: id.wrap }, state: 'loading' };
}

function loading(coordinator, tile) {
  coordinator.handleSourceDataLoading({ sourceId: 'sat', tile });
}

function loaded(coordinator, tile) {
  tile.state = 'loaded';
  coordinator.handleSourceData({ sourceId: 'sat', tile });
}

test('identical targets in a different order keep pending tile events', () => {
  const { coordinator, terminals } = createCoordinator();
  coordinator.startPreloading([a, b]);
  const first = makeTile(a);
  const second = makeTile(b);
  loading(coordinator, first);
  loading(coordinator, second);
  assert.equal(coordinator.rebuildGenerationForViewportChange([b, a]), 1);
  loaded(coordinator, first);
  loaded(coordinator, second);
  assert.equal(coordinator.getState(), 'READY');
  assert.deepEqual(terminals, ['ready']);
});

test('changed targets retain shared attempts and discard removed ones', () => {
  const { coordinator } = createCoordinator();
  coordinator.startPreloading([a, b]);
  const shared = makeTile(a);
  const removed = makeTile(b);
  const added = makeTile(c);
  loading(coordinator, shared);
  loading(coordinator, removed);
  assert.equal(coordinator.rebuildGenerationForViewportChange([a, c]), 2);
  coordinator.handleSourceError({ sourceId: 'sat', tile: removed });
  loaded(coordinator, removed);
  assert.equal(coordinator.getSnapshot().unresolvedSourceErrorCount, 0);
  loaded(coordinator, shared);
  loading(coordinator, added);
  loaded(coordinator, added);
  assert.equal(coordinator.getState(), 'READY');
});

test('already loaded shared tiles survive a target change', () => {
  const { coordinator } = createCoordinator();
  coordinator.startPreloading([a, b]);
  loaded(coordinator, makeTile(a));
  coordinator.rebuildGenerationForViewportChange([a, c]);
  assert.equal(coordinator.getSnapshot().strictCoveredCoreCount, 1);
  loaded(coordinator, makeTile(c));
  assert.equal(coordinator.getState(), 'READY');
});

test('descendant tiles are retained only within the same world wrap', () => {
  const { coordinator } = createCoordinator();
  const parent = { z: 2, x: 1, y: 1, wrap: 0 };
  coordinator.startPreloading([parent, b]);
  const child = makeTile({ z: 3, x: 2, y: 2, wrap: 0 });
  loaded(coordinator, child);
  coordinator.rebuildGenerationForViewportChange([parent, c]);
  assert.equal(coordinator.getSnapshot().strictValidTileCount, 1);
  coordinator.rebuildGenerationForViewportChange([{ ...parent, wrap: 1 }, c]);
  assert.equal(coordinator.getSnapshot().strictValidTileCount, 0);
});

test('ambiguous attempts cannot become valid during reconciliation', () => {
  const { coordinator } = createCoordinator();
  coordinator.startPreloading([a, b]);
  const tile = makeTile(a);
  loading(coordinator, tile);
  loading(coordinator, tile);
  coordinator.rebuildGenerationForViewportChange([a, c]);
  loaded(coordinator, tile);
  assert.equal(coordinator.getSnapshot().strictValidTileCount, 0);
  assert.equal(coordinator.getSnapshot().ambiguousAttemptCount, 1);
});

test('prewarmed core tiles need a relevant map source tile before readiness', () => {
  const cached = new Set(['3/1/1', '3/2/1']);
  const { coordinator, terminals } = createCoordinator({
    isPreloadedTileCached: (tile) => cached.has(`${tile.z}/${tile.x}/${tile.y}`),
  });
  coordinator.startPreloading([a, b]);
  coordinator.notifyL1CacheUpdated();
  assert.equal(coordinator.getState(), 'PRELOADING');
  loaded(coordinator, makeTile(c));
  assert.equal(coordinator.getState(), 'PRELOADING');
  loaded(coordinator, makeTile({ z: 4, x: 2, y: 2, wrap: 0 }));
  assert.equal(coordinator.getState(), 'READY');
  assert.deepEqual(terminals, ['ready']);
});

test('missing or evicted prewarm tiles cannot satisfy coverage', () => {
  const cached = new Set(['3/1/1']);
  const { coordinator } = createCoordinator({
    isPreloadedTileCached: (tile) => cached.has(`${tile.z}/${tile.x}/${tile.y}`),
  });
  coordinator.startPreloading([a, b]);
  loaded(coordinator, makeTile({ z: 4, x: 2, y: 2, wrap: 0 }));
  assert.equal(coordinator.getState(), 'PRELOADING');
  cached.clear();
  cached.add('3/2/1');
  coordinator.notifyL1CacheUpdated();
  assert.equal(coordinator.getState(), 'PRELOADING');
  cached.add('3/1/1');
  coordinator.notifyL1CacheUpdated();
  assert.equal(coordinator.getState(), 'READY');
});

test('prewarmed tiles do not bypass unresolved source errors', () => {
  const { coordinator } = createCoordinator({ isPreloadedTileCached: () => true });
  coordinator.startPreloading([a]);
  coordinator.handleSourceError({ sourceId: 'sat' });
  loaded(coordinator, makeTile(a));
  assert.equal(coordinator.getState(), 'PRELOADING');
  assert.equal(coordinator.getSnapshot().conditions.c3NoUnresolvedSourceErrors, false);
});

test('fully covered descendants count toward core coverage', () => {
  const { coordinator } = createCoordinator();
  coordinator.startPreloading([a]);
  for (const x of [2, 3]) {
    for (const y of [2, 3]) loaded(coordinator, makeTile({ z: 4, x, y, wrap: 0 }));
  }
  assert.equal(coordinator.getState(), 'READY');
  assert.equal(coordinator.getSnapshot().descendantCoveredCoreCount, 1);
});

test('terminal states stay immutable after viewport changes', () => {
  const { coordinator, terminals } = createCoordinator();
  coordinator.startPreloading([a]);
  loaded(coordinator, makeTile(a));
  assert.equal(coordinator.rebuildGenerationForViewportChange([b]), 1);
  assert.equal(coordinator.triggerTimeoutFallback(), false);
  assert.deepEqual(terminals, ['ready']);
});
