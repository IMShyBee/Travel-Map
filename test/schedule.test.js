import assert from 'node:assert/strict';
import test from 'node:test';
import { scheduleDay, timePreference, visitHours } from '../src/schedule.js';

const stop = (id, hours, lng = 115, stayMinutes = 45) => ({ id, hours, lng, lat: 28, stayMinutes, status: 'planned' });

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
