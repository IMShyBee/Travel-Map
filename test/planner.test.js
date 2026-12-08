import assert from 'node:assert/strict';
import test from 'node:test';
import { anchoredRoute, createPlan, createVisit, dayAnchors, labelsFor, placeIdOf, suggestOrder, syncVisitPlace } from '../src/planner.js';

test('repeated visits share a map location but keep independent IDs, timing and status', () => {
  const hotel = { id: 'hotel', name: '酒店', kind: 'hotel', lat: 32, lng: 118 };
  const first = createVisit(hotel, 'first');
  const second = createVisit(first, 'second');
  first.hours = [10];
  first.status = 'visited';
  const day = { startId: hotel.id, endId: hotel.id, points: [first, second], schedule: [{ id: first.id }] };
  assert.deepEqual(anchoredRoute(day, [hotel]).map(p => p.id), ['hotel:start', 'first', 'second', 'hotel:end']);
  assert.equal(placeIdOf(second), hotel.id);
  assert.equal(second.status, 'planned');
  syncVisitPlace([day], { ...hotel, lat: 32.1 });
  assert.deepEqual(day.points.map(p => p.lat), [32.1, 32.1]);
  assert.deepEqual(first.hours, [10]);
  assert.equal(second.hours, undefined);
  assert.equal(day.schedule, undefined);
});
import { resolveCity } from '../src/destinations.js';

test('creating a Nanjing trip adds 25 unique candidates and leaves the itinerary empty', () => {
  const city = resolveCity('江苏省 南京市');
  assert.equal(city.key, 'nanjing');
  assert.deepEqual(resolveCity('Nanjing').center, city.center);
  const plan = createPlan({ id: 'nj-test', name: '南京 3 日', location: '南京', count: 3 });
  assert.deepEqual(plan.center, city.center);
  assert.equal(plan.candidates.length, 25);
  assert.equal(new Set(plan.candidates.map((p) => p.name)).size, 25);
  assert.ok(plan.candidates.every((p) => p.referenceLocation && p.lat > 31.95 && p.lat < 32.15 && p.lng > 118.65 && p.lng < 118.9));
  for (const tag of ['美食', '游玩', '拍照', '散步']) assert.ok(plan.candidates.filter((p) => labelsFor(p.category).includes(tag)).length >= 5);
  assert.ok(plan.days.every((day) => !day.routed && day.points.length === 0));
});

test('creating a Wuhan trip by destination adds 24 distinct labelled candidates and no daily stops', () => {
  const plan = createPlan({ id: 'wh-test', name: '武汉 3 日', location: '湖北省 武汉市', count: 3 });
  assert.deepEqual(plan.center, resolveCity('Wuhan').center);
  assert.equal(plan.candidates.length, 24);
  assert.equal(new Set(plan.candidates.map((p) => p.name)).size, 24);
  assert.ok(plan.candidates.every((p) => labelsFor(p.category).length >= 3 && p.referenceLocation && p.lat > 30.5 && p.lat < 30.7 && p.lng > 114.2 && p.lng < 114.5));
  assert.ok(['汉口', '汉阳', '武昌', '东湖'].every((area) => plan.candidates.some((p) => labelsFor(p.category).includes(area))));
  assert.ok(plan.days.every((day) => !day.routed && day.points.length === 0));
});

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
