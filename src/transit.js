import { distanceKm } from './transport.js';
import { tripDayDate } from './trip-dates.js';
import { clock } from './schedule.js';

export function transitRequest({ from, to }, day, startDate, index, road) {
  const meters = road?.mode === 'walk' ? road.distance : distanceKm(from, to) * 1000;
  if (meters < 500) return { reason: '无公共出行 · 距离不足 500 米，建议步行' };
  const point = ({lng,lat}) => ({lng,lat});
  const end = day.schedule?.find(v => v.id === from.id)?.end;
  const date = tripDayDate(startDate, index);
  const time = Number.isInteger(end) && end >= 0 && end < 1440 ? clock(end) : '';
  return { body: {from:point(from), to:point(to), date, time} };
}

const errors = {
  auth: '登录已失效，请重新登录。',
  setup: '公共交通服务尚未完成数据库配置。',
  key: '请检查高德 Web 服务密钥及接口权限。',
  limit: '公共交通查询已达到频率或配额限制，请稍后重试。',
  region: '暂不支持该地区或跨城出行。',
  unsupported: '暂时无法完整显示这条换乘方案。',
  provider: '高德查询失败，请稍后重试。'
};

export async function queryPlans(client, body, signal) {
  const { data, error } = await client.functions.invoke('amap-transit', {body, signal});
  if (error?.context?.status === 401) throw Error(errors.auth);
  if (error?.context?.status === 404) throw Error('公共交通服务尚未部署。');
  if (error) throw Error('公共交通服务连接失败，请检查网络及函数部署。');
  if (data?.error || !Array.isArray(data?.plans)) throw Error(errors[data?.error] || errors.provider);
  return data;
}

export function transitResults({plans, origin, destination}, body, index, safe) {
  if (!plans.length) return `<p>${body.time || body.date ? '当前时段' : ''}无公共出行</p>`;
  const url = new URL('https://uri.amap.com/navigation');
  url.search = new URLSearchParams({from:origin,to:destination,mode:'bus',src:'TripStarMap',callnative:'1'});
  const step = s => {
    const duration = s.minutes ? ` · ${safe(s.minutes)} 分钟` : '';
    if (s.walk) return `<li class="walk-step">步行 ${safe(s.walk)} 米${duration}</li>`;
    const entrance = s.entrance ? `（${safe(s.entrance)}进）` : '';
    const exit = s.exit ? `（${safe(s.exit)}出）` : '';
    return `<li><strong>${safe(s.line)}</strong><br>${safe(s.from)}${entrance} → ${safe(s.to)}${exit}${s.stops ? ` · ${safe(s.stops)} 站` : ''}${duration}</li>`;
  };
  return `<p>高德地图 · ${safe([body.date, body.time].filter(Boolean).join(' ') || '当前时间')} 出发（北京时间）</p>` + plans.map((p,i) => `
    <details ${i === 0 ? 'open' : ''}>
      <summary>方案 ${i+1} · 约 ${safe(p.minutes)} 分钟 · ${p.transfers ? `换乘 ${safe(p.transfers)} 次` : '直达'}</summary>
      <p>${[p.walking != null ? `步行 ${safe(p.walking)} 米` : '', p.fare > 0 ? `预计 ¥${safe(p.fare)}` : ''].filter(Boolean).join(' · ')}</p>
      <ol>${p.steps.map(step).join('')}</ol>
      <form class="transit-confirm" data-index="${index}"><label>预留 <input type="number" min="1" max="1440" required value="${safe(p.minutes)}"> 分钟</label><button class="primary">用于排程</button></form>
    </details>`).join('') + `<p>仅保存公共交通方式及确认的预留时间。出发时间变化后请重新查询。</p><a href="${safe(url.href)}" target="_blank" rel="noopener noreferrer">在高德地图查看两站间公交路线 ↗</a>`;
}
