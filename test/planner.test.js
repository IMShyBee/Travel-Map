import assert from 'node:assert/strict';
import test from 'node:test';
import { anchoredRoute, createPlan, dayAnchors, labelsFor, suggestOrder } from '../src/planner.js';

test('one hotel can bookend a route and still be reused across days', () => {
  const hotel = { id: 'hotel', lat: 28, lng: 115 };
  const station = { id: 'station', lat: 29, lng: 116 };
  const spot = { id: 'spot', status: 'planned' };
  const day = { startId: hotel.id, endId: hotel.id, points: [spot] };
  assert.deepEqual(anchoredRoute(day, [hotel, station]).map((p) => p.id), ['hotel:start', 'spot', 'hotel:end']);
  assert.deepEqual(dayAnchors({ startId: hotel.id, endId: station.id }, [hotel, station]), { start: hotel, end: station });
  assert.deepEqual(anchoredRoute(day, []), [spot]);
  assert.deepEqual(day.points, [spot]);
});

test('distance ordering can start from a fixed transportation point', () => {
  const hotel = { lat: 28, lng: 115 };
  const near = { lat: 28, lng: 115.01 };
  const far = { lat: 28, lng: 115.5 };
  assert.deepEqual(suggestOrder([far, near], hotel), [near, far]);
});

test('a preset seeds labelled candidates but does not assign them to days', () => {
  const plan = createPlan({ id: 'test', name: '测试行程', count: 3, preset: 'nanchang' });
  assert.equal(plan.days.length, 3);
  assert.ok(plan.days.every((d) => !d.routed && d.points.length === 0));
  assert.ok(plan.candidates.length >= 10);
  assert.ok(plan.candidates.every((p) => labelsFor(p.category).length >= 2));
  assert.ok(plan.candidates.every((p) => p.id.startsWith('test-')));
});

test('a custom destination starts without fake recommendations', () => {
  const plan = createPlan({ id: 'test', name: '测试行程', count: 1, preset: '', center: [20, 120] });
  assert.deepEqual(plan.center, [20, 120]);
  assert.deepEqual(plan.candidates, []);
});

test('ordering keeps the first stop and uses precisely the selected points', () => {
  const selected = [{ lat: 20, lng: 120 }, { lat: 20, lng: 126 }, { lat: 20, lng: 121 }];
  assert.deepEqual(suggestOrder(selected), [selected[0], selected[2], selected[1]]);
  assert.equal(selected[1].lng, 126);
});
