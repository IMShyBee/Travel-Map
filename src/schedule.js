import { selectedRoadRoute, transitMinutes } from './road-routes.js';

export const defaultStay = 45;
const hours = Array.from({ length: 24 }, (_, i) => i);
const dayEnd = 1440;

export function visitHours(point) {
  if (Array.isArray(point.hours)) return [...new Set(point.hours.filter((h) => Number.isInteger(h) && h >= 0 && h < 24))].sort((a, b) => a - b);
  const match = /^(\d\d):[0-5]\d$/.exec(point.time || '');
  return match && +match[1] < 24 ? [+match[1]] : [];
}

export const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

function windows(point) {
  const chosen = visitHours(point);
  const ranges = [];
  for (const hour of chosen.length ? chosen : hours) {
    const start = hour * 60;
    if (ranges.at(-1)?.[1] === start) ranges.at(-1)[1] += 60;
    else ranges.push([start, start + 60]);
  }
  return ranges;
}

export const timePreference = (point) => visitHours(point).length ? windows(point).map(([start, end]) => `${clock(start)}–${clock(end)}`).join('、') : '不限时段';

function distance(a, b) {
  if (!a || !b) return 0;
  const rad = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lng - b.lng) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function legEstimate(day, { from, to }) {
  const road = from && to && selectedRoadRoute(day, { from, to });
  if (road) return { km: road.distance / 1000, minutes: Math.ceil(road.duration / 60), mode: road.mode };
  const km = distance(from, to);
  const minutes = from && to && transitMinutes(day, { from, to });
  if (minutes) return { km, minutes, mode: 'transit' };
  return { km, minutes: Math.ceil(km * 4) };
}

export function travelTotals(day, legs) {
  const total = { km: 0, minutes: 0, estimated: 0 };
  for (const leg of legs) {
    const { km, minutes, mode } = legEstimate(day, leg);
    total.km += km;
    total.minutes += minutes;
    if (!mode || mode === 'transit') total.estimated++;
  }
  return total;
}

export function scheduleDay(points, { start, end, roadRoutes, fixedOrder = false } = {}) {
  // Use the same role-specific keys as anchoredRoute, even for a round trip.
  if (start) start = { ...start, id: `${start.id}:start` };
  if (end) end = { ...end, id: `${end.id}:end` };
  const stops = points.filter((p) => p.status !== 'skipped').map((p, i) => ({ point: p, windows: windows(p), stay: p.stayMinutes ?? defaultStay, bit: 1n << BigInt(i) }));
  const cache = new Map();
  const cost = (from, to) => {
    if (!cache.has(from)) cache.set(from, new Map());
    const row = cache.get(from);
    if (!row.has(to)) row.set(to, legEstimate({ roadRoutes }, { from, to }));
    return row.get(to);
  };
  if (!stops.length) return cost(start, end).minutes > dayEnd ? { conflictIds: [], endBlocked: true } : { points: [...points], visits: [] };
  const chain = [start, ...stops.map(s => s.point), end];
  const follows = new Map(), precedes = new Map();
  for (let i = 1; i < chain.length; i++) {
    const from = chain[i - 1], to = chain[i];
    if (fixedOrder || cost(from, to).mode) {
      follows.set(from, to);
      precedes.set(to, from);
    }
  }
  const constraints = { start, end, cost, follows, precedes };
  // Prefer a normal day start, but allow earlier times when an explicit window requires it.
  const departure = Math.min(9 * 60, ...stops.filter(({ point }) => visitHours(point).length).map(({ windows }) => windows[0][0]));
  const result = searchSchedule(points, stops, constraints, departure);
  return result.conflictIds && departure > 0 ? searchSchedule(points, stops, constraints, 0) : result;
}

function searchSchedule(points, stops, { start, end, cost, follows, precedes }, departure) {
  const initial = { mask: 0n, at: -1, finish: departure, km: 0, order: [] };
  let states = [initial];
  for (let depth = 0; depth < stops.length; depth++) {
    const next = [];
    const blocked = new Set();
    let endBlocked = false;
    for (const state of states) {
      const previous = stops[state.at]?.point || start;
      for (let i = 0; i < stops.length; i++) {
        const stop = stops[i];
        if (state.mask & stop.bit) continue;
        if (follows.has(previous) && follows.get(previous) !== stop.point) continue;
        if (precedes.has(stop.point) && precedes.get(stop.point) !== previous) continue;
        const last = depth === stops.length - 1;
        if (!last && follows.has(stop.point) && follows.get(stop.point) === end) continue;
        if (last && precedes.has(end) && precedes.get(end) !== stop.point) continue;
        const { km, minutes } = cost(previous, stop.point);
        const arrival = state.finish + minutes;
        const window = stop.windows.find(([from, to]) => Math.max(from, arrival) + stop.stay <= to);
        if (!window) { blocked.add(stop.point.id); continue; }
        const begin = Math.max(arrival, window[0]), finish = begin + stop.stay;
        const { km: toEnd, minutes: endMinutes } = cost(stop.point, end);
        if (finish > dayEnd || (last && finish + endMinutes > dayEnd)) { blocked.add(stop.point.id); endBlocked = true; continue; }
        next.push({ mask: state.mask | stop.bit, at: i, finish, km: state.km + km, score: state.km + km + toEnd, order: [...state.order, { index: i, start: begin, end: finish }] });
      }
    }
    if (!next.length) return { conflictIds: [...blocked], endBlocked };
    next.sort((a, b) => a.score - b.score || a.finish - b.finish);
    const frontier = new Map();
    states = [];
    for (const state of next) {
      const key = `${state.mask}:${state.at}`;
      if ((frontier.get(key) ?? Infinity) <= state.finish) continue;
      frontier.set(key, state.finish);
      states.push(state);
      if (states.length >= 256) break;
    }
  }
  const visits = states[0].order.map(({ index, ...time }) => ({ id: stops[index].point.id, ...time }));
  let i = 0;
  return { visits, points: points.map((point) => point.status === 'skipped' ? point : stops[states[0].order[i++].index].point) };
}
