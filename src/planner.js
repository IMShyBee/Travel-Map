import { trips } from './trip.js';
import { resolveCity } from './destinations.js';

const extra = {
  nanchang: [
    ['绳金塔', 28.6622, 115.8872, '古迹｜老城'], ['八一公园', 28.6835, 115.8913, '公园｜散步'],
    ['八大山人纪念馆', 28.5994, 115.9126, '艺术｜园林'], ['南昌汉代海昏侯国遗址博物馆', 28.9705, 116.034, '博物馆｜考古｜远郊'],
  ],
  kyoto: [
    ['金阁寺', 35.03937, 135.72924, '寺院｜建筑｜摄影'], ['京都御苑', 35.023, 135.762, '园林｜散步'],
    ['银阁寺', 35.0270, 135.7982, '寺院｜园林'], ['京都站', 34.98585, 135.75877, '交通｜建筑'],
  ],
};

const group = { '城市地标': '地标｜广场', '登阁观景': '古迹｜摄影', '老街晚餐': '老城｜美食', '博物馆': '博物馆｜文物', '江岸远眺': '江景｜游乐', '赣江夜景': '江景｜夜游', '红色历史': '历史｜纪念馆', '南昌小吃': '美食｜老城', '街区漫步': '老街｜散步', '神社参拜': '神社｜古迹', '老街探索': '老街｜摄影', '寺院观景': '寺院｜观景', '河畔漫步': '自然｜散步', '庭园参观': '园林｜古迹', '自然风景': '自然｜摄影', '市集美食': '美食｜市集' };

export function createPlan({ id, name, location, count, preset, center }) {
  const city = resolveCity(location || '');
  preset = city?.key || preset;
  const source = Object.hasOwn(trips, preset) ? trips[preset] : null;
  const seeds = city?.places || (source ? [...source.days.flatMap((d) => d.points.map((p) => [p.name, p.lat, p.lng, p.category])), ...extra[preset]] : []);
  const candidates = seeds.map(([name, lat, lng, category], i) => ({ id: `${id}-poi-${i}`, name, lat, lng, category: group[category] || category, time: '', status: 'planned', note: '', ...(city?.places ? { referenceLocation: true } : {}) }));
  return {
    name, location: location || source?.location || '自定义目的地', center: city?.center || source?.center || center,
    coverLabel: 'TRIP PLANNER', coverTitle: '我的旅行草稿', duration: `${count} 天`, summary: candidates.length ? '先从地图上选景点，再为每天生成顺序。' : '暂无候选推荐，可以在地图上创建景点。',
    storageKey: `trip-starmap-${id}`, preset: city?.key || (source ? preset : ''), custom: true, candidates,
    days: Array.from({ length: count }, (_, i) => ({ id: `${id}-day-${i}`, date: `第 ${i + 1} 天`, title: `第 ${i + 1} 天行程`, routed: false, points: [] })),
  };
}

export const labelsFor = (category = '') => [...new Set(category.split(/[|｜、,，]+/).map((s) => s.trim()).filter(Boolean))];

export function suggestOrder(points, start) {
  if (points.length < 2) return [...points];
  const [first, ...remaining] = points;
  const ordered = start ? [] : [first];
  if (start) remaining.unshift(first);
  const rad = Math.PI / 180;
  const distance = (a, b) => Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  while (remaining.length) {
    const current = ordered.at(-1) || start;
    const closest = remaining.reduce((best, p, i) => distance(current, p) < distance(current, remaining[best]) ? i : best, 0);
    ordered.push(remaining.splice(closest, 1)[0]);
  }
  return ordered;
}

export function dayAnchors(day, anchors) {
  const find = (id) => anchors.find((p) => p.id === id);
  return { start: find(day?.startId), end: find(day?.endId) };
}

export const placeIdOf = (point) => point.placeId || point.id;

export function createVisit(place, id) {
  const { name, lat, lng, kind, category, tip } = place;
  return { id, placeId: placeIdOf(place), name, lat, lng, kind, category, tip, status: 'planned', note: '', time: '' };
}

// Keep a location snapshot in each visit so it remains usable if the source is removed.
export function syncVisitPlace(days, place) {
  for (const day of days) {
    for (const visit of day.points) {
      if (visit.placeId !== place.id) continue;
      if (visit.lat !== place.lat || visit.lng !== place.lng) delete day.schedule;
      Object.assign(visit, { name: place.name, lat: place.lat, lng: place.lng, category: place.category, kind: place.kind, tip: place.tip });
    }
  }
}

export function anchoredRoute(day, anchors) {
  const { start, end } = dayAnchors(day, anchors);
  return [
    ...(start ? [{ ...start, id: `${start.id}:start`, status: 'visited' }] : []),
    ...day.points,
    ...(end ? [{ ...end, id: `${end.id}:end`, status: 'planned' }] : []),
  ];
}
