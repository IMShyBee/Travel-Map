import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildOverview, dayColor, photosAtPlace } from '../src/overview.js';

test('overview merges photos and notes for repeated visits across the trip', () => {
  const hotel = { id: 'hotel', name: '酒店' };
  const days = [
    { startId: 'hotel', endId: 'hotel', points: [{ id: 'museum' }, { id: 'v1', placeId: 'hotel', note: '午休' }, { id: 'park' }, { id: 'v2', placeId: 'hotel' }] },
    { startId: 'hotel', points: [{ id: 'cafe' }, { id: 'v3', placeId: 'hotel', note: '午休' }] },
  ];
  const overview = buildOverview(days, [hotel, { id: 'unused' }]);
  const { places } = overview;
  assert.equal(places.size, 4);
  assert.equal(places.has('unused'), false);
  assert.deepEqual([...places.get('hotel').photoIds], ['v1', 'v2', 'v3']);
  assert.deepEqual([...places.get('hotel').notes], ['午休']);
  assert.deepEqual([...places.get('hotel').dayIndices], [0, 1]);
  assert.deepEqual([...places.get('museum').dayIndices], [0]);
  assert.notEqual(dayColor(0), dayColor(1));
  assert.equal(overview.routes, undefined);
});

test('overview retains saved photos and notes for skipped places', () => {
  const result = buildOverview([{ points: [{ id: 'a' }, { id: 'skip', status: 'skipped', note: '保留' }, { id: 'b' }] }], []);
  assert.ok(result.places.get('skip').notes.has('保留'));
  assert.ok(result.places.get('skip').photoIds.has('skip'));
});

test('place uploads appear alongside visit photos, including for endpoint-only places', () => {
  const places = buildOverview([{ startId: 'station', points: [{ id: 'visit', placeId: 'hotel' }] }], [{ id: 'station' }]).places;
  const photos = [{ id: 'a', pointId: 'visit' }, { id: 'b', placeId: 'hotel' }, { id: 'c', placeId: 'station' }, { id: 'd', placeId: 'elsewhere' }];
  assert.deepEqual(photosAtPlace(photos, 'hotel', places.get('hotel')).map(p => p.id), ['a', 'b']);
  assert.deepEqual(photosAtPlace(photos, 'station', places.get('station')).map(p => p.id), ['c']);
});
