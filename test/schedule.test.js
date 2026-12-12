import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleDay, timePreference, travelTotals, visitHours } from '../src/schedule.js';
import { roadKey } from '../src/road-routes.js';
import { anchoredRoute } from '../src/planner.js';
import { getLegs } from '../src/trip.js';

const stop = (id, hours, lng = 115, stayMinutes = 45) => ({ id, hours, lng, lat: 28, stayMinutes, status: 'planned' });

const walking = { mode:'walk', coordinates:[[115,28],[115.01,28]], distance:1200, duration:901 };

test('road time and totals include fixed endpoints, rounding each leg up and skipping missed visits', () => {
  const hotel = stop('hotel', []);
  const points = [stop('a', [], 115.01), {...stop('skip', []),status:'skipped'}, stop('b', [], 115.02)];
  const legs = getLegs(anchoredRoute({points,startId:'hotel',endId:'hotel'}, [hotel]));
  const roadRoutes = Object.fromEntries(legs.map(leg => [roadKey(leg),walking]));
  const result = scheduleDay(points, {start:hotel,end:hotel,roadRoutes});
  assert.deepEqual(result.visits.map(v => v.start), [556,617]);
  const totals = travelTotals({roadRoutes},legs);
  assert.equal(totals.minutes,48);
  assert.equal(totals.km.toFixed(1),'3.6');
  assert.equal(totals.estimated,0);
  delete roadRoutes[roadKey(legs[1])];
  assert.equal(travelTotals({roadRoutes},legs).estimated,1);
});

test('a chosen road leg stays adjacent; restoring estimates allows a different order', () => {
  const a = stop('a',[9]), b = stop('b',[11]), c = stop('c',[10]);
  const roadRoutes = {[roadKey({from:a,to:b})]:walking};
  assert.ok(scheduleDay([a,b,c],{roadRoutes}).conflictIds);
  assert.ok(scheduleDay([a,b,c],{fixedOrder:true}).conflictIds);
  assert.deepEqual(scheduleDay([a,b,c]).points,[a,c,b]);
});

test('a long road transfer can block a late fixed endpoint even when the straight-line estimate fits', () => {
  const last = stop('last',[23],115.01), end = stop('hotel',[]);
  const roadRoutes = {[roadKey({from:last,to:{...end,id:'hotel:end'}})]:walking};
  assert.equal(scheduleDay([last],{end,roadRoutes}).endBlocked,true);
  assert.equal(scheduleDay([last],{end}).visits.length,1);
});

test('a morning visit precedes an evening visit even when the latter is closer', () => {
  const points = [stop('night', [19]), stop('morning', [9, 10], 115.04)];
  const { visits, points: sorted } = scheduleDay(points, { start: stop('hotel', []) });
  assert.deepEqual(sorted.map(p => p.id), ['morning', 'night']);
  assert.ok(visits[0].start >= 540 && visits[0].end <= 660);
  assert.ok(visits[1].start >= 1140 && visits[1].end <= 1200);
  assert.equal(points[0].id, 'night');
});

test('overlapping windows use distance including the fixed start and end', () => {
  const points = [stop('east', [9, 10, 11], 115.04), stop('middle', [9, 10, 11], 115.02)];
  const result = scheduleDay(points, { start: stop('hotel', [], 115), end: stop('station', [], 115.06) });
  assert.deepEqual(result.visits.map(v => v.id), ['middle', 'east']);
});

test('adjacent hours can cover a long visit but disjoint hours cannot be bridged', () => {
  assert.equal(scheduleDay([stop('a', [9, 10], 115, 90)]).visits[0].end, 630);
  assert.deepEqual(scheduleDay([stop('a', [9, 11], 115, 90)]).conflictIds, ['a']);
});

test('overbooking is reported without changing the input, and skipped sites do not use time', () => {
  const points = [stop('first', [9]), stop('second', [9])];
  assert.deepEqual(new Set(scheduleDay(points).conflictIds), new Set(['first', 'second']));
  assert.equal(points[1].status, 'planned');
  points[0].status = 'skipped';
  assert.deepEqual(scheduleDay(points).visits.map(v => v.id), ['second']);
});

test('the route must finish at the fixed end on the same day', () => {
  const result = scheduleDay([stop('late', [23], 115, 60)], { end: stop('airport', [], 115.2) });
  assert.equal(result.endBlocked, true);
  assert.deepEqual(result.conflictIds, ['late']);
});

test('legacy single times are read as hourly windows without overriding explicit unrestricted hours', () => {
  assert.deepEqual(visitHours({ time: '11:30' }), [11]);
  assert.deepEqual(visitHours({ time: '11:30', hours: [] }), []);
  assert.equal(timePreference({ hours: [9, 10, 19] }), '09:00–11:00、19:00–20:00');
  assert.equal(timePreference({ hours: [] }), '不限时段');
});
