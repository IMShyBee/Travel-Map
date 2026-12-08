import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortedTrips, tripDayDate, validTripDate } from '../src/trip-dates.js';

test('travel dates cross leap days and year boundaries without using local time', () => {
  assert.equal(tripDayDate('2028-02-28', 1), '2028-02-29');
  assert.equal(tripDayDate('2026-12-31', 1), '2027-01-01');
  assert.equal(validTripDate('2026-02-29'), '');
  assert.equal(tripDayDate(undefined, 0), '');
});

test('trip selector sorts latest dates first and keeps undated trips last', () => {
  assert.deepEqual(sortedTrips({ blank: {}, early: { startDate: '2026-09-05' }, late: { startDate: '2026-10-01' }, legacy: { startDate: '' } }).map(([id]) => id), ['late', 'early', 'blank', 'legacy']);
});
