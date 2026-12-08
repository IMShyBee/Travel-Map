// Nanjing core corridors only, in station order. Coordinates are approximate
// boarding locations, not a promise that a particular entrance is open.
export const nanjingNetwork = {
  stations: {
    '红山动物园': [32.0980,118.7969], '南京站': [32.0864,118.7973], '玄武门': [32.0730,118.7784], '鼓楼': [32.0596,118.7838],
    '新街口': [32.0414,118.7831], '三山街': [32.0237,118.7822], '中华门': [32.0065,118.7755], '南京南站': [31.9708,118.7968],
    '鱼嘴': [31.9802,118.6496], '元通': [32.0034,118.7196], '上海路': [32.0419,118.7730], '大行宫': [32.0412,118.7954],
    '明故宫': [32.0390,118.8165], '苜蓿园': [32.0403,118.8340], '下马坊': [32.0345,118.8576], '金马路': [32.0682,118.9147],
    '鸡鸣寺': [32.0555,118.7992], '常府街': [32.0331,118.7956], '夫子庙': [32.0249,118.7913], '武定门': [32.0159,118.7932],
    '云南路': [32.0610,118.7716], '草场门': [32.0577,118.7538], '龙江': [32.0620,118.7380], '禄口机场': [31.7358,118.8664],
  },
  lines: {
    '1号线': '红山动物园 南京站 新模范马路 玄武门 鼓楼 珠江路 新街口 张府园 三山街 中华门 安德门 天隆寺 软件大道 花神庙 南京南站',
    '2号线': '鱼嘴 天保街 青莲街 螺塘路 油坊桥 雨润大街 元通 奥体东 兴隆大街 集庆门大街 云锦路 莫愁湖 汉中门 上海路 新街口 大行宫 西安门 明故宫 苜蓿园 下马坊 孝陵卫 钟灵街 马群 金马路',
    '3号线': '南京站 南京林业大学·新庄 鸡鸣寺 浮桥 大行宫 常府街 夫子庙 武定门 雨花门 卡子门 大明路 明发广场 南京南站',
    '4号线': '龙江 草场门 云南路 鼓楼 鸡鸣寺 九华山 岗子村 蒋王庙 王家湾 聚宝山 苏宁总部·徐庄 金马路',
    'S1号线': '南京南站 翠屏山 河海大学·佛城西路 吉印大道 正方中路 翔宇路北 翔宇路南 禄口机场',
  },
};

export function distanceKm(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*r/2)**2 + Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin((b.lng-a.lng)*r/2)**2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

const walk = km => Math.ceil(1.3 * km * 60 / 4.5);
const taxi = km => Math.ceil(1.4 * km * 60 / 24) + 5;
const firstWait = 5;

function metroOption(a, b, network, rideToStation) {
  const graph = new Map();
  for (const [line, path] of Object.entries(network.lines)) {
    const stations = path.split(' ');
    stations.forEach((station, i) => {
      if (!graph.has(station)) graph.set(station, []);
      for (const to of [stations[i-1], stations[i+1]].filter(Boolean)) graph.get(station).push({ to, line });
    });
  }
  const exits = new Map(), queue = [], best = new Map();
  const put = state => {
    const key = `${state.origin}|${state.at}|${state.line || ''}`;
    if ((best.get(key) ?? Infinity) <= state.total) return;
    best.set(key, state.total); queue.push({ ...state, key });
  };
  for (const [name, [lat, lng]] of Object.entries(network.stations)) {
    const access = distanceKm(a, {lat,lng}), egress = distanceKm(b, {lat,lng});
    if (access <= (rideToStation ? 6 : 1.7) && graph.has(name)) {
      const minutes = rideToStation ? taxi(access) : walk(access);
      put({ origin: name, at: name, total: minutes + firstWait, steps: [{ text: `${rideToStation ? '打车至' : '步行至'}${name}`, minutes }, { text: '进站、候车', minutes: firstWait }] });
    }
    if (egress <= 1.7) exits.set(name, walk(egress));
  }
  let result;
  while (queue.length) {
    queue.sort((x,y) => y.total-x.total);
    const current = queue.pop();
    if (best.get(current.key) !== current.total) continue;
    if (result && current.total >= result.minutes) break;
    if (current.line && current.at !== current.origin && exits.has(current.at)) {
      const last = exits.get(current.at), minutes = current.total + last;
      if (!result || minutes < result.minutes) result = { kind: rideToStation ? 'taxi-metro' : 'metro', title: rideToStation ? '打车 + 地铁 + 步行' : '步行 + 地铁 + 步行', minutes, steps: [...current.steps, { text: `从${current.at}步行至目的地`, minutes: last }] };
    }
    for (const edge of graph.get(current.at) || []) {
      const transfer = current.line && current.line !== edge.line;
      const ride = edge.line === 'S1号线' ? 5 : 3;
      const steps = [...current.steps];
      if (transfer) steps.push({ text: `在${current.at}换乘、候车`, minutes: 8 });
      if (current.line === edge.line) {
        const previous = steps.pop();
        steps.push({ ...previous, to: edge.to, stops: previous.stops + 1, minutes: previous.minutes + ride });
      } else steps.push({ line: edge.line, from: current.at, to: edge.to, stops: 1, minutes: ride });
      put({ origin: current.origin, at: edge.to, line: edge.line, total: current.total + ride + (transfer ? 8 : 0), steps });
    }
  }
  return result;
}

export function transportOptions(a, b) {
  const km = distanceKm(a, b);
  if (km < .02) return { km, options: [], samePlace: true };
  const options = [{ kind: 'walk', title: '全程步行', minutes: walk(km) }, { kind: 'taxi', title: '全程打车', minutes: taxi(km) }];
  const inNanjing = [a,b].every(({lat,lng}) => lat >= 31.7 && lat <= 32.2 && lng >= 118.6 && lng <= 119);
  if (inNanjing && km >= .65) {
    const metro = metroOption(a, b, nanjingNetwork, false);
    const mixed = metroOption(a, b, nanjingNetwork, true);
    if (metro) options.push(metro);
    if (mixed && (!metro || mixed.minutes + 3 <= metro.minutes)) options.push(mixed);
  }
  return { km, inNanjing, options: options.sort((x,y) => x.minutes-y.minutes) };
}
