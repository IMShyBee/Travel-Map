import { strToU8, Unzip, zipSync } from 'fflate';
import { readImageBytes, normalizeImage } from './media-image.js';
import { validTripDate } from './trip-dates.js';
import { anchoredRoute } from './planner.js';
import { getLegs } from './trip.js';
import { parseRoadRoute, roadKey, selectedRoadRoute, transitMinutes } from './road-routes.js';

const format = 'trip-starmap-single-trip-v1';
const maxBytes = 100 * 1024 * 1024;
const maxPhoto = 15 * 1024 * 1024;
const maxManifest = 2 * 1024 * 1024;
const maxEntries = 501;
const validId = x => typeof x === 'string' && /^[\w-]{1,128}$/.test(x);
const text = (x, max = 160) => typeof x === 'string' ? x.slice(0, max) : '';
const array = (x, max) => { if (!Array.isArray(x) || x.length > max) throw new Error('备份中的行程数据不完整或超出限制。'); return x; };
const coords = (lat, lng) => Number.isFinite(lat) && Math.abs(lat) <= 85 && Number.isFinite(lng) && Math.abs(lng) <= 180;

export function restoreTripCopy(raw, makeId) {
  if (!raw || !text(raw.name).trim() || !Array.isArray(raw.center) || !coords(...raw.center)) throw new Error('备份缺少旅行名称或地图位置。');
  const ids = new Map(), used = new Set();
  const remap = id => { if (!validId(id)) throw new Error('备份含无效的地点编号。'); if (!ids.has(id)) ids.set(id, makeId()); return ids.get(id); };
  const point = (p, anchor = false) => {
    if (!p || !text(p.name).trim() || !coords(p.lat, p.lng) || used.has(p.id)) throw new Error('备份含无效或重复的地点。');
    used.add(p.id);
    const kind = ['hotel', 'station', 'airport'].includes(p.kind) ? p.kind : undefined;
    if (anchor && !kind) throw new Error('备份含无效的交通地点。');
    return { id: remap(p.id), name: text(p.name), lat: p.lat, lng: p.lng, kind,
      ...(p.placeId ? { placeId: remap(p.placeId) } : {}), category: text(p.category), tip: text(p.tip, 4000), note: text(p.note, 4000), time: text(p.time, 5),
      status: ['planned', 'visited', 'skipped'].includes(p.status) ? p.status : 'planned',
      ...(Array.isArray(p.hours) ? { hours: [...new Set(p.hours.filter(h => Number.isInteger(h) && h >= 0 && h < 24))] } : {}),
      ...(Number.isInteger(p.stayMinutes) && p.stayMinutes >= 5 && p.stayMinutes <= 1440 ? { stayMinutes: p.stayMinutes } : {}), referenceLocation: !!p.referenceLocation };
  };
  const anchors = array(raw.anchors, 500).map(p => point(p, true));
  const anchorIds = new Set(anchors.map(p => p.id));
  const candidates = array(raw.candidates, 1000).map(p => point(p));
  if (!raw.days?.length) throw new Error('备份没有每日行程。');
  const days = array(raw.days, 30).map((d, i) => {
    const points = array(d?.points, 1000).map(p => point(p));
    const pointIds = new Set(points.map(p => p.id));
    const endpoint = id => anchorIds.has(ids.get(id)) ? ids.get(id) : undefined;
    const copy = { id: makeId(), date: text(d.date) || `第 ${i + 1} 天`, title: text(d.title) || `第 ${i + 1} 天行程`, points,
      startId: endpoint(d.startId), endId: endpoint(d.endId), routed: d.routed !== false,
      schedule: (Array.isArray(d.schedule) ? d.schedule : []).flatMap(v => v && pointIds.has(ids.get(v.id)) && Number.isInteger(v.start) && Number.isInteger(v.end) && v.start >= 0 && v.end <= 1440 && v.start < v.end ? [{ id: ids.get(v.id), start: v.start, end: v.end }] : []) };
    if (d.roadRoutes) {
      const original = getLegs(anchoredRoute(d, raw.anchors));
      const restored = getLegs(anchoredRoute(copy, anchors));
      copy.roadRoutes = Object.fromEntries(restored.flatMap((leg, index) => {
        if (!original[index] || original.length !== restored.length) return [];
        const minutes = transitMinutes(d, original[index]);
        if (minutes) return [[roadKey(leg), { mode: 'transit', minutes }]];
        const route = selectedRoadRoute(d, original[index]);
        if (!route) return [];
        try { return [[roadKey(leg), parseRoadRoute({ code: 'Ok', routes: [{ ...route, geometry: { type: 'LineString', coordinates: route.coordinates } }] }, leg, route.mode)]]; }
        catch { return []; }
      }));
    }
    return copy;
  });
  return { ids, used, trip: { custom: true, name: text(raw.name, 40), location: text(raw.location, 60), center: raw.center.slice(0, 2), startDate: validTripDate(raw.startDate), duration: `${days.length} 天`, coverTitle: text(raw.coverTitle, 40) || text(raw.name, 40), coverLabel: text(raw.coverLabel, 60), preset: text(raw.preset, 20), anchors, candidates, days } };
}

