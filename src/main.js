import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getLegs, movePoint, nextStop, trips as sampleTrips } from './trip.js';
import { anchoredRoute, createPlan, dayAnchors, labelsFor, suggestOrder } from './planner.js';
import { readPhotos, removePhoto, removeTripPhotos, writePhoto } from './photos.js';
import { chinaMapCenter, loadAMap } from './amap.js';
import { amapSearchUrl, googleDirectionsUrl, isMobileMapDevice } from './map-links.js';
import './style.css';

const icon = (name, size = 18) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#lucide-${name}"></use></svg>`;
const iconFiles = import.meta.glob('/node_modules/lucide/icons/{arrow-right,bed-double,calendar-days,check,chevron-down,chevron-right,chevron-up,clock-3,compass,flag,globe,hard-drive,images,info,locate-fixed,map,map-pin,map-pinned,maximize,minimize,minus,navigation,pencil,plane,plus,route,train-front,x}.svg', { eager: true, query: '?raw', import: 'default' });
const symbols = Object.entries(iconFiles).map(([path, raw]) => {
  const name = path.split('/').at(-1).replace('.svg', '');
  return `<symbol id="lucide-${name}" viewBox="0 0 24 24">${raw.slice(raw.indexOf('>', raw.indexOf('<svg')) + 1, raw.indexOf('</svg>'))}</symbol>`;
}).join('');
const safe = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const customKey = 'trip-starmap-plans-v1';
const removedSamplesKey = 'trip-starmap-removed-samples-v1';
let customTrips = {};
try { customTrips = JSON.parse(localStorage.getItem(customKey)) || {}; } catch { /* use examples */ }
let removedSamples = [];
try { const stored = JSON.parse(localStorage.getItem(removedSamplesKey)); if (Array.isArray(stored)) removedSamples = stored; } catch { /* use examples */ }
const trips = { ...Object.fromEntries(Object.entries(sampleTrips).filter(([id]) => !removedSamples.includes(id))), ...customTrips };
const anchorTypes = { hotel: ['酒店', 'bed-double'], station: ['火车站', 'train-front'], airport: ['机场', 'plane'] };
const tripData = Object.fromEntries(Object.entries(trips).map(([id, trip]) => {
  if (trip.custom) return [id, trip.days];
  let saved;
  try { saved = JSON.parse(localStorage.getItem(trip.storageKey)); } catch { /* use the sample */ }
  trips[id] = { ...trip, anchors: Array.isArray(saved?.anchors) ? saved.anchors : [] };
  const savedDays = Array.isArray(saved) ? saved : saved?.days;
  return [id, Array.isArray(savedDays) && savedDays.length ? savedDays : structuredClone(trip.days)];
}));
const requestedTrip = new URLSearchParams(location.search).get('trip');
let tripId = Object.hasOwn(trips, requestedTrip) ? requestedTrip : Object.keys(trips)[0];
let days = tripData[tripId] || [];
const currentTrip = () => trips[tripId];
let dayIndex = 0;
let editing = false;
let exploring = !!currentTrip()?.custom;
let tagFilter = '';
let picking = false;
let world = false;
let mapExpanded = false;
let relocating = null;
let selectedId = null;
let photos = [];
let toastTimer;
let undoAction;
const day = () => days[dayIndex];
const candidates = () => currentTrip()?.candidates || [];
const getCandidate = (id) => candidates().find((p) => p.id === id);
const anchors = () => currentTrip()?.anchors || [];
const getAnchor = (id) => anchors().find((p) => p.id === id);
const getPoint = (id) => day()?.points.find((p) => p.id === id) || getCandidate(id) || getAnchor(id);
const shownCandidates = () => candidates().filter((p) => !tagFilter || labelsFor(p.category).includes(tagFilter));
const $ = (s) => document.querySelector(s);
const mobileMapDevice = isMobileMapDevice(navigator);
const mapLinkTarget = mobileMapDevice ? '' : 'target="_blank" rel="noopener noreferrer"';
const nanchangMapLink = safe(amapSearchUrl('南昌', mobileMapDevice));
const button = (label, action, glyph, cls = 'icon-btn') => `<button type="button" class="${cls}" data-action="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;

$('#app').innerHTML = `<div class="svg-library" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg"><defs>${symbols}</defs></svg></div>
  <header class="topbar"><div class="top-inner">
    <a href="#" class="brand" data-action="home" aria-label="旅游星图 | Trip StarMap"><span class="brand-mark">${icon('map-pinned', 23)}</span><span>旅游星图<small>Trip StarMap</small></span></a>
    <nav class="top-nav" aria-label="主要导航"><button class="nav-current" data-action="home">${icon('map', 17)} 行程地图</button><button data-action="album">${icon('images', 17)} 旅行相册</button></nav>
    <span class="local-badge"><span></span> 本地工作台</span>
  </div></header>
  <main class="workspace">
    <div class="page-kicker"><span></span> 我的旅行 <b>/</b> <div id="trip-location"></div></div>
    <section class="page-heading"><div><h1><b id="trip-name"></b><span>.</span></h1><p id="trip-summary"></p></div>
      <div class="trip-tools"><select id="trip-select" aria-label="切换旅行"></select><button class="secondary world-btn" data-action="world">${icon('globe', 17)} <span>世界地图</span></button><button class="secondary delete-trip-btn" data-action="delete-trip">删除计划</button><button class="primary" data-action="new-trip">${icon('plus', 16)} 新建旅行</button></div>
    </section>
    <div class="boards">
      <aside class="plan" aria-label="旅行行程">
        <div class="trip-cover"><div class="cover-tag">${icon('map-pin', 13)} <span id="cover-location"></span></div><div class="cover-copy"><div id="cover-label"></div><strong id="cover-title"></strong><span>${icon('calendar-days', 14)} <b id="cover-duration"></b></span></div></div>
        <div id="planner-controls" hidden></div>
        <div class="day-tabs" id="day-tabs" aria-label="选择行程日期"></div>
        <div id="anchor-panel"></div>
        <div class="day-content" id="day-content"></div>
      </aside>
      <div class="map-slot"><section class="map-card" aria-label="交互式旅行地图">
        <div id="amap-base" aria-hidden="true" inert hidden></div>
        <div id="map"></div>
        <div class="map-tag"><span class="map-tag-icon">${icon('route', 17)}</span><span><strong id="map-title"></strong><small id="map-subtitle"></small></span></div>
        <div class="map-buttons"><div>${button('全屏地图', 'map-expand', 'maximize')}</div><div>${button('放大', 'zoom-in', 'plus')}${button('缩小', 'zoom-out', 'minus')}</div><div>${button('回到当天路线', 'fit', 'locate-fixed')}<a id="amap-shortcut" class="icon-btn" href="${nanchangMapLink}" ${mapLinkTarget} aria-label="在高德查看南昌" title="在高德查看南昌">${icon('navigation')}</a></div></div>
        <div id="map-hint" hidden></div>
        <div class="map-status" role="status" hidden><span id="map-status-text"></span><button class="secondary" data-action="retry-map">重试</button><a class="secondary" id="map-amap-link" href="${nanchangMapLink}" ${mapLinkTarget}>在高德查看</a></div>
        <div class="map-legend" id="legend"><span><i class="leg-done"></i> 已到访</span><span><i class="leg-next"></i> 下一段</span><span><i class="leg-planned"></i> 待出发</span></div>
        <div class="next-card" id="next-card"></div>
      </section></div>
    </div>
    <footer><span>${icon('compass', 14)} 旅游星图 <b>·</b> 记录每一步旅程</span><span>${icon('hard-drive', 14)} 行程和照片仅保存在当前浏览器</span></footer>
  </main>
  <dialog id="dialog" aria-labelledby="dialog-title"></dialog>
  <div class="toast" role="status" hidden></div>`;

const amapKey = import.meta.env.VITE_AMAP_WEB_KEY?.trim();
const amapHost = import.meta.env.VITE_AMAP_SERVICE_HOST?.trim() || `${location.origin}/_AMapService`;
const map = L.map('map', { zoomControl: false, zoomSnap: 0.5, worldCopyJump: true, attributionControl: false, zoomAnimation: !amapKey }).setView(currentTrip()?.center || [30, 122], currentTrip() ? 14 : 3);
const attribution = L.control.attribution({ prefix: false }).addTo(map);
const japan = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { maxNativeZoom: 18, maxZoom: 19, className: 'japan-tiles', bounds: [[24, 122], [46, 154]], attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">日本国土地理院</a>' });
const global = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}?blankTile=false', { maxNativeZoom: 17, maxZoom: 19, className: 'world-tiles', attribution: '<a href="https://www.esri.com/en-us/legal/terms/data-attributions">Esri、HERE、Garmin 等</a>' });
const chinaStreets = L.tileLayer('https://tile.openstreetmap.de/{z}/{x}/{y}.png', { maxNativeZoom: 18, maxZoom: 19, className: 'world-tiles', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://www.openstreetmap.de/">OpenStreetMap DE</a>' });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
let activeTiles;
let tileFallback = false, lastPrimary, tileTimer;
let amap, amapPending = false, amapFailed = false, amapReady = false, amapActive = false, amapFrame;
const mapCard = $('.map-card');
const amapBase = $('#amap-base');

function setMapStatus(message = '') {
  $('#map-status-text').textContent = message;
  $('#map-amap-link').hidden = tripId !== 'nanchang' || world;
  $('.map-status').hidden = !message;
}

function enableAMap(enable) {
  amapActive = enable;
  amapBase.hidden = !enable && !amapPending;
  mapCard.classList.toggle('has-amap', enable);
  if (!enable) return;
  if (activeTiles) map.removeLayer(activeTiles);
  activeTiles = null;
  clearTimeout(tileTimer);
  setMapStatus();
  syncAMap();
}

function syncAMap() {
  if (!amap || !amapActive || amapFrame) return;
  amapFrame = requestAnimationFrame(() => {
    amapFrame = 0;
    if (amapActive) amap.setZoomAndCenter(Math.min(19, map.getZoom()), chinaMapCenter(map.getCenter()), true);
  });
}

async function startAMap() {
  amapPending = true;
  try {
    const api = await loadAMap(amapKey, amapHost);
    amapBase.hidden = false;
    const [lat, lng] = trips.nanchang.center;
    amap = new api.Map(amapBase, { center: chinaMapCenter({ lat, lng }), zoom: 14, viewMode: '2D', resizeEnable: true });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('高德底图加载超时')), 12000);
      amap.on('complete', () => { clearTimeout(timeout); resolve(); });
    });
    amapReady = true;
  } catch {
    amapFailed = true;
    amap?.destroy();
    amap = null;
  } finally {
    amapPending = false;
    setTiles();
  }
}

function monitorTiles() {
  clearTimeout(tileTimer);
  const layer = activeTiles;
  if (!layer) return;
  const check = () => {
    if (layer !== activeTiles) return;
    if (layer.getContainer()?.querySelector('.leaflet-tile-loaded')) { setMapStatus(); return; }
    if (layer !== osm) { tileFallback = true; setTiles(); }
    else setMapStatus('底图暂未加载，行程点位仍可使用。');
  };
  tileTimer = setTimeout(check, 6000);
}
for (const layer of [japan, global, chinaStreets, osm]) {
  layer.on('loading', () => { if (layer === activeTiles) monitorTiles(); });
  layer.on('tileload', () => { if (layer === activeTiles) setMapStatus(); });
  layer.on('load', () => {
    if (layer === activeTiles && !layer.getContainer()?.querySelector('.leaflet-tile-loaded')) {
      clearTimeout(tileTimer);
      if (layer !== osm) { tileFallback = true; setTiles(); }
      else setMapStatus('底图暂未加载，行程点位仍可使用。');
    }
  });
}
function setTiles() {
  const { lat, lng } = map.getCenter();
  const localChina = !world && (tripId === 'nanchang' || currentTrip()?.preset === 'nanchang') && map.getZoom() >= 8 && Math.abs(lat - 28.68) < 4 && Math.abs(lng - 115.88) < 4;
  if (localChina && amapKey && !amapFailed) {
    if (amapReady) { if (!amapActive) enableAMap(true); else syncAMap(); return; }
    if (!amapPending) startAMap();
  }
  enableAMap(false);
  const primary = localChina ? chinaStreets : map.getZoom() >= 11 && lat >= 24 && lat <= 46 && lng >= 122 && lng <= 154 ? japan : global;
  if (lastPrimary !== primary) { tileFallback = false; lastPrimary = primary; }
  const layer = tileFallback ? osm : primary;
  if (layer !== activeTiles) {
    if (activeTiles) map.removeLayer(activeTiles);
    activeTiles = layer;
    setMapStatus();
    layer.addTo(map);
    monitorTiles();
  }
}
const routeLayer = L.layerGroup().addTo(map);
const markerLayer = L.layerGroup().addTo(map);
const dialog = $('#dialog');
const toast = $('.toast');

function notify(message, undo) {
  clearTimeout(toastTimer);
  undoAction = undo;
  (dialog.open ? dialog : $('#app')).append(toast);
  toast.innerHTML = `${icon('info', 17)} <span>${safe(message)}</span>${undo ? '<button data-action="undo">撤销</button>' : ''}`;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; undoAction = null; }, undo ? 8000 : 3500);
}

function save() {
  try {
    if (currentTrip().custom) localStorage.setItem(customKey, JSON.stringify(customTrips));
    else localStorage.setItem(currentTrip().storageKey, JSON.stringify({ days, anchors: anchors() }));
    return true;
  }
  catch { notify('无法写入浏览器存储，本次修改只在当前页面有效。'); return false; }
}

function render() {
  const trip = currentTrip();
  $('#trip-select').hidden = !trip;
  $('[data-action="delete-trip"]').hidden = !trip;
  $('[data-action="world"]').hidden = !trip;
  $('.plan').hidden = !trip;
  $('.boards').classList.toggle('no-trip', !trip);
  if (!trip) {
    $('#trip-name').textContent = '我的旅行';
    $('#trip-location').textContent = '暂无计划';
    $('#trip-summary').textContent = '点击「新建旅行」，开始安排下一段旅程。';
    $('#map-title').textContent = '世界地图';
    $('#map-subtitle').textContent = '还没有旅行计划';
    $('#legend').hidden = $('#next-card').hidden = $('#amap-shortcut').hidden = true;
    renderMap();
    return;
  }
  for (const [id, value] of Object.entries({ 'trip-name': trip.name, 'trip-location': trip.location, 'trip-summary': trip.summary || '沿着地图去旅行，把喜欢的瞬间留在每一站。', 'cover-location': trip.location, 'cover-label': trip.coverLabel, 'cover-title': trip.coverTitle, 'cover-duration': trip.duration })) $(`#${id}`).textContent = value;
  $('#trip-select').innerHTML = Object.entries(trips).map(([id, t]) => `<option value="${safe(id)}">${safe(t.name)}</option>`).join('');
  $('#trip-select').value = tripId;
  renderPlanner();
  $('.trip-cover').classList.toggle('nanchang-cover', tripId === 'nanchang');
  const { points, title } = day();
  const visited = points.filter((p) => p.status === 'visited').length;
  const skipped = points.filter((p) => p.status === 'skipped').length;
  const next = nextStop(points);
  $('#day-tabs').innerHTML = days.map((d, i) => `<button class="day-tab ${i === dayIndex ? 'active' : ''}" data-action="day" data-index="${i}" aria-pressed="${i === dayIndex}"><strong>DAY ${String(i + 1).padStart(2, '0')}</strong><span>${safe(d.date)}</span></button>`).join('');
  const { start, end } = dayAnchors(day(), anchors());
  $('#anchor-panel').innerHTML = `<div class="anchor-heading"><strong>酒店与交通</strong><button class="secondary" data-action="add-anchor">${icon('plus', 14)} 添加点位</button></div>
    <div class="anchor-endpoints">${[['start', '起点', start], ['end', '终点', end]].map(([key, label, point]) => `<label>${label}<select data-endpoint="${key}" aria-label="当天${label}"><option value="">未设置</option>${anchors().map((p) => `<option value="${safe(p.id)}" ${point?.id === p.id ? 'selected' : ''}>${anchorTypes[p.kind][0]} · ${safe(p.name)}</option>`).join('')}</select></label>`).join('')}</div>
    ${anchors().length ? `<div class="anchor-list">${anchors().map((p) => `<button class="secondary" data-action="point-edit" data-id="${safe(p.id)}" title="编辑${safe(p.name)}">${icon(anchorTypes[p.kind][1], 14)} ${safe(p.name)}</button>`).join('')}</div>` : ''}`;
  $('#day-content').innerHTML = `<div class="day-title"><div><span class="eyebrow">DAILY ITINERARY</span><h2>${safe(title)}</h2></div><button class="edit-button ${editing ? 'editing' : ''}" data-action="edit" aria-pressed="${editing}">${icon(editing ? 'check' : 'pencil', 14)} ${editing ? '完成编辑' : '编辑'}</button></div>
    <div class="progress"><div><span>行程进度</span><strong>${visited} / ${points.length}${skipped ? ` · 已跳过 ${skipped}` : ''}</strong></div><div class="progress-track" aria-hidden="true"><span style="width:${points.length ? visited / points.length * 100 : 0}%"></span></div></div>
    <ol class="stops">${points.map((p, i) => `<li class="stop ${p.status} ${p.id === next?.id ? 'current' : ''}"><button class="stop-open" data-action="point" data-id="${safe(p.id)}"><span class="stop-index">${p.status === 'visited' ? icon('check', 14) : p.status === 'skipped' ? icon('minus', 13) : i + 1}</span><span class="stop-copy"><strong>${safe(p.name)}</strong><small>${icon('clock-3', 12)} ${safe(p.time || '时间待定')} <b>·</b> ${safe(p.category)}</small></span>${p.id === next?.id ? '<span class="stop-status">下一站</span>' : ''}${editing ? '' : icon('chevron-right', 15)}</button>
    ${editing ? `<div class="move-controls"><button data-action="move" data-id="${safe(p.id)}" data-offset="-1" ${i === 0 ? 'disabled' : ''} aria-label="上移 ${safe(p.name)}">${icon('chevron-up', 15)}</button><button data-action="move" data-id="${safe(p.id)}" data-offset="1" ${i === points.length - 1 ? 'disabled' : ''} aria-label="下移 ${safe(p.name)}">${icon('chevron-down', 15)}</button></div>` : ''}</li>`).join('') || '<li class="empty">今天还没有点位。</li>'}</ol>
    ${trip.custom ? `<button class="primary order-day" data-action="order-day" ${anchoredRoute(day(), anchors()).length < 2 ? 'disabled' : ''}>${icon('route', 16)} ${day().routed ? '重新安排当天顺序' : '安排当天路线'}</button>` : ''}
    <button class="add-stop" data-action="add">${icon('plus', 17)} 添加行程点位</button>`;
  $('.world-btn span').textContent = world ? '返回当天路线' : '世界地图';
  $('#map-title').textContent = world ? '世界地图' : exploring ? '候选景点地图' : `DAY ${String(dayIndex + 1).padStart(2, '0')} · ${title}`;
  $('#map-subtitle').textContent = world ? '点击地图标记切换旅行' : exploring ? '点击景点，选择安排在哪一天' : day().routed === false ? '安排当天路线后显示连线' : '示意路线 · 非实时导航';
  $('#amap-shortcut').hidden = world || tripId !== 'nanchang';
  $('#legend').hidden = world || exploring || day().routed === false;
  $('#next-card').hidden = world || exploring || (day().routed === false && points.length !== 1);
  $('#next-card').innerHTML = next ? `<div class="next-icon">${icon('navigation', 19)}</div><div class="next-copy"><small>下一站</small><strong>${safe(next.name)}</strong></div><button class="primary" data-action="visit" data-id="${safe(next.id)}">${icon('check', 16)} 标记到访</button>` : end ? `<div class="next-icon">${icon('flag', 19)}</div><div class="next-copy"><small>当天终点</small><strong>${safe(end.name)}</strong></div>` : `<div class="next-icon">${icon(points.length ? 'flag' : 'map-pin', 19)}</div><div class="next-copy"><small>今日行程</small><strong>${points.length ? '没有待出发的点位' : '还没有安排'}</strong></div>`;
  renderMap();
}

