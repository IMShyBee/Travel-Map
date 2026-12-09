import assert from 'node:assert/strict';
import test from 'node:test';
import { createTripBackup, parseTripBackup } from '../src/backup.js';

test('trip backups round-trip the local snapshot without photo binaries', () => {
  const state = {
    schemaVersion: 1,
    customTrips: { trip: { name: '测试旅行', days: [] } },
    removedSamples: ['kyoto'],
    sampleStates: { nanchang: { days: [], anchors: [], presentation: { name: '南昌' } } },
  };
  const backup = createTripBackup(state, '2026-12-09T00:00:00.000Z');
  assert.equal(backup.photosIncluded, false);
  const restored = parseTripBackup(JSON.stringify(backup));
  assert.deepEqual(restored.customTrips, state.customTrips);
  assert.deepEqual(restored.removedSamples, state.removedSamples);
  assert.deepEqual(restored.sampleStates, state.sampleStates);
});

test('invalid or unsupported backup files are rejected', () => {
  assert.throws(() => parseTripBackup('{broken'), /有效的 JSON/);
  assert.throws(() => parseTripBackup(JSON.stringify({ format: 'other', schemaVersion: 1 })), /格式或版本/);
  assert.throws(() => parseTripBackup(JSON.stringify({
    format: 'trip-starmap-backup-v1',
    schemaVersion: 1,
    state: { schemaVersion: 2 },
  })), /格式或版本/);
});
