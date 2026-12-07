import assert from 'node:assert/strict';
import test from 'node:test';
import { amapSearchUrl, googleDirectionsUrl, isMobileMapDevice } from '../src/map-links.js';

test('phone and iPad links request the AMap app while desktop links stay on the web', () => {
  for (const [device, app] of [
    [{ userAgent: 'Mozilla/5.0 (iPhone)' }, true],
    [{ userAgent: 'Mozilla/5.0 (Linux; Android 15)' }, true],
    [{ platform: 'MacIntel', maxTouchPoints: 5 }, true],
    [{ platform: 'Win32', maxTouchPoints: 5 }, false],
    [{ platform: 'MacIntel', maxTouchPoints: 0 }, false],
  ]) {
    const url = new URL(amapSearchUrl('滕王阁 & 北门', isMobileMapDevice(device)));
    assert.equal(url.origin, 'https://uri.amap.com');
    assert.equal(url.pathname, '/search');
    assert.equal(url.searchParams.get('keyword'), '滕王阁 & 北门');
    assert.equal(url.searchParams.get('city'), '360100');
    assert.equal(url.searchParams.get('callnative'), app ? '1' : '0');
  }
});

test('Google Maps directions preserve destination coordinates and walking mode', () => {
  const url = new URL(googleDirectionsUrl({ lat: 35, lng: 135.78 }));
  assert.equal(url.host, 'www.google.com');
  assert.equal(url.searchParams.get('destination'), '35,135.78');
  assert.equal(url.searchParams.get('travelmode'), 'walking');
});
