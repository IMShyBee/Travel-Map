import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { packTripZip, unpackTripZip } from '../src/trip-zip.js';

const nextId = () => { let n = 0; return () => `new-${++n}`; };
const image = new Blob([Uint8Array.of(255, 216, 255, 217)], { type: 'image/jpeg' });
const point = { lat: 32, lng: 118, name: '酒店', id: 'hotel', kind: 'hotel' };
const trip = { name: '南京', center: [32, 118], anchors: [point], candidates: [], startDate: '2026-12-09', days: [{ date: '第 1 天', title: '南京', startId: 'hotel', endId: 'hotel', points: [{ ...point, id: 'visit', placeId: 'hotel', note: '试验', hours: [9] }], schedule: [{ id: 'visit', start: 540, end: 585 }] }] };

test('complete trip ZIP restores new IDs, schedule, notes and original images', async () => {
  const zip = await packTripZip(trip, [{ kind: 'cover', blob: image }, { name: 'photo.jpg', pointId: 'visit', blob: image }, { name: 'place.jpg', placeId: 'hotel', blob: image }]);
  const restored = await unpackTripZip(new Blob([zip]), nextId());
  const day = restored.trip.days[0], anchor = restored.trip.anchors[0], visit = day.points[0];
  assert.equal(restored.trip.startDate, trip.startDate);
  assert.notEqual(anchor.id, point.id);
  assert.notEqual(visit.id, 'visit');
  assert.equal(day.startId, anchor.id);
  assert.equal(day.endId, anchor.id);
  assert.equal(visit.placeId, anchor.id);
  assert.equal(visit.note, '试验');
  assert.deepEqual(visit.hours, [9]);
  assert.deepEqual(day.schedule, [{ id: visit.id, start: 540, end: 585 }]);
  assert.equal(restored.trip.coverMediaId, restored.media[0].id);
  assert.equal(restored.media[1].pointId, visit.id);
  assert.equal(restored.media[2].placeId, anchor.id);
  assert.deepEqual(await restored.media[2].blob.arrayBuffer(), await image.arrayBuffer());
});

test('rejects arbitrary, truncated and unrelated-photo ZIPs', async () => {
  const bad = zipSync({ 'other.txt': new Uint8Array(1) }, { level: 0 });
  await assert.rejects(unpackTripZip(new Blob([bad]), nextId()), /受支持/);
  const zip = await packTripZip(trip, [{ pointId: 'outside', name: 'x.jpg', blob: image }]);
  await assert.rejects(unpackTripZip(new Blob([zip]), nextId()), /关联/);
  await assert.rejects(unpackTripZip(new Blob([zip.subarray(0, 24)]), nextId()));
});