export async function packTripZip(trip, media) {
  restoreTripCopy(trip, () => Math.random().toString(36).slice(2));
  const entries = [];
  const files = {};
  let bytes = 0;
  for (const [i, item] of array(media, maxEntries - 1).entries()) {
    const blob = await normalizeImage(item.blob);
    bytes += blob.size;
    if (blob.size > maxPhoto || bytes > maxBytes - maxManifest) throw new Error('照片过多或文件过大，单趟 ZIP 上限为 100 MB。');
    const path = `media/${i}`;
    entries.push({ path, name: item.name, kind: item.kind || 'photo', pointId: item.pointId, placeId: item.placeId });
    files[path] = new Uint8Array(await readImageBytes(blob));
  }
  files['trip.json'] = strToU8(JSON.stringify({ format, trip, media: entries }));
  if (files['trip.json'].length > maxManifest) throw new Error('行程数据过大。');
  // Store already-compressed image bytes as-is, to bound memory and decoding work.
  return zipSync(files, { level: 0 });
}

export async function unpackTripZip(file, makeId) {
  if (!file.size || file.size > maxBytes) throw new Error('请选择不超过 100 MB 的旅行 ZIP。');
  const files = new Map();
  let total = 0;
  const zip = new Unzip(entry => {
    const cap = entry.name === 'trip.json' ? maxManifest : maxPhoto;
    if (!/^(trip\.json|media\/\d{1,3})$/.test(entry.name) || files.size >= maxEntries || files.has(entry.name) || entry.compression !== 0 || !Number.isFinite(entry.size) || entry.size > cap) throw new Error('此 ZIP 不是受支持的旅行备份。');
    let size = 0;
    const chunks = [];
    files.set(entry.name, chunks);
    entry.ondata = (error, data, final) => {
      if (error) throw error;
      size += data.length; total += data.length;
      if (size > cap || total > maxBytes) throw new Error('备份解包后超出大小限制。');
      chunks.push(data);
      if (final && size !== entry.size) throw new Error('备份文件不完整。');
    };
    entry.start();
  });
  const bytes = new Uint8Array(await readImageBytes(file));
  // Our exporter writes a standard ZIP with no archive comment. Reject a partial download.
  const footer = bytes.length - 22;
  if (footer < 0 || bytes[footer] !== 0x50 || bytes[footer + 1] !== 0x4b || bytes[footer + 2] !== 5 || bytes[footer + 3] !== 6 || bytes[footer + 20] || bytes[footer + 21]) throw new Error('旅行 ZIP 不完整或格式不受支持。');
  zip.push(bytes, true);
  if (!files.has('trip.json')) throw new Error('ZIP 缺少旅行清单。');
  let manifest;
  try { manifest = JSON.parse(await new Blob(files.get('trip.json')).text()); } catch { throw new Error('旅行清单无法读取。'); }
  if (manifest?.format !== format) throw new Error('不支持此旅行备份版本。');
  const { trip, ids, used } = restoreTripCopy(manifest.trip, makeId);
  const entries = array(manifest.media, maxEntries - 1);
  if (files.size !== entries.length + 1 || new Set(entries.map(e => e?.path)).size !== entries.length) throw new Error('备份内照片清单与文件不一致。');
  const media = [];
  for (const e of entries) {
    if (!e || !/^media\/\d{1,3}$/.test(e.path) || !files.has(e.path)) throw new Error('备份缺少照片文件。');
    const blob = await normalizeImage(new Blob(files.get(e.path)));
    const id = makeId();
    if (e.kind === 'cover') {
      if (trip.coverMediaId) throw new Error('备份包含多张封面。');
      trip.coverMediaId = id;
      media.push({ id, kind: 'cover', name: 'cover', blob });
    } else {
      if (e.kind !== 'photo' || (e.placeId ? !ids.has(e.placeId) : !used.has(e.pointId))) throw new Error('照片关联的地点不存在。');
      media.push({ id, kind: 'photo', name: text(e.name) || '旅途照片', pointId: e.placeId ? undefined : ids.get(e.pointId), placeId: ids.get(e.placeId), blob });
    }
  }
  return { trip, media };
}
