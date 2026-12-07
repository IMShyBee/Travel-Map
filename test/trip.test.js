import assert from 'node:assert/strict';
import test from 'node:test';
import { getLegs, movePoint, nextStop, sampleDays, trips } from '../src/trip.js';

test('the Nanchang trip has three days and uses separate storage and photo keys', () => {
  const { nanchang, kyoto } = trips;
  assert.equal(nanchang.days.length, 3);
  assert.notEqual(nanchang.storageKey, kyoto.storageKey);
  const points = Object.values(trips).flatMap((trip) => trip.days.flatMap((day) => day.points));
  assert.equal(new Set(points.map((p) => p.id)).size, points.length);
  assert.ok(nanchang.days.every((day) => day.points.every((p) => p.tip && p.status === 'planned')));
});

test('the next leg advances when a stop is visited', () => {
  const points = structuredClone(sampleDays[0].points);
  assert.equal(nextStop(points).id, 'yasaka');
  points[1].status = 'visited';
  assert.equal(nextStop(points).id, 'ninen');
  assert.deepEqual(getLegs(points).map((leg) => leg.state), ['done', 'next', 'planned']);
});

test('skipping a point reconnects its two neighbours', () => {
  const points = structuredClone(sampleDays[0].points);
  points[1].status = 'skipped';
  const [leg] = getLegs(points);
  assert.equal(leg.from.id, 'gion');
  assert.equal(leg.to.id, 'ninen');
  assert.equal(leg.state, 'next');
});

test('reordering is immutable and adjusts the next stop', () => {
  const points = sampleDays[0].points;
  const reordered = movePoint(points, 2, -1);
  assert.equal(nextStop(reordered).id, 'ninen');
  assert.equal(nextStop(points).id, 'yasaka');
  assert.equal(movePoint(points, 0, -1), points);
});
