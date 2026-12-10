import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNanjingLeg, parseRoadRoute, selectedRoadRoute, setRoadRoute } from '../src/road-routes.js';

const leg = { from: { id: 'a', lng: 118.78, lat: 32.01 }, to: { id: 'b', lng: 118.79, lat: 32.02 } };
const payload = { code: 'Ok', routes: [{ distance: 2000, duration: 600, geometry: { type: 'LineString', coordinates: [[118.78, 32.01], [118.78, 32.02], [118.79, 32.02]] } }] };

test('road geometry is retained and far-away snapped endpoints are rejected', () => {
  assert.ok(isNanjingLeg(leg));
  assert.deepEqual(parseRoadRoute(payload, leg, 'walk').coordinates, payload.routes[0].geometry.coordinates);
  const moved = { ...leg, to: { ...leg.to, lat: 32.03 } };
  assert.throws(() => parseRoadRoute(payload, moved, 'walk'), /离标记太远/);
  assert.throws(() => parseRoadRoute({ code: 'NoRoute' }, leg, 'walk'), /未找到/);
});

test('changing mode updates only the selected leg; edits do not reuse stale geometry', () => {
  const second = { from: leg.to, to: { id: 'c', lng: 118.8, lat: 32.03 } };
  const day = {};
  const walk = parseRoadRoute(payload, leg, 'walk');
  day.roadRoutes = setRoadRoute(day, [leg, second], second, walk);
  day.roadRoutes = setRoadRoute(day, [leg, second], leg, { ...walk, mode: 'drive' });
  assert.equal(selectedRoadRoute(day, leg).mode, 'drive');
  assert.equal(selectedRoadRoute(day, second).mode, 'walk');
  assert.equal(selectedRoadRoute(day, { ...leg, from: { ...leg.from, lng: 118.781 } }), undefined);
  day.roadRoutes = setRoadRoute(day, [leg, second], leg, null);
  assert.equal(selectedRoadRoute(day, leg), undefined);
  assert.equal(selectedRoadRoute(day, second), walk);
});
