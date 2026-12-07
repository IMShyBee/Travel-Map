const stop = (id, name, time, category, lat, lng, status = 'planned') => ({ id, name, time, category, lat, lng, status, note: '' });

export const sampleDays = [
  { id: 'd1', date: '04.12', title: '东山旧街散步', points: [
    stop('gion', '祇园白川', '09:00', '街区漫步', 35.0056, 135.7737, 'visited'),
    stop('yasaka', '八坂神社', '10:00', '神社参拜', 35.00367, 135.77856),
    stop('ninen', '二年坂 & 三年坂', '11:30', '老街探索', 34.99892, 135.78091),
    stop('kiyomizu', '清水寺', '14:00', '寺院观景', 34.99486, 135.78505),
  ] },
  { id: 'd2', date: '04.13', title: '岚山山水之间', points: [
    stop('bridge', '渡月桥', '09:30', '河畔漫步', 35.01283, 135.6779),
    stop('tenryu', '天龙寺', '10:30', '庭园参观', 35.01588, 135.67356),
    stop('bamboo', '岚山竹林', '13:30', '自然风景', 35.01719, 135.67111),
  ] },
  { id: 'd3', date: '04.14', title: '伏见与市集', points: [
    stop('inari', '伏见稻荷大社', '08:30', '神社参拜', 34.96714, 135.77267),
    stop('tofuku', '东福寺', '10:30', '庭园参观', 34.97607, 135.7737),
    stop('market', '锦市场', '13:00', '市集美食', 35.00503, 135.76527),
  ] },
];

const nanchangStop = (id, name, time, category, lat, lng, tip) => ({
  ...stop(`nc-${id}`, name, time, category, lat, lng), tip,
});

const nanchangDays = [
  { id: 'nc-d1', date: '抵达日', title: '登滕王阁，逛老城夜市', points: [
    nanchangStop('bayi-square', '八一广场', '14:00', '城市地标', 28.67505, 115.89946, '中午抵达后先在八一馆或万寿宫一带寄存行李。广场适合简单逛一圈，之后搭地铁或打车去滕王阁。'),
    nanchangStop('tengwang', '滕王阁', '15:30', '登阁观景', 28.68586, 115.87591, '给园区和登阁留约 1.5–2 小时。想登主阁，出发前确认当天开放、购票和最晚入园时间。'),
    nanchangStop('wanshou', '万寿宫历史文化街区', '18:00', '老街晚餐', 28.67896, 115.88375, '从滕王阁步行到老街，边逛边吃。晚餐可试南昌水煮或赣菜，不常吃辣记得提前说。'),
  ] },
  { id: 'nc-d2', date: '完整游玩', title: '江西文博与赣江夜景', points: [
    nanchangStop('museum', '江西省博物馆（红谷滩新馆）', '09:30', '博物馆', 28.70926, 115.87698, '认准红谷滩赣江北大道的新馆，不要去新洲路旧址。留约 2–3 小时，出发前查官方开放和入馆规则；通常周一闭馆。'),
    nanchangStop('star', '南昌之星摩天轮', '16:00', '江岸远眺', 28.64172, 115.85738, '午饭后不必赶场；红谷滩沿江各站距离不短，优先地铁或打车。摩天轮随天气和运营调整，不坐也可以到江边散步。'),
    nanchangStop('qiushui', '秋水广场', '19:00', '赣江夜景', 28.68191, 115.86408, '吃过晚饭再来江边看对岸夜景。想看喷泉，先核对当天是否开放和演出时间。'),
  ] },
  { id: 'nc-d3', date: '返程日', title: '走进八一馆，吃碗粉再出发', points: [
    nanchangStop('memorial', '南昌八一起义纪念馆', '09:30', '红色历史', 28.67876, 115.88828, '先办理退房或寄存行李，给展馆留约 1.5 小时。通常周一闭馆；提前查官方预约及开放公告。'),
    nanchangStop('zhubao', '珠宝街', '11:30', '南昌小吃', 28.67824, 115.88490, '午饭试南昌拌粉配瓦罐汤，按发车或起飞时间取行李、去车站或机场；这一站可以随时跳过。'),
  ] },
];

export const trips = {
  nanchang: { name: '南昌三天两晚', location: '中国 · 江西', coverLabel: 'NANCHANG, CHINA', coverTitle: '赣江两岸', duration: '3 天 · 2 晚', center: [28.678, 115.884], days: nanchangDays, storageKey: 'trip-starmap-nanchang-v1', summary: '建议两晚都住八一馆或万寿宫附近；馆线尽量避开周一。' },
  kyoto: { name: '京都漫步', location: '日本 · 京都', coverLabel: 'KYOTO, JAPAN', coverTitle: '古都散策', duration: '4月12日 – 4月14日 · 3 天', center: [35.000, 135.779], days: sampleDays, storageKey: 'manyou-trip-v1' },
};

export const nextStop = (points) => points.find((p) => p.status === 'planned');

export function getLegs(points) {
  const route = points.filter((p) => p.status !== 'skipped');
  const next = nextStop(route);
  return route.slice(1).map((to, i) => ({ from: route[i], to,
    state: to.id === next?.id ? 'next' : to.status === 'visited' && route[i].status === 'visited' ? 'done' : 'planned',
  }));
}

export function movePoint(points, index, offset) {
  const target = index + offset;
  if (index < 0 || index >= points.length || target < 0 || target >= points.length) return points;
  const copy = [...points];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}
