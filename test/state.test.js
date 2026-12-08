import assert from 'node:assert/strict';
import test from 'node:test';
import {
  legacyTripStateKeys,
  loadTripState,
  saveTripState,
  tripStateKey,
  tripStateSchemaVersion,
} from '../src/state.js';

class MemoryStorage {
  constructor(entries = {}) { this.items = new Map(Object.entries(entries)); }
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { this.items.set(key, value); }
  removeItem(key) { this.items.delete(key); }
}

const sampleTrips = {
  nanchang: { storageKey: 'legacy-nanchang' },
  kyoto: { storageKey: 'legacy-kyoto' },
};

test('legacy local keys migrate into one schema-versioned snapshot', () => {
  const storage = new MemoryStorage({
    [legacyTripStateKeys.customTrips]: JSON.stringify({ custom: { id: 'custom', days: [] } }),
    [legacyTripStateKeys.removedSamples]: JSON.stringify(['kyoto']),
    'legacy-nanchang': JSON.stringify({
      days: [{ id: 'n1', points: [] }],
      anchors: [{ id: 'hotel' }],
      presentation: { name: '南昌修改版', startDate: '2026-12-08' },
    }),
    'legacy-kyoto': JSON.stringify([{ id: 'k1', points: [] }]),
  });

  const state = loadTripState(storage, sampleTrips);
  assert.equal(state.schemaVersion, tripStateSchemaVersion);
  assert.deepEqual(state.customTrips, { custom: { id: 'custom', days: [] } });
  assert.deepEqual(state.removedSamples, ['kyoto']);
  assert.deepEqual(state.sampleStates.nanchang, {
    days: [{ id: 'n1', points: [] }],
    anchors: [{ id: 'hotel' }],
    presentation: { name: '南昌修改版', startDate: '2026-12-08' },
  });
  assert.deepEqual(state.sampleStates.kyoto, {
    days: [{ id: 'k1', points: [] }],
    anchors: [],
    presentation: {},
  });
  assert.equal(JSON.parse(storage.getItem(tripStateKey)).schemaVersion, tripStateSchemaVersion);
  assert.equal(storage.getItem(legacyTripStateKeys.customTrips), null);
  assert.equal(storage.getItem('legacy-nanchang'), null);
});

test('a saved snapshot round-trips without falling back to legacy data', () => {
  const storage = new MemoryStorage({
    [legacyTripStateKeys.customTrips]: JSON.stringify({ old: { id: 'old' } }),
  });
  const saved = saveTripState(storage, {
    customTrips: { current: { id: 'current' } },
    removedSamples: ['nanchang', 'nanchang', 42],
    sampleStates: {
      kyoto: { days: [{ id: 'new' }], anchors: [], presentation: {} },
    },
  });

  assert.equal(saved.schemaVersion, tripStateSchemaVersion);
  assert.equal(JSON.parse(storage.getItem(tripStateKey)).schemaVersion, tripStateSchemaVersion);
  const loaded = loadTripState(storage, sampleTrips);
  assert.deepEqual(loaded.customTrips, { current: { id: 'current' } });
  assert.deepEqual(loaded.removedSamples, ['nanchang']);
  assert.deepEqual(loaded.sampleStates.kyoto.days, [{ id: 'new' }]);
});

test('loading a current snapshot clears stale legacy keys', () => {
  const storage = new MemoryStorage();
  saveTripState(storage, {
    customTrips: { current: { id: 'current' } },
    removedSamples: [],
    sampleStates: {},
  });
  storage.setItem(legacyTripStateKeys.customTrips, JSON.stringify({ old: { id: 'old' } }));
  storage.setItem('legacy-nanchang', JSON.stringify({ days: [{ id: 'old-day' }] }));

  const state = loadTripState(storage, sampleTrips);
  assert.deepEqual(state.customTrips, { current: { id: 'current' } });
  assert.equal(storage.getItem(legacyTripStateKeys.customTrips), null);
  assert.equal(storage.getItem('legacy-nanchang'), null);
});

test('malformed legacy values are ignored without preventing startup', () => {
  const storage = new MemoryStorage({
    [legacyTripStateKeys.customTrips]: '{not-json',
    [legacyTripStateKeys.removedSamples]: JSON.stringify({ not: 'an array' }),
    'legacy-nanchang': JSON.stringify(null),
  });

  assert.deepEqual(loadTripState(storage, sampleTrips), {
    schemaVersion: tripStateSchemaVersion,
    customTrips: {},
    removedSamples: [],
    sampleStates: {},
  });
});