function renderPlanner() {
  const box = $('#planner-controls');
  box.hidden = !currentTrip().custom;
  if (box.hidden) return;
  const tags = [...new Set(candidates().flatMap((p) => labelsFor(p.category)))];
  box.innerHTML = `<div class="planner-modes"><button class="secondary" data-action="explore" aria-pressed="${exploring}">候选景点 · ${candidates().length}</button><button class="secondary" data-action="itinerary" aria-pressed="${!exploring}">每日行程</button></div>
    ${exploring ? `<div class="planner-filters"><label>标签筛选<select id="tag-filter"><option value="">全部标签</option>${tags.map((tag) => `<option value="${safe(tag)}" ${tag === tagFilter ? 'selected' : ''}>${safe(tag)}</option>`).join('')}</select></label><button class="secondary" data-action="new-candidate">${icon('plus', 15)} 创建可拖动点</button></div><div class="candidate-list">${shownCandidates().map((p) => `<button class="candidate-row" data-action="candidate" data-id="${safe(p.id)}"><strong>${safe(p.name)}</strong><small>${safe(labelsFor(p.category).join(' · '))}</small></button>`).join('') || '<span class="empty">没有符合条件的候选点。可清除筛选或创建点位。</span>'}</div>` : ''}`;
}

function renderMap() {
  routeLayer.clearLayers(); markerLayer.clearLayers();
  if (world || !currentTrip()) {
    for (const [id, trip] of Object.entries(trips)) {
      const marker = L.marker(trip.center, { icon: L.divIcon({ className: 'map-marker', html: `<span class="map-pin ${id === tripId ? 'next' : ''}">${icon('map-pin', 18)}</span><span class="pin-label">${safe(trip.name)}</span>`, iconSize: [36, 36], iconAnchor: [18, 18] }) }).addTo(markerLayer);
      marker.getElement()?.setAttribute('aria-label', `打开${trip.name}`);
      marker.on('click', () => selectTrip(id));
    }
    return;
  }
  const { start, end } = dayAnchors(day(), anchors());
  for (const p of anchors()) {
    const movable = relocating?.id === p.id;
    const [type, glyph] = anchorTypes[p.kind];
    const roles = [start?.id === p.id && '起点', end?.id === p.id && '终点'].filter(Boolean).join(' / ');
    const marker = L.marker(movable ? relocating.coords : [p.lat, p.lng], { draggable: movable, autoPan: movable, zIndexOffset: movable ? 1100 : 300, keyboard: !relocating || movable, icon: L.divIcon({ className: `map-marker anchor-marker ${p.kind}${movable ? ' marker-relocating' : ''}`, iconSize: [34, 34], iconAnchor: [17, 17], html: `<span class="map-pin">${icon(glyph, 18)}</span><span class="pin-label">${safe(p.name)}${roles ? ` <b>· ${roles}</b>` : ''}</span>` }) }).addTo(markerLayer);
    marker.getElement()?.setAttribute('aria-label', `${type}：${p.name}${roles ? `，当天${roles}` : ''}`);
    marker.on('click', () => { if (!relocating) picking ? pickLocation(marker.getLatLng()) : showForm(p); });
    if (movable) bindRelocation(marker, p.id);
  }
  if (exploring && !relocating) {
    for (const p of shownCandidates()) {
      const marker = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'map-marker candidate-marker', html: `<span class="map-pin">${icon('map-pin', 16)}</span><span class="pin-label">${safe(p.name)}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(markerLayer);
      marker.getElement()?.setAttribute('aria-label', `候选景点：${p.name}`);
      marker.on('click', () => picking ? pickLocation(L.latLng(p.lat, p.lng)) : showCandidate(p.id));
    }
    return;
  }
  const points = relocating && getCandidate(relocating.id) ? [getCandidate(relocating.id)] : day().points;
  renderRoute();
  const next = nextStop(points);
  points.forEach((p, i) => {
    const movable = relocating?.id === p.id;
    const state = p.status === 'planned' && p.id === next?.id ? 'next' : p.status;
    const marker = L.marker(movable ? relocating.coords : [p.lat, p.lng], { draggable: movable, autoPan: movable, zIndexOffset: movable ? 1000 : 0, keyboard: !relocating || movable, icon: L.divIcon({ className: `map-marker${movable ? ' marker-relocating' : ''}`, iconSize: [34, 34], iconAnchor: [17, 17], html: `<span class="map-pin ${state}">${p.status === 'visited' ? icon('check', 17) : p.status === 'skipped' ? '–' : i + 1}</span><span class="pin-label ${state}">${safe(p.name)}</span>` }) }).addTo(markerLayer);
    marker.getElement()?.setAttribute('aria-label', movable ? `拖动调整${p.name}的位置` : p.name);
    marker.on('click', () => {
      if (!relocating) picking ? pickLocation(L.latLng(p.lat, p.lng)) : showPoint(p.id);
    });
    if (movable) {
      bindRelocation(marker, p.id);
    }
  });
}

function bindRelocation(marker, id) {
  marker.on('drag dragend', () => {
    if (relocating?.id !== id) return;
    const { lat, lng } = marker.getLatLng().wrap();
    relocating.coords = L.latLng(Math.max(-85, Math.min(85, lat)), lng);
    renderRoute();
  });
}

function renderRoute() {
  routeLayer.clearLayers();
  if (exploring || day().routed === false) return;
  const preview = (p) => relocating?.id === p.id ? { ...p, lat: relocating.coords.lat, lng: relocating.coords.lng } : p;
  const points = anchoredRoute({ ...day(), points: day().points.map(preview) }, anchors().map(preview));
  for (const { from, to, state } of getLegs(points)) {
    const start = L.latLng(from.lat, from.lng);
    const end = L.latLng(to.lat, to.lng);
    if (start.equals(end)) continue;
    const projected = map.project(start); const target = map.project(end);
    const dx = target.x - projected.x, dy = target.y - projected.y;
    // An offset elbow makes the itinerary links visually distinct from actual roads.
    const bend = map.unproject(L.point(projected.x + dx * .72, projected.y + dy * .28));
    const segments = [start, bend, end];
    const color = { done: '#739888', next: '#aa6e50', planned: '#658f80' }[state];
    L.polyline(segments, { color: '#fffdf8', opacity: .9, weight: 7, interactive: false }).addTo(routeLayer);
    L.polyline(segments, { color, opacity: state === 'done' ? .74 : .98, weight: state === 'next' ? 4 : 3, dashArray: '6 6', interactive: false }).addTo(routeLayer);
    const b = map.project(bend);
    const [a1, a2] = b.distanceTo(target) > b.distanceTo(projected) ? [b, target] : [projected, b];
    const center = map.unproject(a1.add(a2).divideBy(2));
    const angle = Math.atan2(a2.y - a1.y, a2.x - a1.x) * 180 / Math.PI;
    if (a1.distanceTo(a2) > 21) L.marker(center, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'route-arrow', iconSize: [23, 23], iconAnchor: [11.5, 11.5], html: `<span style="--route-color:${color};transform:rotate(${angle}deg)">${icon('arrow-right', 14)}</span>` }) }).addTo(routeLayer);
  }
}

map.on('moveend', setTiles);
map.on('move zoom resize', syncAMap);
map.on('zoomend', renderMap);
new ResizeObserver(() => map.invalidateSize()).observe($('#map'));

function setMapExpanded(expanded) {
  const card = $('.map-card');
  const slot = $('.map-slot');
  const toggle = $('[data-action="map-expand"]');
  const label = expanded ? '退出全屏' : '全屏地图';
  if (expanded) slot.style.minHeight = `${slot.offsetHeight}px`;
  mapExpanded = expanded;
  card.classList.toggle('map-expanded', expanded);
  document.body.classList.toggle('map-viewport-open', expanded);
  for (const element of document.querySelectorAll('.topbar, .page-kicker, .page-heading, .plan, footer')) element.inert = expanded;
  if (!expanded) slot.style.minHeight = '';
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  toggle.innerHTML = icon(expanded ? 'minimize' : 'maximize');
  map.invalidateSize();
  toggle.focus({ preventScroll: true });
}

function fitRoute() {
  const points = exploring ? [...shownCandidates(), ...anchors()] : anchoredRoute(day(), anchors());
  if (!points.length) points.push(...anchors());
  if (!points.length) { map.setView(currentTrip().center, 15); return; }
  const narrow = map.getSize().x < 530;
  map.fitBounds(points.map((p) => [p.lat, p.lng]), { maxZoom: 16, paddingTopLeft: narrow ? [45, 88] : [110, 112], paddingBottomRight: narrow ? [100, 98] : [175, 122], animate: false });
}

function stopPicking() { picking = false; $('#map-hint').hidden = true; $('#map').classList.remove('picking'); }
function showTrip() { world = !currentTrip(); stopPicking(); render(); if (world) map.setView([30, 122], 3); else fitRoute(); setTiles(); }
function selectTrip(id) {
  if (!Object.hasOwn(trips, id)) return;
  if (id !== tripId) {
    tripId = id; days = tripData[id]; dayIndex = 0; editing = false; selectedId = null;
    exploring = !!currentTrip().custom; tagFilter = '';
    clearTimeout(toastTimer); toast.hidden = true; undoAction = null;
    const url = new URL(location.href);
    url.searchParams.set('trip', id);
    history.replaceState(null, '', url);
  }
  showTrip();
}
function toggleWorld() {
  if (world) { showTrip(); return; }
  stopPicking(); world = true; render(); map.setView([30, 122], 3); setTiles();
}

function showDialog(content) {
  if (dialog.contains(toast)) { $('#app').append(toast); toast.hidden = true; }
  dialog.innerHTML = content;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const closeButton = () => button('关闭窗口', 'close', 'x');

function showNewTrip() {
  showDialog(`<div class="dialog-top"><span class="eyebrow">TRIP PLANNER</span>${closeButton()}</div><h2 id="dialog-title">新建旅行</h2>
    <form id="new-trip-form" class="planner-form"><label>旅行名称<input name="title" maxlength="40" placeholder="例如：我的南昌周末" required></label>
    <label>目的地名称（可选）<input name="location" maxlength="40" placeholder="例如：中国 · 南昌"></label>
    <label>旅行天数<input name="count" type="number" min="1" max="30" value="3" required></label>
    <label>候选景点来源<select name="preset"><option value="nanchang">南昌 · 内置推荐</option><option value="kyoto">京都 · 内置推荐</option><option value="">其他目的地 · 从当前地图位置开始</option></select></label>
    <p class="muted">创建后每天都是空白行程，可以在地图上选点，再安排顺序。</p><button type="submit" class="primary">创建旅行</button></form>`);
}

function showDeleteTrip() {
  const trip = currentTrip();
  if (!trip) return;
  showDialog(`<div class="dialog-top"><span class="eyebrow">我的旅行</span>${closeButton()}</div><h2 id="dialog-title">删除旅行计划？</h2>
    <p class="delete-trip-warning">「${safe(trip.name)}」及其点位、笔记和照片将从当前浏览器删除。此操作无法撤销，其他旅行不受影响。</p>
    <div class="delete-trip-actions"><button class="secondary" data-action="close" autofocus>取消</button><button class="primary danger-primary" data-action="confirm-delete-trip" data-id="${safe(tripId)}">确认删除</button></div>`);
}

async function deleteTrip(id) {
  if (!id || id !== tripId) return;
  const trip = currentTrip();
  const sample = Object.hasOwn(sampleTrips, id) ? sampleTrips[id] : null;
  const pointIds = new Set([...days, ...(sample?.days || [])].flatMap((d) => d.points).concat(candidates(), anchors()).map((p) => p.id));
  try {
    if (trip.custom) {
      const remaining = { ...customTrips };
      delete remaining[id];
      localStorage.setItem(customKey, JSON.stringify(remaining));
      customTrips = remaining;
    } else {
      localStorage.setItem(removedSamplesKey, JSON.stringify([...removedSamples, id]));
      removedSamples.push(id);
    }
  } catch { notify('无法保存删除操作，请检查浏览器存储后重试。'); return; }
  if (!trip.custom) {
    try { localStorage.removeItem(trip.storageKey); } catch { /* the sample is already hidden */ }
  }
  delete trips[id];
  delete tripData[id];
  const next = Object.keys(trips)[0];
  dialog.close();
  if (next) selectTrip(next);
  else {
    tripId = undefined; days = []; selectedId = null; editing = exploring = false;
    const url = new URL(location.href);
    url.searchParams.delete('trip');
    history.replaceState(null, '', url);
    showTrip();
  }
  $('[data-action="new-trip"]').focus({ preventScroll: true });
  notify('已删除旅行计划');
  try {
    await removeTripPhotos(id, pointIds);
    photos = photos.filter((p) => {
      if (p.tripId !== id && (p.tripId || !pointIds.has(p.pointId))) return true;
      URL.revokeObjectURL(p.url);
      return false;
    });
  } catch { notify('旅行计划已删除，但未能清理浏览器中的照片。'); }
}

function showCandidate(id) {
  const p = getCandidate(id);
  if (!p) return;
  showDialog(`<div class="dialog-top"><span class="eyebrow">候选景点</span>${closeButton()}</div><h2 id="dialog-title">${safe(p.name)}</h2>
    <div class="candidate-tags">${labelsFor(p.category).map((tag) => `<span>${safe(tag)}</span>`).join('')}</div>
    <form id="assign-point-form" data-id="${safe(id)}" class="planner-form"><label>安排在哪一天<select name="day">${days.map((d, i) => `<option value="${i}" ${i === dayIndex ? 'selected' : ''}>${safe(d.title)}</option>`).join('')}</select></label>
    <div class="form-bottom"><button type="button" class="secondary" data-action="point-edit" data-id="${safe(id)}">${icon('pencil', 15)} 编辑点位</button><button class="primary" type="submit">加入当天</button></div></form>`);
}

function showPoint(id) {
  const p = getPoint(id);
  if (!p) return;
  selectedId = id;
  const amap = tripId === 'nanchang' && p.tip;
  const links = amap ? amapSearchUrl(p.name.replace('（红谷滩新馆）', ''), mobileMapDevice) : googleDirectionsUrl(p);
  showDialog(`<div class="dialog-top"><span class="eyebrow">${safe(p.category)} · DAY ${dayIndex + 1}</span>${closeButton()}</div><h2 id="dialog-title">${safe(p.name)}</h2>
    <div class="point-meta">${icon('clock-3', 14)} ${safe(p.time || '时间待定')} <span>·</span> ${{ planned: '待到访', visited: '已到访', skipped: '已跳过' }[p.status]}</div>
    ${p.tip ? `<p class="stop-tip">${safe(p.tip)}</p>` : ''}
    <div class="dialog-actions">${p.status === 'planned' ? `<button class="primary" data-action="visit" data-id="${safe(id)}">${icon('check', 16)} 标记到访</button><button class="secondary" data-action="skip" data-id="${safe(id)}">跳过</button>` : `<button class="secondary" data-action="reset" data-id="${safe(id)}">恢复待到访</button>`}<a class="secondary" href="${safe(links)}" ${mapLinkTarget}>${icon('navigation', 15)} ${amap ? '在高德查地点' : '用地图导航'}</a><button class="secondary" data-action="point-edit" data-id="${safe(id)}">${icon('pencil', 15)} 编辑点位</button></div>
    <form id="note-form" class="note-form"><label for="note">点位笔记</label><textarea id="note" rows="3" maxlength="4000" placeholder="写下这一站的回忆…">${safe(p.note)}</textarea><button class="secondary" type="submit">保存笔记</button></form>
    <div class="photo-heading"><h3>点位相册</h3><label class="secondary file-label">${icon('plus', 15)} 添加照片<input id="photo-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple></label></div>
    <div id="photo-grid">${photoGrid(photos.filter((x) => x.pointId === id), true)}</div>`);
}

function photoGrid(items, removable = false) {
  if (!items.length) return '<div class="empty-photo">还没有照片，把旅途中的瞬间留在这里。</div>';
  return `<div class="photo-grid">${items.map((p) => `<figure><a href="${p.url}" target="_blank" rel="noopener" title="查看大图"><img src="${p.url}" alt="${safe(p.name)}"></a>${removable ? `<button class="photo-remove" data-action="photo-remove" data-id="${safe(p.id)}" aria-label="移除 ${safe(p.name)}">${icon('x', 15)}</button>` : ''}</figure>`).join('')}</div>`;
}

function showAlbum() {
  selectedId = null;
  const sections = days.flatMap((d) => d.points).map((p) => {
    const items = photos.filter((x) => x.pointId === p.id);
    return items.length ? `<section class="album-section"><h3>${safe(p.name)}</h3>${photoGrid(items)}</section>` : '';
  }).join('');
  showDialog(`<div class="dialog-top"><span class="eyebrow">KYOTO TRAVEL JOURNAL</span>${closeButton()}</div><h2 id="dialog-title">旅行相册</h2><p class="muted">按地点收集你的旅行照片。</p>${sections || photoGrid([])}`);
}

function showForm(point, coords, draft) {
  selectedId = null;
  const p = { ...point, ...draft };
  const candidate = !!getCandidate(p.id);
  const anchor = Object.hasOwn(anchorTypes, p.kind);
  showDialog(`<div class="dialog-top"><span class="eyebrow">DAILY ITINERARY</span>${closeButton()}</div><h2 id="dialog-title">${point ? '编辑点位' : '添加行程点位'}</h2>
  <form id="point-form" data-id="${safe(p.id)}"><label>地点名<input name="name" required maxlength="60" value="${safe(p.name)}" placeholder="例如：鸭川河畔"></label>
  ${anchor ? `<label>地点类型<select name="kind">${Object.entries(anchorTypes).map(([kind, [label]]) => `<option value="${kind}" ${kind === p.kind ? 'selected' : ''}>${label}</option>`).join('')}</select></label><p class="muted">保存后，可在任意一天的「酒店与交通」中选择它作为起点或终点。</p>` : `<div class="form-row"><label>时间<input name="time" type="time" value="${safe(p.time)}"></label><label>标签<input name="category" maxlength="60" value="${safe(p.category)}" placeholder="例如：古迹｜摄影"></label></div>`}
  ${candidate || anchor ? '' : `<label>安排在<select name="day">${days.map((d, i) => `<option value="${i}" ${i === Number(draft?.day ?? dayIndex) ? 'selected' : ''}>DAY ${i + 1} · ${safe(d.title)}</option>`).join('')}</select></label>`}
  ${point ? `<button type="button" class="secondary relocate-button" data-action="relocate-point">${icon('map-pin', 16)} 在地图上拖动点位</button>` : ''}
  <div class="form-row coordinates"><label>纬度<input name="lat" type="number" step="any" min="-85" max="85" required value="${safe(p.lat ?? coords?.lat.toFixed(6) ?? '')}"></label><label>经度<input name="lng" type="number" step="any" min="-180" max="180" required value="${safe(p.lng ?? coords?.lng.toFixed(6) ?? '')}"></label></div>
  <div class="form-bottom">${point ? `<button type="button" class="danger" data-action="${anchor ? 'delete-anchor' : 'delete'}" data-id="${safe(p.id)}">${anchor ? '删除地点' : candidate ? '删除候选点' : currentTrip().custom ? '移回候选景点' : '移出行程'}</button>` : '<span></span>'}<button class="primary" type="submit">保存点位</button></div></form>`);
}

function startRelocation(candidate, isNew = false) {
  const form = candidate ? null : $('#point-form');
  const point = candidate || getPoint(form?.dataset.id);
  if (!point) return;
  const draft = form ? Object.fromEntries(new FormData(form)) : {};
  const coords = form?.elements.lat.validity.valid && form.elements.lng.validity.valid
    ? L.latLng(Number(draft.lat), Number(draft.lng)) : L.latLng(point.lat, point.lng);
  relocating = { id: point.id, draft, coords, isNew, expanded: mapExpanded, world, center: map.getCenter(), zoom: map.getZoom() };
  if (dialog.open) dialog.close();
  stopPicking();
  world = false;
  $('.map-card').classList.add('relocating');
  if (!mapExpanded) setMapExpanded(true);
  render();
  map.setView(coords, Math.max(16, relocating.world ? 16 : relocating.zoom), { animate: false });
  const hint = $('#map-hint');
  hint.innerHTML = `${icon('map-pin', 16)} <span>拖动高亮标记调整位置</span><div class="relocate-actions"><button data-action="cancel-relocation">取消</button><button class="primary" data-action="confirm-relocation">使用此位置</button></div>`;
  hint.hidden = false;
  $('[data-action="confirm-relocation"]').focus({ preventScroll: true });
}

function finishRelocation(usePosition) {
  if (!relocating) return;
  const { id, draft, coords, isNew, expanded, world: wasWorld, center, zoom } = relocating;
  relocating = null;
  if (isNew && !usePosition) candidates().splice(candidates().findIndex((p) => p.id === id), 1);
  if (isNew && usePosition) {
    const p = getCandidate(id);
    p.lat = +coords.lat.toFixed(6);
    p.lng = +coords.lng.toFixed(6);
    tagFilter = '';
    save();
  }
  world = wasWorld;
  $('#map-hint').hidden = true;
  $('.map-card').classList.remove('relocating');
  if (!expanded) setMapExpanded(false);
  render();
  map.setView(center, zoom, { animate: false });
  const point = getPoint(id);
  if (point) showForm(point, null, usePosition ? { ...draft, lat: coords.lat.toFixed(6), lng: coords.lng.toFixed(6) } : draft);
}

function startPicking(mode = true) {
  if (world) showTrip();
  picking = mode;
  $('#map').classList.add('picking');
  const hint = $('#map-hint');
  hint.hidden = false;
  hint.innerHTML = `${icon('map-pin', 16)} <span>${mode === 'anchor' ? '点击地图选择酒店、火车站或机场位置' : '点击地图选择点位'}</span><button data-action="manual">手填坐标</button><button data-action="cancel-pick" aria-label="取消选点">${icon('x', 16)}</button>`;
  if (!mapExpanded && matchMedia('(max-width: 740px)').matches) $('.map-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function pickLocation(coords) { const draft = picking === 'anchor' ? { kind: 'hotel' } : undefined; stopPicking(); showForm(null, coords?.wrap(), draft); }
map.on('click', (e) => {
  if (picking) pickLocation(e.latlng);
  else if (!mapExpanded) setMapExpanded(true);
});

function changeStatus(id, status) {
  const p = getPoint(id);
  if (!p) return;
  const was = p.status;
  p.status = status;
  const persisted = save(); render();
  if (dialog.open && selectedId === id) {
    const draft = $('#note')?.value;
    showPoint(id);
    if (draft !== undefined) $('#note').value = draft;
  }
  if (persisted) notify({ visited: '已标记到访，路线进度已更新', skipped: '已跳过，路线已更新', planned: '已恢复为待到访' }[status], () => {
    p.status = was;
    const saved = save(); render();
    if (dialog.open && selectedId === id) showPoint(id);
    if (saved) notify('已撤销');
  });
}

const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;

document.addEventListener('click', async (e) => {
  const control = e.target.closest('[data-action]');
  if (!control) return;
  e.preventDefault();
  const { action, id, index, offset } = control.dataset;
  switch (action) {
    case 'home': showTrip(); break;
    case 'world': toggleWorld(); break;
    case 'fit': if (relocating) map.panTo(relocating.coords); else showTrip(); break;
    case 'map-expand': if (relocating) finishRelocation(false); else setMapExpanded(!mapExpanded); break;
    case 'retry-map': {
      if (activeTiles) map.removeLayer(activeTiles);
      activeTiles = null;
      tileFallback = false;
      if (amapFailed) amapFailed = false;
      setTiles();
      break;
    }
    case 'zoom-in': map.zoomIn(); break;
    case 'zoom-out': map.zoomOut(); break;
    case 'day': dayIndex = Number(index); exploring = false; showTrip(); break;
    case 'new-trip': showNewTrip(); break;
    case 'delete-trip': showDeleteTrip(); break;
    case 'confirm-delete-trip': await deleteTrip(id); break;
    case 'explore': exploring = true; showTrip(); break;
    case 'itinerary': exploring = false; showTrip(); break;
    case 'candidate': showCandidate(id); break;
    case 'new-candidate': {
      if (world) showTrip();
      const { lat, lng } = map.getCenter().wrap();
      const point = { id: uid(), name: '自定义点位', time: '', category: '自定义', lat: Math.max(-85, Math.min(85, lat)), lng, note: '', status: 'planned' };
      candidates().push(point);
      startRelocation(point, true);
      break;
    }
    case 'order-day': {
      if (anchoredRoute(day(), anchors()).length < 2) break;
      day().points = suggestOrder(day().points, dayAnchors(day(), anchors()).start);
      day().routed = true;
      exploring = false;
      const saved = save(); showTrip();
      if (saved) notify('已按地理距离安排当天顺序，可继续手动调整');
      break;
    }
    case 'edit': editing = !editing; render(); $('.edit-button').focus(); break;
    case 'point': showPoint(id); break;
    case 'album': showAlbum(); break;
    case 'close': dialog.close(); break;
    case 'visit': changeStatus(id, 'visited'); break;
    case 'skip': changeStatus(id, 'skipped'); break;
    case 'reset': changeStatus(id, 'planned'); break;
    case 'add': startPicking(); break;
    case 'add-anchor': startPicking('anchor'); break;
    case 'manual': pickLocation(); break;
    case 'cancel-pick': stopPicking(); break;
    case 'undo': undoAction?.(); break;
    case 'point-edit': { const p = getPoint(id); if (p) showForm(p); break; }
    case 'relocate-point': startRelocation(); break;
    case 'confirm-relocation': finishRelocation(true); break;
    case 'cancel-relocation': finishRelocation(false); break;
    case 'delete-anchor': {
      const p = getAnchor(id);
      if (!p) break;
      const changed = days.map((d) => [d, d.startId, d.endId]);
      const position = anchors().indexOf(p);
      anchors().splice(position, 1);
      for (const d of days) {
        if (d.startId === id) delete d.startId;
        if (d.endId === id) delete d.endId;
      }
      const saved = save(); dialog.close(); render();
      if (saved) notify('已删除地点，并解除相关起终点', () => {
        anchors().splice(position, 0, p);
        for (const [d, start, end] of changed) {
          if (start === id && !d.startId) d.startId = id;
          if (end === id && !d.endId) d.endId = id;
        }
        const restored = save(); render(); if (restored) notify('已撤销');
      });
      break;
    }
    case 'move': {
      const i = day().points.findIndex((p) => p.id === id);
      day().points = movePoint(day().points, i, Number(offset)); save(); render(); break;
    }
    case 'delete': {
      const candidate = getCandidate(id);
      if (candidate) {
        candidates().splice(candidates().indexOf(candidate), 1);
        const saved = save(); dialog.close(); render();
        if (saved) notify('已删除候选点');
        break;
      }
      const source = day();
      const i = source.points.findIndex((p) => p.id === id);
      if (i === -1) break;
      const [p] = source.points.splice(i, 1);
      if (currentTrip().custom) candidates().push(p);
      const persisted = save(); dialog.close(); render();
      if (persisted) notify('已移出行程', () => {
        if (currentTrip().custom) { const j = candidates().indexOf(p); if (j < 0) return; candidates().splice(j, 1); }
        source.points.splice(i, 0, p); if (save()) notify('已撤销'); render();
      });
      break;
    }
    case 'photo-remove': {
      const picture = photos.find((x) => x.id === id);
      try {
        await removePhoto(id);
        photos = photos.filter((x) => x.id !== id);
        if (picture) URL.revokeObjectURL(picture.url);
        refreshPhotos(); notify('已移除照片');
      } catch { notify('无法移除照片，请重试。'); }
      break;
    }
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target;
  e.preventDefault();
  if (form.id === 'new-trip-form') {
    const fields = new FormData(form);
    const name = fields.get('title').trim();
    if (!name) { form.elements.title.focus(); return; }
    const id = uid();
    const { lat, lng } = map.getCenter().wrap();
    const plan = createPlan({ id, name, location: fields.get('location').trim(), count: Number(fields.get('count')), preset: fields.get('preset'), center: [lat, lng] });
    customTrips[id] = trips[id] = plan;
    tripData[id] = plan.days;
    dialog.close(); selectTrip(id);
    if (save()) notify('旅行已创建');
  } else if (form.id === 'assign-point-form') {
    const p = getCandidate(form.dataset.id);
    const target = days[Number(new FormData(form).get('day'))];
    if (!p || !target) return;
    candidates().splice(candidates().indexOf(p), 1);
    target.points.push(p);
    target.routed = false;
    if (tagFilter && !shownCandidates().length) tagFilter = '';
    const saved = save(); dialog.close(); render();
    if (saved) notify(`已加入${target.date}，可继续挑选景点`);
  } else if (form.id === 'note-form') {
    const p = getPoint(selectedId); if (!p) return;
    p.note = $('#note').value;
    if (save()) notify('笔记已保存');
  } else if (form.id === 'point-form') {
    const fields = new FormData(form);
    const original = getPoint(form.dataset.id);
    const name = fields.get('name').trim();
    if (!name) { form.elements.name.focus(); return; }
    const kind = fields.get('kind');
    if (Object.hasOwn(anchorTypes, kind)) {
      const point = { id: original?.id || uid(), name, kind, lat: Number(fields.get('lat')), lng: Number(fields.get('lng')) };
      currentTrip().anchors ??= [];
      const index = anchors().indexOf(original);
      if (index < 0) anchors().push(point); else anchors()[index] = point;
      const saved = save(); dialog.close(); render();
      if (saved) notify(index < 0 ? '地点已添加，可设置为当天起点或终点' : '地点已更新');
      return;
    }
    const target = Number(fields.get('day'));
    const p = { id: uid(), note: '', status: 'planned', ...original, name, time: fields.get('time'), category: fields.get('category').trim() || '自定义点位', lat: Number(fields.get('lat')), lng: Number(fields.get('lng')) };
    if (getCandidate(form.dataset.id)) {
      candidates()[candidates().indexOf(original)] = p;
      tagFilter = '';
      const saved = save(); dialog.close(); render();
      if (saved) notify('候选点位已保存');
      return;
    }
    if (original && target === dayIndex) day().points[day().points.indexOf(original)] = p;
    else {
      if (original) day().points = day().points.filter((x) => x !== original);
      days[target].points.push(p);
      if (currentTrip().custom) days[target].routed = false;
    }
    dayIndex = target;
    const persisted = save(); dialog.close(); showTrip();
    if (persisted) notify('点位已保存');
  }
});

function refreshPhotos() {
  if (dialog.open && selectedId && $('#photo-grid')) $('#photo-grid').innerHTML = photoGrid(photos.filter((x) => x.pointId === selectedId), true);
  else if (dialog.open && $('#dialog-title')?.textContent === '旅行相册') showAlbum();
}

document.addEventListener('change', async (e) => {
  if (e.target.dataset.endpoint) {
    const key = `${e.target.dataset.endpoint}Id`;
    const p = getAnchor(e.target.value);
    if (p) day()[key] = p.id; else delete day()[key];
    const saved = save(); render();
    if (!world && !exploring) fitRoute();
    document.querySelector(`[data-endpoint="${e.target.dataset.endpoint}"]`).focus({ preventScroll: true });
    if (saved) notify('当天起终点已更新');
    return;
  }
  if (e.target.id === 'trip-select') { selectTrip(e.target.value); return; }
  if (e.target.id === 'tag-filter') { tagFilter = e.target.value; render(); fitRoute(); $('#tag-filter').focus(); return; }
  if (e.target.id !== 'photo-input' || !selectedId) return;
  const input = e.target, pointId = selectedId, owner = tripId, files = [...input.files];
  if (!files.length) return;
  input.disabled = true;
  let added = 0;
  for (const file of files) {
    if (!/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type) || file.size > 15 * 1024 * 1024) continue;
    if (!Object.hasOwn(trips, owner)) break;
    const photo = { id: uid(), tripId: owner, pointId, name: file.name, blob: file };
    try { await writePhoto(photo); photos.push({ ...photo, url: URL.createObjectURL(file) }); added++; }
    catch { /* Report the number actually saved. */ }
  }
  input.value = ''; input.disabled = false; refreshPhotos();
  notify(added === files.length ? `已保存 ${added} 张照片` : `已保存 ${added}/${files.length} 张。请检查格式、存储空间和单张 15 MB 限制。`);
});

dialog.addEventListener('click', (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
dialog.addEventListener('close', () => { if (dialog.contains(toast)) $('#app').append(toast); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || dialog.open) return;
  if (relocating) finishRelocation(false);
  else if (picking) stopPicking();
  else if (mapExpanded) setMapExpanded(false);
});
readPhotos().then((items) => { const loaded = items.filter((p) => !photos.some((x) => x.id === p.id)).map((p) => ({ ...p, url: URL.createObjectURL(p.blob) })); photos = [...loaded, ...photos]; refreshPhotos(); }).catch(() => {});

showTrip();
