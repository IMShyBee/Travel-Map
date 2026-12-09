import assert from 'node:assert/strict';
import test from 'node:test';
import {
  backupTripState,
  hasTripData,
  readRecoveryState,
  readSyncMeta,
  recoveryKey,
  startupAction,
  syncMetaKey,
  writeSyncMeta,
} from '../src/sync-state.js';

class MemoryStorage {
  constructor() { this.items = new Map(); }
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { this.items.set(key, value); }
}

test('startup uses the cloud when local state is clean', () => {
  assert.deepEqual(startupAction(null, 4), { action: 'cloud' });
  assert.deepEqual(startupAction({ userId: 'u', revision: 4, dirty: false }, 4), { action: 'cloud' });
});

test('startup uploads only when the dirty local revision matches the cloud', () => {
  assert.deepEqual(startupAction(null, undefined), { action: 'upload', revision: 1 });
  assert.deepEqual(startupAction({ userId: 'u', revision: 4, dirty: true }, 4), { action: 'upload', revision: 5 });
  assert.deepEqual(startupAction({ userId: 'u', revision: 3, dirty: true }, 4), { action: 'conflict' });
});

test('sync metadata is validated and recovery snapshots are preserved', () => {
  const storage = new MemoryStorage();
  assert.equal(readSyncMeta(storage), null);
  writeSyncMeta(storage, { userId: 'user', revision: 2, dirty: true });
  assert.deepEqual(readSyncMeta(storage), { userId: 'user', revision: 2, dirty: true });
  storage.setItem(syncMetaKey, '{broken');
  assert.equal(readSyncMeta(storage), null);

  const state = { schemaVersion: 1, customTrips: { trip: {} }, removedSamples: [], sampleStates: {} };
  backupTripState(storage, state, 'conflict');
  const recovery = JSON.parse(storage.getItem(recoveryKey));
  assert.equal(recovery.reason, 'conflict');
  assert.deepEqual(recovery.state, state);
  assert.deepEqual(readRecoveryState(storage).state, state);
  assert.equal(hasTripData(state), true);
  assert.equal(hasTripData({ schemaVersion: 1, customTrips: {}, removedSamples: [], sampleStates: {} }), false);
});
