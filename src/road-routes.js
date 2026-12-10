export const roadNames = { walk: '步行', drive: '驾车' };
const profiles = { walk: 'foot', drive: 'car' };

export function isNanjingLeg({ from, to }) {
  return [from, to].every(({ lat, lng }) => lat >= 31.7 && lat <= 32.25 && lng >= 118.55 && lng <= 119.05)
    && (from.lat !== to.lat || from.lng !== to.lng);
}

export const roadKey = ({ from, to }) => JSON.stringify([from.id, to.id, from.lat, from.lng, to.lat, to.lng]);
const closeTo = ([lng, lat], p) => Math.hypot((lng - p.lng) * Math.cos(p.lat * Math.PI / 180), lat - p.lat) <= .003;

export function parseRoadRoute(data, leg, mode) {
  const route = data?.routes?.[0];
  const coordinates = route?.geometry?.coordinates;
  if (data?.code !== 'Ok' || route?.geometry?.type !== 'LineString' || !Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 6000
    || !coordinates.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90)
    || !Number.isFinite(route.distance) || route.distance <= 0 || !Number.isFinite(route.duration) || route.duration <= 0) throw new Error('未找到可用的道路路线。');
  if (!closeTo(coordinates[0], leg.from) || !closeTo(coordinates.at(-1), leg.to)) throw new Error('路网入口离标记太远，请调整点位后重试。');
  return { mode, coordinates, distance: route.distance, duration: route.duration };
}

let requestQueue = Promise.resolve(), nextRequest = 0;
export function fetchRoadRoute(leg, mode, signal) {
  const task = requestQueue.then(async () => {
    signal?.throwIfAborted();
    if (!isNanjingLeg(leg) || !Object.hasOwn(profiles, mode)) throw new Error('此路段暂不支持道路算路。');
    const delay = nextRequest - Date.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    signal?.throwIfAborted();
    nextRequest = Date.now() + 1100;
    const { from, to } = leg;
    const response = await fetch(`https://routing.openstreetmap.de/routed-${profiles[mode]}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=simplified&geometries=geojson&steps=false`, { signal });
    if (!response.ok) throw new Error(response.status === 429 ? '算路服务繁忙，请稍后重试。' : '算路服务暂不可用，请稍后重试。');
    return parseRoadRoute(await response.json(), leg, mode);
  });
  requestQueue = task.catch(() => {});
  return task;
}

export function selectedRoadRoute(day, leg) {
  const route = day?.roadRoutes?.[roadKey(leg)];
  return route && Object.hasOwn(roadNames, route.mode) && Array.isArray(route.coordinates) && route.coordinates.length > 1 && Number.isFinite(route.distance) && Number.isFinite(route.duration) ? route : undefined;
}

export function setRoadRoute(day, legs, leg, route) {
  const key = roadKey(leg);
  const kept = Object.fromEntries(legs.flatMap(item => {
    const id = roadKey(item);
    return id !== key && day.roadRoutes?.[id] ? [[id, day.roadRoutes[id]]] : [];
  }));
  if (route) kept[key] = route;
  return kept;
}
