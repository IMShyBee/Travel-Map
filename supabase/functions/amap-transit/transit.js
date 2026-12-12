const text = v => typeof v === 'string' ? v.trim() : '';
const number = v => (typeof v === 'number' || text(v)) && Number.isFinite(+v) && +v >= 0 ? +v : null;
const minutes = v => number(v) > 0 ? Math.ceil(+v / 60) : null;

export function checkResponse(data) {
  if (String(data?.status) === '1') return data;
  const code = String(data?.infocode);
  if (['10003','10004','10010','10019','10020','10021','10044'].includes(code)) throw Error('limit');
  if (['10001','10002','10005','10006','10007','10008','10009','10012','10013'].includes(code)) throw Error('key');
  if (['20800','20803'].includes(code)) throw Error('region');
  throw Error('provider');
}

export function parseTransit(data) {
  checkResponse(data);
  const routes = data.route?.transits;
  if (String(data.count) === '0' && !routes?.length) return [];
  if (!Array.isArray(routes) || !routes.length) throw Error('provider');
  const plans = [];
  for (const route of routes) {
    const steps = [];
    let rides = 0, incomplete = false;
    if (!Array.isArray(route?.segments)) continue;
    for (const segment of route.segments) {
      if (segment.railway?.name || segment.taxi?.distance) { incomplete = true; break; }
      const walk = segment.walking;
      if (number(walk?.distance) > 0) steps.push({ walk: +walk.distance, minutes: minutes(walk.duration) });
      const line = segment.bus?.buslines?.[0];
      if (!line) continue;
      const from = text(line.departure_stop?.name), to = text(line.arrival_stop?.name);
      if (!from || !to || !text(line.name)) { incomplete = true; break; }
      rides++;
      steps.push({ line: text(line.name), from, to, stops: number(line.via_num) === null ? null : +line.via_num + 1,
        entrance: text(segment.entrance?.name), exit: text(segment.exit?.name), minutes: minutes(line.duration) });
    }
    if (!incomplete && rides && minutes(route.duration)) plans.push({ steps, minutes: minutes(route.duration),
      fare: number(route.cost), walking: number(route.walking_distance), transfers: rides - 1 });
  }
  if (!plans.length && routes.every(r => Array.isArray(r?.segments) && r.segments.length && r.segments.every(s => number(s.walking?.distance) > 0 && !s.bus?.buslines?.length && !s.railway?.name && !s.taxi?.distance))) return [];
  if (!plans.length) throw Error('unsupported');
  return plans.sort((a,b) => a.minutes - b.minutes).slice(0,3);
}

export function validRequest(body) {
  return [body?.from, body?.to].every(p => Number.isFinite(p?.lng) && p.lng >= 73 && p.lng <= 135 && Number.isFinite(p.lat) && p.lat >= 18 && p.lat <= 54)
    && (!body.date || /^\d{4}-\d{2}-\d{2}$/.test(body.date)) && (!body.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time));
}

export async function queryTransit(body, request) {
  const locations = [body.from, body.to].map(p => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join('|');
  const converted = await request('assistant/coordinate/convert', { locations, coordsys:'gps' });
  const points = text(converted.locations).split(';');
  if (points.length !== 2 || !points.every(s => /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(s))) throw Error('provider');
  const [origin,destination] = points.map(s => s.split(',').map(n => Number(n).toFixed(6)).join(','));
  const codes = [];
  for (const location of [origin,destination]) {
    const result = await request('geocode/regeo', { location, extensions:'base' });
    const code = text(result.regeocode?.addressComponent?.citycode);
    if (!code) throw Error('region');
    codes.push(code);
  }
  if (codes[0] !== codes[1]) throw Error('region');
  const plans = parseTransit(await request('direction/transit/integrated', { origin,destination,city:codes[0],extensions:'all',nightflag:'1',
    ...(body.date ? {date:body.date}:{}), ...(body.time ? {time:body.time}:{}) }));
  return {plans, origin, destination};
}
