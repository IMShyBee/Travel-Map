import test from 'node:test';
import assert from 'node:assert/strict';
import { nanjingNetwork, transportOptions } from '../src/transport.js';

const station = name => { const [lat,lng] = nanjingNetwork.stations[name]; return { lat, lng }; };

test('local estimates work outside the metro area without inventing lines', () => {
  const { options, inNanjing } = transportOptions({lat:35,lng:135.7}, {lat:35.03,lng:135.72});
  assert.equal(inNanjing, false);
  assert.deepEqual(options.map(p => p.kind), ['taxi', 'walk']);
  assert.ok(options.every(p => p.minutes > 0));
});

test('Nanjing metro uses real line order and its steps add up to the total', () => {
  const option = transportOptions(station('南京南站'), station('夫子庙')).options.find(p => p.kind === 'metro');
  assert.deepEqual(option.steps.filter(s => s.line).map(s => [s.line,s.from,s.to,s.stops]), [['3号线','南京南站','夫子庙',6]]);
  assert.equal(option.minutes, option.steps.reduce((sum, s) => sum + s.minutes, 0));
});

test('airport metro includes connecting line and transfer time', () => {
  const option = transportOptions(station('禄口机场'), station('新街口')).options.find(p => p.kind === 'metro');
  assert.deepEqual(option.steps.filter(s => s.line).map(s => s.line), ['S1号线', '1号线']);
  assert.ok(option.steps.some(s => s.text?.includes('南京南站') && s.text.includes('换乘')));
});

test('repeated visits to the same place require no transfer', () => {
  const point = station('南京南站');
  assert.equal(transportOptions(point, point).samePlace, true);
});
