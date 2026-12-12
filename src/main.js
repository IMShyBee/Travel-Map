import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getLegs, movePoint, nextStop, trips as sampleTrips } from './trip.js';
import { anchoredRoute, createPlan, createVisit, dayAnchors, labelsFor, placeIdOf, syncVisitPlace } from './planner.js';
import { clock, defaultStay, legEstimate, scheduleDay, timePreference, travelTotals, visitHours } from './schedule.js';
import { resolveCity, searchCities } from './destinations.js';
import { createMediaSync } from './media-sync.js';
import { normalizeImage } from './media-image.js';
import { amapSearchUrl, googleDirectionsUrl, isMobileMapDevice } from './map-links.js';
import { isCoverImage, prepareCover } from './cover.js';
import { transportOptions } from './transport.js';
import { fetchRoadRoute, supportsRoadRoute, roadKey, roadNames, selectedRoadRoute, setRoadRoute, transitMinutes } from './road-routes.js';
import { transitRequest, queryPlans, transitResults } from './transit.js';
import { buildOverview, dayColor, photosAtPlace } from './overview.js';
import { sortedTrips, tripDayDate, validTripDate } from './trip-dates.js';
import { loadTripState, saveTripState } from './state.js';
import { getSession, signOut, supabase } from './auth.js';
import { readPhotos, removePhoto, removePhotos, writePhoto, writePhotos } from './photos.js';
import { getSyncView, queueTripStateSync, subscribeSync } from './sync.js';
import { createTripBackup, parseTripBackup } from './backup.js';
import { backupTripState, readRecoveryState } from './sync-state.js';
import { setupSheet } from './travel-sheet.js';
import { setupViewer } from './photo-viewer.js';
import './journal.css';

const icon = (name, size = 18) => `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><use href="#lucide-${name}"></use></svg>`;
const iconFiles = import.meta.glob('/node_modules/lucide/icons/{arrow-right,bed-double,calendar-days,camera,check,chevron-down,chevron-right,chevron-up,clock-3,compass,flag,globe,hard-drive,images,info,locate-fixed,log-out,map,map-pin,map-pinned,maximize,minimize,minus,navigation,pencil,plane,plus,route,train-front,x}.svg', { eager: true, query: '?raw', import: 'default' });
const symbols = Object.entries(iconFiles).map(([path, raw]) => {
  const name = path.split('/').at(-1).replace('.svg', '');
  return `<symbol id="lucide-${name}" viewBox="0 0 24 24">${raw.slice(raw.indexOf('>', raw.indexOf('<svg')) + 1, raw.indexOf('</svg>'))}</symbol>`;
}).join('');
const safe = (value = '') => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const storedState = loadTripState(localStorage, sampleTrips);
let customTrips = storedState.customTrips;
let removedSamples = storedState.removedSamples;
let sampleStates = storedState.sampleStates;
const trips = { ...Object.fromEntries(Object.entries(sampleTrips).filter(([id]) => !removedSamples.includes(id))), ...customTrips };
const anchorTypes = { hotel: ['酒店', 'bed-double'], station: ['火车站', 'train-front'], airport: ['机场', 'plane'] };
const tripData = Object.fromEntries(Object.entries(trips).map(([id, trip]) => {
  if (trip.custom) return [id, trip.days];
  const saved = sampleStates[id];
  const { name, coverTitle, coverLabel, coverImage, coverMediaId, startDate } = saved?.presentation || {};
  trips[id] = { ...trip, ...(typeof name === 'string' && name ? { name } : {}), ...(typeof coverTitle === 'string' && coverTitle ? { coverTitle } : {}), ...(typeof coverLabel === 'string' ? { coverLabel } : {}), ...(isCoverImage(coverImage) ? { coverImage } : {}), anchors: Array.isArray(saved?.anchors) ? saved.anchors : [] };
  const savedDays = saved?.days;
  trips[id].startDate = validTripDate(startDate);
  trips[id].coverMediaId = typeof coverMediaId === 'string' ? coverMediaId : undefined;
  return [id, Array.isArray(savedDays) && savedDays.length ? savedDays : structuredClone(trip.days)];
}));
const requestedTrip = new URLSearchParams(location.search).get('trip');
let tripId = Object.hasOwn(trips, requestedTrip) ? requestedTrip : sortedTrips(trips)[0]?.[0];
let days = tripData[tripId] || [];
const currentTrip = () => trips[tripId];
let dayIndex = 0;
let editing = false;
let exploring = !!currentTrip()?.custom;
let overview = false;
let overviewPlace = null;
let tagFilter = '';
let picking = false;
let world = false;
let mapExpanded = false;
let relocating = null;
let selectedId = null;
let photos = [];
const brokenPhotoIds = new Set();
let mediaDetail = '';
const coverURLs = new Map();
let toastTimer;
let undoAction;
let lastSyncNotice = '';
let pendingBackup = null;
let pendingTripZip = null;
const day = () => days[dayIndex];
const dateRange = (trip, count) => {
  const start = validTripDate(trip.startDate);
  const end = tripDayDate(start, count - 1);
  return start && start !== end ? `${start} 至 ${end}` : start;
};
function pointTime(p) {
  const visit = day()?.schedule?.find((v) => v.id === p.id);
  return visit ? `预计 ${clock(visit.start)}–${clock(visit.end)}` : p.time && !Array.isArray(p.hours) ? p.time : timePreference(p);
}
const candidates = () => currentTrip()?.candidates || [];
const getCandidate = (id) => candidates().find((p) => p.id === id);
const anchors = () => currentTrip()?.anchors || [];
const getAnchor = (id) => anchors().find((p) => p.id === id);
const getPoint = (id) => day()?.points.find((p) => p.id === id) || getCandidate(id) || getAnchor(id);
const visitCategory = (p) => anchorTypes[p.kind]?.[0] || p.category || '地点';
const shownCandidates = () => candidates().filter((p) => !tagFilter || labelsFor(p.category).includes(tagFilter));
const $ = (s) => document.querySelector(s);
const mobileMapDevice = isMobileMapDevice(navigator);
const mapLinkTarget = mobileMapDevice ? '' : 'target="_blank" rel="noopener noreferrer"';
const button = (label, action, glyph, cls = 'icon-btn') => `<button type="button" class="${cls}" data-action="${action}" aria-label="${label}" title="${label}">${icon(glyph)}</button>`;
const photoInput = (id, attrs = '') => `<label class="secondary file-label">${icon('plus', 15)} 添加照片<input id="${id}" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple ${attrs}></label>`;

$('#app').innerHTML = `<div class="svg-library" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg"><defs>${symbols}</defs></svg></div>
  <header class="topbar"><div class="top-inner">
    <a href="#" class="brand" data-action="home" aria-label="旅游星图 | Trip StarMap"><span class="brand-mark">${icon('map-pinned', 23)}</span><span>旅游星图<small>Trip StarMap</small></span></a>
    <nav class="top-nav" aria-label="主要导航"><button class="nav-current" data-action="home">${icon('map', 17)} 行程地图</button><button data-action="album">${icon('images', 17)} 旅行相册</button><button class="nav-backup" data-action="backup" aria-label="数据备份" title="数据备份">${icon('hard-drive', 17)} <span>备份</span></button><button class="nav-signout" data-action="sign-out" aria-label="退出登录" title="退出登录">${icon('log-out', 17)} <span>退出</span></button></nav>
    <span class="local-badge storage-notice">${icon('hard-drive', 14)} <span id="sync-status-text" role="status">正在检查云端…</span><button class="secondary" id="media-status" data-action="retry-media">同步照片</button></span>
  </div></header>
  <main class="workspace">
    <section class="page-heading trip-cover"><div>
      <h1 id="trip-name"></h1>
      <div class="trip-meta">${icon('map-pin', 16)} <span id="trip-location"></span><span id="trip-dates">${icon('calendar-days', 16)} <span id="cover-duration"></span></span></div>
      <p id="trip-summary"></p></div>
      <div class="trip-tools">
        <button class="secondary world-btn" data-action="world">${icon('globe', 17)} <span>世界地图</span></button>
        <button class="secondary" data-action="manage-trip" title="管理计划" aria-haspopup="dialog">${icon('pencil', 16)} <span>管理计划</span></button>
        <button class="primary" data-action="new-trip" title="新建旅行">${icon('plus', 18)} <span>新建旅行</span></button>
      </div>
    </section>
    <div class="boards">
      <button type="button" class="sheet-handle" aria-controls="travel-plan"><span></span></button>
      <aside id="travel-plan" class="plan" aria-label="旅行行程">
        <div id="planner-tabs" class="planner-modes" aria-label="旅行视图"></div>
        <div id="planner-controls" hidden></div>
        <div id="trip-collage" hidden></div>
        <div class="day-tabs" id="day-tabs" aria-label="选择行程日期"></div>
        <div class="day-content" id="day-content"></div>
      </aside>
      <div class="map-slot"><section class="map-card" aria-label="交互式旅行地图">
        <div id="map"></div>
        <div class="map-tag"><span class="map-tag-icon">${icon('route', 17)}</span><span><strong id="map-title"></strong><small id="map-subtitle"></small></span></div>
        <div class="world-trip-picker" hidden><select id="trip-select" aria-label="在世界地图切换旅行"></select></div>
        <div class="map-buttons"><div>${button('全屏地图', 'map-expand', 'maximize')}</div><div>${button('放大', 'zoom-in', 'plus')}${button('缩小', 'zoom-out', 'minus')}</div><div>${button('回到当天路线', 'fit', 'locate-fixed')}</div></div>
        <div id="map-hint" hidden></div>
        <aside id="overview-photos" aria-label="地点照片" hidden></aside>
        <div class="map-status" role="status" hidden><span id="map-status-text"></span><button class="secondary" data-action="retry-map">重试</button></div>
        <div class="map-legend" id="legend"><span><i class="leg-done"></i> 已到访</span><span><i class="leg-next"></i> 下一段</span><span><i class="leg-planned"></i> 待出发</span></div>
        <div class="next-card" id="next-card"></div>
      </section></div>
    </div>
  </main>
  <dialog id="dialog" aria-labelledby="dialog-title"></dialog>
  <dialog id="viewer" aria-label="查看照片">
    <button aria-label="关闭大图" autofocus>${icon('x',22)}</button>
    <button aria-label="上一张">${icon('chevron-right',24)}</button>
    <img alt=""><button aria-label="下一张">${icon('chevron-right',24)}</button>
    <output aria-live="polite"></output>
  </dialog>
  <div class="toast" role="status" hidden></div>`;

const map = L.map('map', { zoomControl: false, zoomSnap: 0.5, worldCopyJump: true, attributionControl: false }).setView(currentTrip()?.center || [30, 122], currentTrip() ? 14 : 3);
const attribution = L.control.attribution({ prefix: false }).addTo(map);
const roadAttribution = '算路：FOSSGIS · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://www.openstreetmap.org/fixthemap">纠正地图</a>';
let roadCreditVisible = false;
function showRoadCredit(visible) {
  if (visible === roadCreditVisible) return;
  roadCreditVisible = visible;
  if (visible) attribution.addAttribution(roadAttribution); else attribution.removeAttribution(roadAttribution);
}
const japan = L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', { maxNativeZoom: 18, maxZoom: 19, className: 'japan-tiles', bounds: [[24, 122], [46, 154]], attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">日本国土地理院</a>' });
const global = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}?blankTile=false', { maxNativeZoom: 17, maxZoom: 19, className: 'world-tiles', attribution: '<a href="https://www.esri.com/en-us/legal/terms/data-attributions">Esri、HERE、Garmin 等</a>' });
const chinaStreets = L.tileLayer('https://tile.openstreetmap.de/{z}/{x}/{y}.png', { maxNativeZoom: 18, maxZoom: 19, className: 'world-tiles', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · <a href="https://www.openstreetmap.de/">OpenStreetMap DE</a>' });
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
let activeTiles;
let tileFallback = false, lastPrimary, tileTimer;

function setMapStatus(message = '') {
  $('#map-status-text').textContent = message;
  $('.map-status').hidden = !message;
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
  const primary = localChina || (!world && currentTrip()?.custom) ? chinaStreets : map.getZoom() >= 11 && lat >= 24 && lat <= 46 && lng >= 122 && lng <= 154 ? japan : global;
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
const viewPhotos = setupViewer($('#viewer'));
const halfSheet = setupSheet($('.boards'), () => map.invalidateSize());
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
    if (!currentTrip().custom) {
      const { name, coverTitle, coverLabel, coverImage, coverMediaId, startDate } = currentTrip();
      sampleStates[tripId] = { days, anchors: anchors(), presentation: { name, coverTitle, coverLabel, coverImage, coverMediaId, startDate } };
    }
    const snapshot = saveTripState(localStorage, { customTrips, removedSamples, sampleStates });
    queueTripStateSync(snapshot);
    return true;
  }
  catch { notify('无法写入浏览器存储，本次修改只在当前页面有效。'); return false; }
}

function renderSyncStatus(view = getSyncView()) {
  const text = $('#sync-status-text');
  if (!text) return;
  const labels = {
    checking: '正在检查云端…',
    synced: '云端已同步',
    saving: '正在同步…',
    pending: '本地修改待同步',
    offline: '离线，修改已保存在本地',
    conflict: '同步冲突，请刷新',
    error: '云端同步不可用',
  };
  text.textContent = labels[view.status] || '云端状态未知';
  text.closest('.local-badge').dataset.sync = view.status;
}

function renderCover(trip) {
  const image = coverURLs.get(trip?.coverMediaId) || (isCoverImage(trip?.coverImage) ? trip.coverImage : '');
  $('.trip-cover').style.setProperty('--cover-image', image ? `url("${image}")` : '');
}

function render() {
  const trip = currentTrip();
  renderCover(trip);
  $('#trip-dates').hidden = !trip;
  $('.world-trip-picker').hidden = !world || !trip;
  $('#trip-summary').hidden = !!trip;
  $('[data-action="manage-trip"]').hidden = !trip;
  $('[data-action="world"]').hidden = !trip;
  $('.plan').hidden = !trip;
  $('.boards').classList.toggle('no-trip', !trip);
  if (!trip) {
    $('#overview-photos').hidden = true;
    $('#trip-name').title = $('#trip-name').textContent = '我的旅行';
    $('#trip-location').textContent = '暂无计划';
    $('#trip-summary').textContent = '点击「新建旅行」，开始安排下一段旅程。';
    $('#map-title').textContent = '世界地图';
    $('#map-subtitle').textContent = '还没有旅行计划';
    $('#legend').hidden = $('#next-card').hidden = true;
    renderMap();
    return;
  }
  $('#trip-name').title = $('#trip-name').textContent = overview && !world && trip.coverTitle ? trip.coverTitle : trip.name;
  $('#trip-location').textContent = trip.location;
  const range = dateRange(trip, days.length);
  $('#cover-duration').textContent = range ? `${range} · ${days.length} 天` : trip.duration || `${days.length} 天`;
  if (world) $('#trip-select').innerHTML = '<option value="" selected disabled>选择旅行计划</option>' + sortedTrips(trips).map(([id, t]) => `<option value="${safe(id)}">${safe(t.name)}</option>`).join('');
  renderPlanner();
  $('#day-tabs').hidden = overview;
  $('#day-content').hidden = overview;
  renderOverviewPhotos();
  const { points, title } = day();
  const visited = points.filter((p) => p.status === 'visited').length;
  const skipped = points.filter((p) => p.status === 'skipped').length;
  const next = nextStop(points);
  $('#day-tabs').innerHTML = days.map((d, i) => `<button class="day-tab ${i === dayIndex ? 'active' : ''}" data-action="day" data-index="${i}" aria-pressed="${i === dayIndex}"><strong>DAY ${String(i + 1).padStart(2, '0')}</strong><span>${safe(tripDayDate(trip.startDate, i).slice(5) || d.date)}</span></button>`).join('');
  const { start, end } = dayAnchors(day(), anchors());
  const legs = getLegs(anchoredRoute(day(), anchors()));
  const legByArrival = new Map(legs.map((leg, index) => [leg.to.id, { leg, index }]));
  const total = travelTotals(day(), legs);
  $('#day-content').innerHTML = `<div class="day-title"><div><span class="eyebrow">DAILY ITINERARY</span><h2>${safe(title)}</h2></div><button class="edit-button ${editing ? 'editing' : ''}" data-action="edit" aria-pressed="${editing}">${icon(editing ? 'check' : 'pencil', 14)} ${editing ? '完成编辑' : '编辑'}</button></div>
    ${legs.length ? `<div class="travel-totals">${icon('route', 17)} <strong>约 ${total.km.toFixed(1)} 公里 · ${total.minutes} 分钟</strong><small>${total.estimated ? `${total.estimated} 段距离按直线估算` : '全程按路网估算'}</small></div>` : ''}
    <div class="progress"><div><span>行程进度</span><strong>${visited} / ${points.length}${skipped ? ` · 已跳过 ${skipped}` : ''}</strong></div><div class="progress-track" aria-hidden="true"><span style="width:${points.length ? visited / points.length * 100 : 0}%"></span></div></div>
    <ol class="stops">${endpointRow('start', '起点', start)}${points.map((p, i) => `${transportRow(legByArrival.get(p.id))}<li class="stop ${p.status} ${p.id === next?.id ? 'current' : ''}"><button class="stop-open" data-action="point" data-id="${safe(p.id)}"><span class="stop-index">${p.status === 'visited' ? icon('check', 14) : p.status === 'skipped' ? icon('minus', 13) : anchorTypes[p.kind] ? icon(anchorTypes[p.kind][1], 14) : i + 1}</span><span class="stop-copy"><strong>${safe(p.name)}</strong><small>${icon('clock-3', 12)} ${safe(pointTime(p))} <b>·</b> ${safe(visitCategory(p))}</small></span>${p.id === next?.id ? '<span class="stop-status">下一站</span>' : ''}${editing ? '' : icon('chevron-right', 15)}</button>
    ${editing ? `<div class="move-controls"><button data-action="move" data-id="${safe(p.id)}" data-offset="-1" ${i === 0 ? 'disabled' : ''} aria-label="上移 ${safe(p.name)}">${icon('chevron-up', 15)}</button><button data-action="move" data-id="${safe(p.id)}" data-offset="1" ${i === points.length - 1 ? 'disabled' : ''} aria-label="下移 ${safe(p.name)}">${icon('chevron-down', 15)}</button></div>` : ''}</li>`).join('') || '<li class="empty">今天还没有中途站。</li>'}${end ? transportRow(legByArrival.get(`${end.id}:end`)) : ''}${endpointRow('end', '终点', end)}</ol>
    <button class="primary order-day" data-action="order-day" ${points.some((p) => p.status !== 'skipped') || anchoredRoute(day(), anchors()).length >= 2 ? '' : 'disabled'}>${icon('route', 16)} 按时段安排路线</button>
    ${day().schedule?.length ? '<p class="muted schedule-note">时间为估算，未计入实时路况和营业限制。</p>' : ''}
    <button class="add-stop" data-action="${picking === 'visits' ? 'cancel-pick' : 'add'}">${icon(picking === 'visits' ? 'check' : 'plus', 17)} ${picking === 'visits' ? '完成选点' : '添加行程点位'}</button>
    <button class="add-stop" data-action="add-anchor">${icon('plus', 16)} 添加酒店或交通地点</button>`;
  $('.world-btn').title = $('.world-btn span').textContent = world ? '返回当天路线' : '世界地图';
  $('.world-btn .icon use').setAttribute('href', world ? '#lucide-route' : '#lucide-globe');
  $('#map-title').textContent = world ? '世界地图' : overview ? '全程总览' : exploring ? '候选景点地图' : `DAY ${String(dayIndex + 1).padStart(2, '0')} · ${title}`;
  $('#map-subtitle').textContent = world ? '点击地图标记切换旅行' : overview ? '点标记查看地点照片' : picking === 'visits' ? '连续点击标记，加入当天行程' : exploring ? '点击景点，选择安排在哪一天' : legs.some(leg => selectedRoadRoute(day(), leg)) ? '实线：道路路线 · 虚线：示意' : day().routed === false ? '安排当天路线后显示连线' : '示意路线 · 非实时导航';
  if (!world && !overview && !exploring && !picking && legs.some(leg => transitMinutes(day(), leg))) {
    $('#map-subtitle').textContent = '公共交通为蓝色虚线示意 · 详情见交通方案';
  }
  $('#legend').hidden = world || overview || exploring || day().routed === false;
  $('#next-card').hidden = world || overview || exploring || (day().routed === false && points.length !== 1);
  $('#next-card').innerHTML = next ? `<div class="next-icon">${icon('navigation', 19)}</div><div class="next-copy"><small>下一站</small><strong>${safe(next.name)}</strong></div><button class="primary" data-action="visit" data-id="${safe(next.id)}">${icon('check', 16)} 标记到访</button>` : end ? `<div class="next-icon">${icon('flag', 19)}</div><div class="next-copy"><small>当天终点</small><strong>${safe(end.name)}</strong></div>` : `<div class="next-icon">${icon(points.length ? 'flag' : 'map-pin', 19)}</div><div class="next-copy"><small>今日行程</small><strong>${points.length ? '没有待出发的点位' : '还没有安排'}</strong></div>`;
  renderMap();
}

function transportRow(entry) {
  if (!entry) return '';
  const { leg: { from, to }, index } = entry;
  const route = selectedRoadRoute(day(), entry.leg);
  const transit = transitMinutes(day(), entry.leg);
  const text = transit ? `公共交通 · 预留 ${transit} 分钟` : route ? `${roadNames[route.mode]} · ${roadSummary(route)}` : `交通方案 · 估算 ${legEstimate(day(), entry.leg).minutes} 分钟`;
  return `<li class="transport-row"><button type="button" data-action="transport" data-index="${index}" aria-label="${safe(`${from.name}到${to.name}的交通方案，${text}`)}">${icon('route', 13)} ${text} ${icon('chevron-right', 13)}</button></li>`;
}

const roadSummary = route => `约 ${Math.ceil(route.duration / 60)} 分钟 · ${(route.distance / 1000).toFixed(1)} 公里`;
let roadRequest;

function showTransport(index, message = '') {
  const leg = getLegs(anchoredRoute(day(), anchors()))[index];
  if (!leg) return;
  const { from, to } = leg;
  const { km, options, samePlace } = transportOptions(from, to);
  const selected = selectedRoadRoute(day(), leg);
  const transit = transitMinutes(day(), leg);
  const {reason,body} = transitRequest(leg, day(), currentTrip().startDate, dayIndex, selected);
  const departure = body && [body.date, body.time].filter(Boolean).join(' ');
  const meta = samePlace ? '两站位置基本相同，无需换乘。' : `直线距离约 ${km.toFixed(1)} 公里 · 以下为预计耗时`;
  showDialog(`<div class="dialog-top"><span class="eyebrow">两站之间</span>${closeButton()}</div><h2 id="dialog-title">交通方案</h2>
    <p class="transport-endpoints">${safe(from.name)} → ${safe(to.name)}</p><p class="muted">${meta}</p>
    ${supportsRoadRoute(leg) ? `<section class="road-options"><h3>选择出行方式</h3>
      <p class="muted">${transit ? `公共交通 · 预留 ${transit} 分钟，地图虚线为示意。` : selected ? `当前已选：${roadNames[selected.mode]} · ${roadSummary(selected)}` : `当前按直线估算 ${legEstimate(day(), leg).minutes} 分钟。`}</p>
      <div class="backup-actions">${Object.entries(roadNames).map(([mode, name]) => `<button type="button" class="secondary" data-action="road-route" data-index="${index}" data-mode="${mode}" aria-pressed="${selected?.mode === mode}">${name}路线</button>`).join('')}
        <button class="secondary" data-action="transit" data-index="${index}" ${reason ? 'disabled' : ''} aria-pressed="${!!transit}">公共交通</button>
      </div>
      <div id="transit-results" aria-live="polite">${reason || `高德公交、地铁 · ${safe(departure || '当前时间')} 出发`}</div>
      ${selected || transit ? `<button type="button" class="secondary" data-action="road-reset" data-index="${index}">恢复示意线</button>` : ''}
      <p id="road-status" role="status" ${message ? '' : 'hidden'}>${safe(message)}</p>
      <p class="muted">选择后按原顺序更新时间。自动排程时这两站会保持相邻，恢复示意线可解除限制。</p>
      <p class="muted">公共交通查询将两端坐标及出发日期、时间经 Supabase 发送给高德。步行、驾车查询将坐标发送至 FOSSGIS。© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">纠正地图</a></p></section>` : '<p>无公共出行 · 两站位置相同</p>'}
    <h3 class="compare-heading">其他出行估算 · 仅供比较</h3>
    <div class="transport-options">${options.filter(o => o.kind === 'walk' || o.kind === 'taxi').map(option => `<section class="transport-option"><h3>${icon(option.kind === 'taxi' ? 'navigation' : 'map-pin', 16)} ${option.title}<span>约 ${option.minutes} 分钟</span></h3></section>`).join('')}</div>
    ${samePlace ? '' : '<p class="muted">步行和打车按直线距离加绕行系数估算，打车含预计等车时间。</p>'}`);
}

async function showTransit(index, control) {
  const current = day();
  const leg = getLegs(anchoredRoute(current, anchors()))[index];
  if (!leg || roadRequest) return;
  const {body} = transitRequest(leg, current, currentTrip().startDate, dayIndex, selectedRoadRoute(current, leg));
  if (!body) return;
  const panel = $('#transit-results');
  const controller = new AbortController();
  roadRequest = controller;
  const timeout = setTimeout(() => controller.abort(), 18000);
  const buttons = [...dialog.querySelectorAll('.road-options button:not(:disabled)')];
  buttons.forEach(b => b.disabled = true);
  panel.textContent = '正在向高德查询公交和地铁…';
  try {
    const data = await queryPlans(supabase, body, controller.signal);
    if (!control.isConnected || !dialog.open || current !== day() || controller.signal.aborted) return;
    panel.innerHTML = transitResults(data, body, index, safe);
  } catch (error) {
    panel.textContent = controller.signal.aborted ? '查询超时，请重试。' : error.message;
  } finally {
    clearTimeout(timeout);
    if (roadRequest === controller) roadRequest = null;
    buttons.forEach(b => b.disabled = false);
  }
}

function updateTransport(index, route) {
  const current = day();
  const legs = getLegs(anchoredRoute(current, anchors()));
  const leg = legs[index];
  if (!leg) return;
  const roadRoutes = setRoadRoute(current, legs, leg, route);
  const result = scheduleDay(current.points, { ...dayAnchors(current, anchors()), roadRoutes, fixedOrder: true });
  const previous = { roadRoutes: current.roadRoutes, schedule: current.schedule };
  current.roadRoutes = roadRoutes;
  if (result.conflictIds) delete current.schedule;
  else current.schedule = result.visits;
  if (!save()) {
    Object.assign(current, previous);
    showTransport(index, '无法保存，已恢复原路线和时间。');
    return;
  }
  exploring = overview = false;
  render();
  const blocked = result.conflictIds?.map(id => current.points.find(p => p.id === id)?.name).join('、');
  showTransport(index, result.conflictIds ? `路线已保存，但${blocked || '终点'}无法在指定时段内到达或完成游玩。已清除旧预计时间，请调整时段或交通方式。` : '已按原顺序更新路线和预计时间。');
}

async function applyRoadRoute(index, mode, control) {
  const current = day();
  const legs = getLegs(anchoredRoute(current, anchors()));
  const leg = legs[index];
  if (!leg || !supportsRoadRoute(leg) || roadRequest) return;
  const controller = new AbortController();
  roadRequest = controller;
  const msg = $('#road-status');
  const buttons = [...dialog.querySelectorAll('.road-options button:not(:disabled)')];
  for (const button of buttons) button.disabled = true;
  msg.hidden = false;
  msg.textContent = `正在查询${roadNames[mode]}路线…`;
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const route = await fetchRoadRoute(leg, mode, controller.signal);
    if (!dialog.open || !control.isConnected || current !== day() || !getLegs(anchoredRoute(current, anchors())).some(item => roadKey(item) === roadKey(leg))) return;
    updateTransport(index, route);
  } catch (error) {
    if (control.isConnected && dialog.open) msg.textContent = controller.signal.aborted ? '算路超时，已保留原路线。' : `${error.message} 已保留原路线。`;
  } finally {
    clearTimeout(timeout);
    if (roadRequest === controller) roadRequest = null;
    if (control.isConnected) for (const button of buttons) button.disabled = false;
  }
}

function endpointRow(key, label, point) {
  return `<li class="stop endpoint-row"><span class="stop-index">${icon(point ? anchorTypes[point.kind][1] : key === 'start' ? 'navigation' : 'flag', 14)}</span><label>${label}<select data-endpoint="${key}" aria-label="当天${label}"><option value="">未设置</option>${anchors().map((p) => `<option value="${safe(p.id)}" ${point?.id === p.id ? 'selected' : ''}>${safe(p.name)}</option>`).join('')}</select></label>${point ? `<button class="edit-button" data-action="point-edit" data-id="${safe(point.id)}" aria-label="编辑${label}地点">${icon('pencil', 14)}</button>` : ''}</li>`;
}

function renderPlanner() {
  const box = $('#planner-controls');
  box.hidden = !exploring && !overview;
  const tags = [...new Set(candidates().flatMap((p) => labelsFor(p.category)))];
  $('#planner-tabs').innerHTML = `<button class="secondary" data-action="overview" aria-pressed="${overview}">全程总览</button><button class="secondary" data-action="itinerary" aria-pressed="${!exploring && !overview}">每日行程</button>${currentTrip().custom ? `<button class="secondary" data-action="explore" aria-pressed="${exploring}">候选景点 · ${candidates().length}</button>` : ''}`;
  box.innerHTML = exploring ? `<div class="planner-filters"><label>标签筛选<select id="tag-filter"><option value="">全部标签</option>${tags.map((tag) => `<option value="${safe(tag)}" ${tag === tagFilter ? 'selected' : ''}>${safe(tag)}</option>`).join('')}</select></label><button class="secondary" data-action="new-candidate">${icon('plus', 15)} 创建可拖动点</button></div><div class="candidate-list">${shownCandidates().map((p) => `<button class="candidate-row" data-action="candidate" data-id="${safe(p.id)}"><strong>${safe(p.name)}</strong><small>${safe(labelsFor(p.category).join(' · '))}</small></button>`).join('') || '<span class="empty">没有符合条件的候选点。可清除筛选或创建点位。</span>'}</div><p class="candidate-hint">先从地图上选景点，再为每天生成顺序。</p>` : '';
  if (overview) {
    const { places } = buildOverview(days, anchors());
    const usedDays = [...new Set([...places.values()].flatMap(place => [...place.dayIndices]))].sort((a, b) => a - b);
    box.insertAdjacentHTML('beforeend', `<section class="overview-key"><p>${places.size ? `共 ${places.size} 个地点 · 点地图标记查看照片` : '还没有已安排的地点。先在每日行程中添加点位。'}</p>${usedDays.length ? `<div class="overview-dates" aria-label="行程日期配色">${usedDays.map(i => `<span><i style="--day-color:${dayColor(i)}"></i>第 ${i + 1} 天${tripDayDate(currentTrip().startDate, i) ? ` · ${tripDayDate(currentTrip().startDate, i).slice(5)}` : ''}</span>`).join('')}</div>` : ''}</section>`);
  }
  renderTripCollage();
}

function renderTripCollage() {
  const box = $('#trip-collage');
  box.hidden = !overview || world || !currentTrip();
  if (box.hidden) return;
  const { places } = buildOverview(days, anchors());
  const names = new Map([...places.values()].flatMap(({ point, photoIds }) => [...photoIds].map(id => [id, point.name])));
  const items = photos.filter(photo => photo.placeId ? places.has(photo.placeId) : names.has(photo.pointId));
  const locationName = photo => photo.placeId ? places.get(photo.placeId).point.name : names.get(photo.pointId);
  box.innerHTML = `<section aria-label="旅行照片拼图"><div class="collage-heading"><h3>旅途照片</h3>${items.length ? `<span>${items.length} 张</span>` : ''}</div>${items.length ? `<div class="collage-grid" data-count="${items.length}">${items.map((photo, i) => `<button type="button" class="collage-tile" data-action="overview-photo" data-id="${safe(photo.id)}" aria-label="${safe(`放大照片：${locationName(photo)}，${photo.name}`)}"><img ${i >= 6 ? 'loading="lazy"' : ''} decoding="async" src="${photo.url}" alt="${safe(photo.name)}"><span>${safe(locationName(photo))}</span></button>`).join('')}</div>` : '<p class="collage-empty">点击地图上的地点添加照片，这里会自动拼成旅行相册。</p>'}</section>`;
}

function renderMap() {
  queueLabels();
  routeLayer.clearLayers(); markerLayer.clearLayers();
  showRoadCredit(false);
  if (world || !currentTrip()) {
    for (const [id, trip] of Object.entries(trips)) {
      const marker = L.marker(trip.center, { icon: L.divIcon({ className: 'map-marker', html: `<span class="map-pin ${id === tripId ? 'next' : ''}">${icon('map-pin', 18)}</span><span class="pin-label">${safe(trip.name)}</span>`, iconSize: [36, 36], iconAnchor: [18, 18] }) }).addTo(markerLayer);
      marker.getElement()?.setAttribute('aria-label', `打开${trip.name}`);
      marker.on('click', () => selectTrip(id));
    }
    return;
  }
  if (overview) { renderOverviewMap(); return; }
  const { start, end } = dayAnchors(day(), anchors());
  for (const p of anchors()) {
    const movable = relocating?.id === p.id;
    const [type, glyph] = anchorTypes[p.kind];
    const roles = [start?.id === p.id && '起点', end?.id === p.id && '终点'].filter(Boolean).join(' / ');
    const marker = L.marker(movable ? relocating.coords : [p.lat, p.lng], { draggable: movable, autoPan: movable, zIndexOffset: movable ? 1100 : 300, keyboard: !relocating || movable, icon: L.divIcon({ className: `map-marker anchor-marker ${p.kind}${movable ? ' marker-relocating' : ''}`, iconSize: [34, 34], iconAnchor: [17, 17], html: `<span class="map-pin">${icon(glyph, 18)}</span><span class="pin-label">${safe(p.name)}${roles ? ` <b>· ${roles}</b>` : ''}</span>` }) }).addTo(markerLayer);
    marker.getElement()?.setAttribute('aria-label', `${type}：${p.name}${roles ? `，当天${roles}` : ''}`);
    marker.on('click', () => { if (!relocating) picking === 'visits' ? addMapVisit(p) : picking ? pickLocation(marker.getLatLng()) : showForm(p); });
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
  const markers = new Map();
  const addMarker = (p, role, index = -1) => {
    const key = placeIdOf(p);
    if (getAnchor(key)) return;
    if (!markers.has(key) || next?.id === p.id || relocating?.id === p.id) markers.set(key, { p, role, index });
  };
  points.forEach((p, i) => addMarker(p, 'visit', i));
  if (picking === 'visits') {
    candidates().forEach((p) => addMarker(p, 'candidate'));
    days.flatMap((d) => d.points).forEach((p) => addMarker(p, 'other-day'));
  }
  for (const {p, role, index} of markers.values()) {
    const movable = relocating?.id === p.id;
    const state = p.status === 'planned' && p.id === next?.id ? 'next' : p.status;
    const kind = anchorTypes[p.kind];
    const marker = L.marker(movable ? relocating.coords : [p.lat, p.lng], { draggable: movable, autoPan: movable, zIndexOffset: movable ? 1000 : 0, keyboard: !relocating || movable, icon: L.divIcon({ className: `map-marker${kind ? ` anchor-marker ${p.kind}` : role !== 'visit' ? ' candidate-marker' : ''}${movable ? ' marker-relocating' : ''}`, iconSize: [34, 34], iconAnchor: [17, 17], html: `<span class="map-pin ${state}">${kind ? icon(kind[1], 17) : role !== 'visit' ? icon('map-pin', 16) : p.status === 'visited' ? icon('check', 17) : p.status === 'skipped' ? '–' : index + 1}</span><span class="pin-label ${state}">${safe(p.name)}</span>` }) }).addTo(markerLayer);
    marker.getElement()?.setAttribute('aria-label', movable ? `拖动调整${p.name}的位置` : p.name);
    marker.getElement().dataset.place = placeIdOf(p);
    marker.on('click', () => {
      if (!relocating) picking === 'visits' ? addMapVisit(p) : picking ? pickLocation(L.latLng(p.lat, p.lng)) : showPoint(p.id);
    });
    if (movable) {
      bindRelocation(marker, p.id);
    }
  }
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
  showRoadCredit(false);
  if (exploring) return;
  const preview = (p) => relocating?.id === p.id ? { ...p, lat: relocating.coords.lat, lng: relocating.coords.lng } : p;
  const points = anchoredRoute({ ...day(), points: day().points.map(preview) }, anchors().map(preview));
  const visible = getLegs(points).filter(leg => day().routed !== false || selectedRoadRoute(day(), leg) || transitMinutes(day(), leg));
  showRoadCredit(visible.some(leg => selectedRoadRoute(day(), leg)));
  drawLegs(visible);
}

function drawLegs(legs, style) {
  for (const { from, to, state } of legs) {
    const start = L.latLng(from.lat, from.lng);
    const end = L.latLng(to.lat, to.lng);
    if (start.equals(end)) continue;
    const road = selectedRoadRoute(day(), { from, to });
    if (road) {
      const path = road.coordinates.map(([lng, lat]) => [lat, lng]);
      const color = road.mode === 'walk' ? '#236b55' : '#365bb0';
      L.polyline(path, { color: '#fffdf8', weight: 8, interactive: false }).addTo(routeLayer);
      L.polyline(path, { color, opacity: state === 'done' ? .62 : .95, weight: state === 'next' ? 5 : 4, interactive: false }).addTo(routeLayer);
      continue;
    }
    const projected = map.project(start); const target = map.project(end);
    const dx = target.x - projected.x, dy = target.y - projected.y;
    // An offset elbow makes the itinerary links visually distinct from actual roads.
    const bend = map.unproject(L.point(projected.x + dx * .72, projected.y + dy * .28));
    const segments = [start, bend, end];
    const color = style?.color || (transitMinutes(day(), {from, to}) ? '#4269a0' : { done: '#739888', next: '#aa6e50', planned: '#658f80' }[state]);
    const opacity = style?.muted ? .22 : state === 'done' && !style ? .74 : .98;
    L.polyline(segments, { color: '#fffdf8', opacity: style?.muted ? .2 : .9, weight: 7, interactive: false }).addTo(routeLayer);
    L.polyline(segments, { color, opacity, weight: state === 'next' && !style ? 4 : 3, dashArray: style?.dash || '6 6', interactive: false }).addTo(routeLayer);
    const b = map.project(bend);
    const [a1, a2] = b.distanceTo(target) > b.distanceTo(projected) ? [b, target] : [projected, b];
    const center = map.unproject(a1.add(a2).divideBy(2));
    const angle = Math.atan2(a2.y - a1.y, a2.x - a1.x) * 180 / Math.PI;
    if (!style?.muted && a1.distanceTo(a2) > 21) L.marker(center, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'route-arrow', iconSize: [23, 23], iconAnchor: [11.5, 11.5], html: `<span style="--route-color:${color};transform:rotate(${angle}deg)">${icon('arrow-right', 14)}</span>` }) }).addTo(routeLayer);
  }
}

function renderOverviewMap() {
  const { places } = buildOverview(days, anchors());
  const photoIds = new Set(photos.map(p => p.pointId));
  const placePhotos = new Set(photos.map(p => p.placeId));
  for (const [id, { point, photoIds: visitIds, dayIndices }] of places) {
    const camera = placePhotos.has(id) || [...visitIds].some(visitId => photoIds.has(visitId));
    const chosen = overviewPlace === id;
    const glyph = anchorTypes[point.kind]?.[1] || 'map-pin';
    const indices = [...dayIndices];
    const colors = indices.map(dayColor);
    const ring = colors.length > 1 ? `conic-gradient(${colors.map((color, i) => `${color} ${i * 100 / colors.length}% ${(i + 1) * 100 / colors.length}%`).join(',')})` : '';
    const marker = L.marker([point.lat, point.lng], { zIndexOffset: chosen ? 1200 : 250, icon: L.divIcon({ className: `map-marker overview-marker${chosen ? ' selected' : ''}${ring ? ' multi-day' : ''}`, iconSize: [34, 34], iconAnchor: [17, 17], html: `<span class="map-pin" style="--pin-day:${ring ? '#294337' : colors[0]};${ring ? `--day-ring:${ring}` : ''}">${icon(glyph, 17)}${camera ? `<i>${icon('camera', 10)}</i>` : ''}</span><span class="pin-label">${safe(point.name)}</span>` }) }).addTo(markerLayer);
    marker.getElement()?.setAttribute('aria-label', `${point.name}，${indices.map(i => `第 ${i + 1} 天`).join('、')}${camera ? '，有照片' : ''}，查看地点照片`);
    marker.on('click', () => { overviewPlace = id; renderOverviewPhotos(); renderMap(); $('#overview-photos h3')?.focus({ preventScroll: true }); });
  }
}

function renderOverviewPhotos() {
  const panel = $('#overview-photos');
  const place = overview && !world && overviewPlace !== null ? buildOverview(days, anchors()).places.get(overviewPlace) : null;
  panel.hidden = !place;
  if (!place) return;
  const items = photosAtPlace(photos, overviewPlace, place);
  panel.innerHTML = `<header><div><span class="eyebrow">地点相册 · ${items.length} 张</span><h3 tabindex="-1">${safe(place.point.name)}</h3></div>${button('关闭地点照片', 'close-overview-photos', 'x')}</header><section><div class="overview-photo-actions">${photoInput('overview-photo-input', `data-place-id="${safe(overviewPlace)}"`)}</div>${items.length ? `<div class="photo-grid">${items.map(p => `<figure><button type="button" data-action="overview-photo" data-id="${safe(p.id)}" aria-label="${safe(`放大照片 ${p.name}`)}"><img loading="lazy" src="${p.url}" alt="${safe(p.name)}"></button><button type="button" class="photo-remove" data-action="photo-remove" data-id="${safe(p.id)}" aria-label="${safe(`移除 ${p.name}`)}">${icon('x', 15)}</button></figure>`).join('')}</div>` : '<small>暂无照片</small>'}</section>${place.notes.size ? `<section><h4>地点笔记</h4>${[...place.notes].map(note => `<p>${safe(note)}</p>`).join('')}</section>` : ''}`;
}

// Give markers priority over nearby labels; reveal suppressed names on focus or hover.
function placeLabels() {
  const markers = [...document.querySelectorAll('#map .map-marker')];
  const occupied = markers.map(marker => marker.querySelector('.map-pin').getBoundingClientRect());
  const priority = m => Number(m.matches('.selected,.focused,:has(.map-pin.next)'));
  for (const marker of markers.sort((a,b) => priority(b) - priority(a))) {
    const label = marker.querySelector('.pin-label');
    if (!label) continue;
    const box = label.getBoundingClientRect();
    const overlap = occupied.some(r => r.left < box.right + 2 && r.right + 2 > box.left && r.top < box.bottom + 2 && r.bottom + 2 > box.top);
    marker.classList.toggle('compact-label', overlap && !priority(marker));
    if (!overlap || priority(marker)) occupied.push(box);
  }
}
let labelFrame;
function queueLabels() {
  cancelAnimationFrame(labelFrame);
  labelFrame = requestAnimationFrame(placeLabels);
}
map.on('moveend resize', queueLabels);
map.on('moveend', setTiles);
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
  for (const element of document.querySelectorAll('.topbar, .page-heading, .sheet-handle, footer')) element.inert = expanded;
  $('.plan').inert = expanded || (matchMedia('(max-width:740px)').matches && $('.boards').dataset.level === '0');
  if (!expanded) slot.style.minHeight = '';
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
  toggle.innerHTML = icon(expanded ? 'minimize' : 'maximize');
  map.invalidateSize();
  toggle.focus({ preventScroll: true });
}

function fitRoute() {
  const points = overview ? Array.from(buildOverview(days, anchors()).places.values(), p => p.point) : picking === 'visits' ? [...anchors(), ...candidates(), ...days.flatMap((d) => d.points)] : exploring ? [...shownCandidates(), ...anchors()] : anchoredRoute(day(), anchors());
  if (!overview && !points.length) points.push(...anchors());
  if (!points.length) { map.setView(currentTrip().center, currentTrip().custom ? 12 : 15); return; }
  const narrow = map.getSize().x < 530;
  map.fitBounds(points.map((p) => [p.lat, p.lng]), { maxZoom: 16, paddingTopLeft: narrow ? [45, 88] : [110, 112], paddingBottomRight: narrow ? [100, 98] : [175, 122], animate: false });
}

function stopPicking() { picking = false; $('#map-hint').hidden = true; $('#map').classList.remove('picking'); }
function finishPicking() { stopPicking(); render(); }
function showTrip() { world = !currentTrip(); stopPicking(); render(); if (world) map.setView([30, 122], 3); else fitRoute(); setTiles(); }
function selectTrip(id) {
  if (!Object.hasOwn(trips, id)) return;
  if (id !== tripId) {
    tripId = id; days = tripData[id]; dayIndex = 0; editing = false; selectedId = null;
    exploring = !!currentTrip().custom; tagFilter = '';
    overview = false; overviewPlace = null;
    clearTimeout(toastTimer); toast.hidden = true; undoAction = null;
    const url = new URL(location.href);
    url.searchParams.set('trip', id);
    history.replaceState(null, '', url);
  }
  showTrip();
}
function toggleWorld() {
  halfSheet();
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
    <form id="new-trip-form" class="planner-form"><label>目的地<input name="location" maxlength="60" placeholder="例如：南京" required></label>
    <label>旅行名称（可选）<input name="title" maxlength="40" placeholder="留空则使用目的地和旅行天数"></label>
    <label>旅行天数<input name="count" type="number" min="1" max="30" value="3" required></label>
    <label>出发日期（可选）<input name="startDate" type="date" min="1000-01-01" max="9999-11-30"></label>
    <p class="muted">南京有 25 个候选景点，武汉有 24 个。创建后先从地图选点，每日行程保持空白。</p><div id="city-results" aria-live="polite"></div><button type="submit" class="primary">创建旅行</button></form>`);
}

const cityLookups = new WeakMap();

async function submitTrip(form) {
  const destination = form.elements.location.value.trim();
  if (!destination) { form.elements.location.focus(); return; }
  const city = resolveCity(destination);
  let center = city?.center;
  const results = form.querySelector('#city-results');
  const submit = form.querySelector('[type="submit"]');
  if (!center) {
    const cached = cityLookups.get(form);
    const select = results.querySelector('select');
    if (cached?.destination === destination && select) {
      const match = cached.matches[Number(select.value)];
      if (!select.value || !match) { select.focus(); return; }
      center = match.center;
    } else {
      submit.disabled = true;
      results.textContent = '正在查找目的地…';
      try {
        const matches = await searchCities(destination);
        if (!form.isConnected || form.elements.location.value.trim() !== destination) return;
        cityLookups.set(form, { destination, matches });
        results.innerHTML = matches.length ? `<label>确认地图上的城市<select aria-label="定位结果"><option value="">请选择城市</option>${matches.map((match, i) => `<option value="${i}">${safe(match.label)}</option>`).join('')}</select></label><p class="muted">这个城市暂未整理候选景点，创建后可以手动添加。</p>` : '没有找到这个城市，请尝试加上省份或国家。';
        results.querySelector('select')?.focus();
      } catch {
        if (form.isConnected && form.elements.location.value.trim() === destination) results.textContent = '城市查询暂不可用，请检查网络后重试。南京、武汉、南昌和京都无需查询。';
      } finally { submit.disabled = false; }
      return;
    }
  }
  const count = Number(form.elements.count.value);
  const name = form.elements.title.value.trim() || `${destination} ${count} 日`;
  const id = uid();
  const plan = createPlan({ id, name, location: destination, count, center });
  plan.startDate = validTripDate(form.elements.startDate.value);
  customTrips[id] = trips[id] = plan;
  tripData[id] = plan.days;
  dialog.close(); selectTrip(id);
  if (save()) notify(plan.candidates.length ? `已创建旅行，地图上有 ${plan.candidates.length} 个候选景点` : '旅行已创建，可在地图上添加景点');
}

function showDeleteTrip() {
  const trip = currentTrip();
  if (!trip) return;
  showDialog(`<div class="dialog-top"><span class="eyebrow">我的旅行</span>${closeButton()}</div><h2 id="dialog-title">删除旅行计划？</h2>
    <p class="delete-trip-warning">「${safe(trip.name)}」及其点位、笔记和照片将从当前浏览器删除。此操作无法撤销，其他旅行不受影响。</p>
    <div class="delete-trip-actions"><button class="secondary" data-action="close" autofocus>取消</button><button class="primary danger-primary" data-action="confirm-delete-trip" data-id="${safe(tripId)}">确认删除</button></div>`);
}

function showEditTrip() {
  const trip = currentTrip();
  if (!trip) return;
  showDialog(`<div class="dialog-top"><span class="eyebrow">我的旅行</span>${closeButton()}</div><h2 id="dialog-title">编辑计划</h2>
    <form id="edit-trip-form" class="planner-form" data-id="${safe(tripId)}">
      <label>旅行名称<input name="name" maxlength="40" value="${safe(trip.name)}" required autofocus></label>
      <label>出发日期（可选）<input name="startDate" type="date" min="1000-01-01" max="9999-11-30" value="${validTripDate(trip.startDate)}"></label>
      <label>封面主标题<input name="coverTitle" maxlength="40" value="${safe(trip.coverTitle)}" required></label>
      <label>封面副标题<input name="coverLabel" maxlength="60" value="${safe(trip.coverLabel)}" placeholder="留空则不显示"></label>
      <label>更换封面背景图<input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/avif,image/gif"></label>
      ${trip.coverMediaId || isCoverImage(trip.coverImage) ? '<label class="reset-cover"><input type="checkbox" name="resetImage"> 恢复默认封面</label>' : ''}
      <p class="muted">结束日期按现有旅行天数计算。封面图片压缩后保存在当前浏览器，不需要上传。</p>
      <p class="form-error" role="alert" hidden></p><button class="primary" type="submit">保存计划</button>
    </form>`);
}

async function updateTripPresentation(form) {
  const trip = currentTrip();
  if (!trip || form.dataset.id !== tripId) return;
  const fields = new FormData(form);
  const name = fields.get('name').trim();
  const coverTitle = fields.get('coverTitle').trim();
  if (!name || !coverTitle) { form.elements[!name ? 'name' : 'coverTitle'].focus(); return; }
  const coverLabel = fields.get('coverLabel').trim();
  const startDate = validTripDate(fields.get('startDate'));
  const error = form.querySelector('.form-error');
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  submit.disabled = true;
  error.hidden = true;
  try {
    const image = fields.get('image');
    const coverImage = image?.size ? await prepareCover(image) : fields.has('resetImage') ? undefined : trip.coverImage;
    if (!form.isConnected || !dialog.open || trip !== currentTrip()) return;
    const snapshot = { name: trip.name, coverTitle: trip.coverTitle, coverLabel: trip.coverLabel, coverImage: trip.coverImage, coverMediaId: trip.coverMediaId, startDate: trip.startDate };
    const changedCover = image?.size || fields.has('resetImage');
    Object.assign(trip, { name, coverTitle, coverLabel, coverImage, coverMediaId: changedCover ? undefined : trip.coverMediaId, startDate });
    if (!save()) {
      Object.assign(trip, snapshot);
      throw new Error('未保存。浏览器存储可能已满，请试试较小的封面图片。');
    }
    dialog.close(); render();
    $('[data-action="manage-trip"]').focus({ preventScroll: true });
    notify('计划已更新');
    if (changedCover) void syncMedia();
  } catch (e) {
    error.textContent = e instanceof DOMException ? '无法读取这张封面图片，请换一张试试。' : e.message;
    error.hidden = false;
  } finally { submit.disabled = false; }
}

async function deleteTrip(id) {
  if (!id || id !== tripId) return;
  const trip = currentTrip();
  const sample = Object.hasOwn(sampleTrips, id) ? sampleTrips[id] : null;
  const pointIds = new Set([...days, ...(sample?.days || [])].flatMap((d) => d.points).concat(candidates(), anchors()).flatMap(p => [p.id, placeIdOf(p)]));
  const nextState = {
    customTrips: trip.custom ? { ...customTrips } : customTrips,
    removedSamples: trip.custom ? removedSamples : [...removedSamples, id],
    sampleStates: trip.custom ? sampleStates : { ...sampleStates },
  };
  if (trip.custom) delete nextState.customTrips[id];
  else delete nextState.sampleStates[id];
  try {
    const snapshot = saveTripState(localStorage, nextState);
    customTrips = nextState.customTrips;
    removedSamples = nextState.removedSamples;
    sampleStates = nextState.sampleStates;
    queueTripStateSync(snapshot);
  } catch { notify('无法保存删除操作，请检查浏览器存储后重试。'); return; }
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
    await media.remove(p => p.tripId === id || (!p.tripId && pointIds.has(p.pointId || p.placeId)), id);
    await loadMedia();
    void syncMedia();
  } catch { notify('旅行计划已删除，但未能清理浏览器中的照片。'); }
}

function showCandidate(id) {
  const p = getCandidate(id);
  if (!p) return;
  showDialog(`<div class="dialog-top"><span class="eyebrow">候选景点</span>${closeButton()}</div><h2 id="dialog-title">${safe(p.name)}</h2>
    <div class="candidate-tags">${labelsFor(p.category).map((tag) => `<span>${safe(tag)}</span>`).join('')}</div>${p.referenceLocation ? '<p class="muted">地图标记为参考位置，不一定是入口；出发前请核对，也可以在编辑时拖动修正。</p>' : ''}
    <form id="assign-point-form" data-id="${safe(id)}" class="planner-form"><label>安排在哪一天<select name="day">${days.map((d, i) => `<option value="${i}" ${i === dayIndex ? 'selected' : ''}>${safe(d.title)}</option>`).join('')}</select></label>
    <div class="form-bottom"><button type="button" class="secondary" data-action="point-edit" data-id="${safe(id)}">${icon('pencil', 15)} 编辑点位</button><button class="primary" type="submit">加入当天</button></div></form>`);
}

function showPoint(id) {
  const p = getPoint(id);
  if (!p) return;
  if (!dialog.open) {
    if (world || exploring) { exploring = false; showTrip(); }
    if (!mapExpanded) halfSheet();
    map.panTo([p.lat, p.lng], { animate: false });
    for (const marker of document.querySelectorAll('.map-marker')) marker.classList.toggle('focused', marker.dataset.place === placeIdOf(p));
    for (const row of document.querySelectorAll('.stop-open')) {
      const active = row.dataset.id === id;
      row.closest('.stop').classList.toggle('focused', active);
      if (active) {
        const plan = $('.plan');
        plan.scrollTop += row.getBoundingClientRect().top - plan.getBoundingClientRect().top - plan.clientHeight / 2;
      }
    }
  }
  selectedId = id;
  const openInAmap = tripId === 'nanchang' && p.tip;
  const links = openInAmap ? amapSearchUrl(p.name.replace('（红谷滩新馆）', ''), mobileMapDevice) : googleDirectionsUrl(p);
  showDialog(`<header class="journal-cover"><div id="journal-image"></div>
    <div class="dialog-top"><span>DAY ${String(dayIndex + 1).padStart(2,'0')} · ${safe(tripDayDate(currentTrip().startDate, dayIndex) || day().date)}</span>${closeButton()}</div>
    <h2 id="dialog-title">${safe(p.name)}</h2></header>
    <section class="journal-body">
    <div class="point-meta">${icon('clock-3', 15)} ${safe(pointTime(p))} <span>·</span> 停留 ${safe(p.stayMinutes ?? defaultStay)} 分钟</div>
    <div class="candidate-tags"><span>${{planned:'待到访',visited:'已到访',skipped:'已跳过'}[p.status]}</span>${labelsFor(visitCategory(p)).map(label=>`<span>${safe(label)}</span>`).join('')}</div>
    ${p.tip ? `<p class="stop-tip">${safe(p.tip)}</p>` : ''}
    <form id="note-form" class="note-form"><label for="note">旅行笔记</label><textarea id="note" rows="3" maxlength="4000" placeholder="写下这一站的回忆…">${safe(p.note)}</textarea><button class="secondary" type="submit">保存笔记</button></form>
    <div class="photo-heading"><h3>点位相册</h3>${photoInput('photo-input')}</div>
    <div id="photo-grid"></div></section>
    <div class="dialog-actions">${p.status === 'planned' ? `<button class="primary" data-action="visit" data-id="${safe(id)}">${icon('check', 16)} 标记到访</button><button class="secondary" data-action="skip" data-id="${safe(id)}">跳过</button>` : `<button class="secondary" data-action="reset" data-id="${safe(id)}">恢复待到访</button>`}<a class="secondary" href="${safe(links)}" ${mapLinkTarget}>${icon('navigation', 15)} ${openInAmap ? '在高德查地点' : '用地图导航'}</a><button class="secondary" data-action="point-edit" data-id="${safe(id)}">${icon('pencil', 15)} 编辑点位</button></div>
    `);
  renderJournalPhotos();
}

function renderJournalPhotos() {
  const items = photos.filter(x => x.pointId === selectedId);
  $('#journal-image').innerHTML = items.length ? `<img src="${items[0].url}" alt="">` : '';
  $('#photo-grid').innerHTML = photoGrid(items, true);
}

function photoGrid(items, removable = false) {
  if (!items.length) return '<div class="empty-photo">还没有照片，把旅途中的瞬间留在这里。</div>';
  return `<div class="photo-grid">${items.map((p) => `<figure><button type="button" class="zoom-photo" data-action="overview-photo" data-id="${safe(p.id)}" aria-label="查看大图 ${safe(p.name)}"><img loading="lazy" decoding="async" src="${p.url}" alt="${safe(p.name)}"></button>${removable ? `<button class="photo-remove" data-action="photo-remove" data-id="${safe(p.id)}" aria-label="移除 ${safe(p.name)}">${icon('x', 15)}</button>` : ''}</figure>`).join('')}</div>`;
}

function showAlbum() {
  selectedId = null;
  showDialog(`<div class="dialog-top"><span class="eyebrow">TRAVEL JOURNAL</span>${closeButton()}</div><h2 id="dialog-title">旅行相册</h2><div id="travel-album"></div>`);
  renderAlbum();
}

function renderAlbum() {
  const groups = Array.from({length: days.length + 1}, () => []);
  const visitDays = new Map(days.flatMap((day,i) => day.points.map(p => [p.id,i])));
  let count = 0;
  for (const [id, place] of buildOverview(days, anchors()).places) {
    const byDay = new Map();
    for (const photo of photosAtPlace(photos, id, place)) {
      const i = visitDays.get(photo.pointId) ?? (place.dayIndices.size === 1 ? [...place.dayIndices][0] : days.length);
      if (!byDay.has(i)) byDay.set(i, []);
      byDay.get(i).push(photo);
      count++;
    }
    for (const [i, items] of byDay) {
      const notes = days[i] ? days[i].points.filter(p => place.photoIds.has(p.id) && p.note?.trim()).map(p => p.note) : [...place.notes];
      groups[i].push(`<section class="album-section"><button class="album-place" data-action="album-map" data-id="${safe(id)}">${icon('map-pin',16)} ${safe(place.point.name)} <small>查看地图 ${icon('chevron-right',14)}</small></button>
        ${photoGrid(items)}${notes.map(note => `<p>${safe(note)}</p>`).join('')}</section>`);
    }
  }
  const sections = groups.map((group, i) => {
    if (!group.length) return '';
    const title = days[i] ? `DAY ${String(i+1).padStart(2,'0')} · ${safe(tripDayDate(currentTrip().startDate, i) || days[i].date)}` : '多日地点';
    return `<h3>${title}</h3>${group.join('')}`;
  }).join('');
  $('#travel-album').innerHTML = `<p class="muted">${safe(currentTrip()?.name || '我的旅行')} · ${count} 张照片</p>${sections || '<div class="empty-photo">在每日行程中打开景点，点击「添加照片」，收藏旅行中的第一张照片。</div>'}`;
}

function tripSnapshot() {
  return { schemaVersion: 1, customTrips, removedSamples, sampleStates };
}

function showBackup() {
  pendingBackup = null;
  pendingTripZip = null;
  const recovery = readRecoveryState(localStorage);
  showDialog(`<div class="dialog-top"><span class="eyebrow">LOCAL BACKUP</span>${closeButton()}</div><h2 id="dialog-title">数据备份</h2>
    <p class="muted">旅行 ZIP 包含当前旅行的行程、笔记、照片和自定义封面。导入会创建新计划，不覆盖现有旅行。</p>
    <div class="backup-actions"><button class="primary" data-action="export-trip-zip" ${currentTrip() ? '' : 'disabled'}>${icon('hard-drive', 16)} 下载当前旅行 ZIP</button><label class="secondary file-label">导入旅行 ZIP<input id="trip-zip-input" type="file" accept=".zip,application/zip"></label></div>
    <p class="muted">JSON 备份包含行程、点位和笔记，不包含 IndexedDB 中的照片文件。</p>
    <div class="backup-actions"><button class="primary" data-action="export-backup">${icon('hard-drive', 16)} 下载 JSON 备份</button><label class="secondary file-label">导入 JSON<input id="backup-input" type="file" accept=".json,application/json"></label>${recovery ? '<button class="secondary" data-action="export-recovery">下载恢复副本</button>' : ''}</div>
    ${recovery ? `<p class="muted">最近恢复副本：${safe(recovery.reason || '未知原因')} · ${safe(recovery.createdAt?.slice(0, 19).replace('T', ' ') || '')}</p>` : ''}`);
}

function downloadTripBackup(backup, prefix) {
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  downloadFile(blob, `${prefix}-${new Date().toISOString().slice(0, 10)}.json`);
}

function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportCurrentTripZip(button) {
  const id = tripId, current = currentTrip();
  if (!current || button.disabled) return;
  const { coverImage, coverMediaId, name, location, center, startDate, coverTitle, coverLabel, preset } = current;
  const trip = structuredClone({ name, location, center, startDate, coverTitle, coverLabel, preset, days, anchors: anchors(), candidates: candidates() });
  const points = [...trip.days.flatMap(d => d.points), ...trip.anchors, ...trip.candidates];
  const pointIds = new Set(points.map(p => p.id));
  const placeIds = new Set(points.map(placeIdOf));
  button.disabled = true;
  try {
    const { packTripZip } = await import('./trip-zip.js');
    const cached = await media.exportItems(id, p => p.placeId ? placeIds.has(p.placeId) : pointIds.has(p.pointId), coverMediaId);
    if (!button.isConnected || !dialog.open) return;
    const items = cached.filter(p => p.kind !== 'cover');
    if (isCoverImage(coverImage)) items.push({ kind: 'cover', name: 'cover.jpg', blob: await (await fetch(coverImage)).blob() });
    else if (coverMediaId) {
      const cover = cached.find(p => p.id === coverMediaId);
      if (!cover?.blob) throw new Error('封面还未下载，请同步照片后重试。');
      items.push(cover);
    }
    const zip = await packTripZip(trip, items);
    if (!button.isConnected || !dialog.open) return;
    downloadFile(new Blob([zip], { type: 'application/zip' }), `${name.replace(/[\\/:*?"<>|]/g, '-')}-${new Date().toISOString().slice(0, 10)}.zip`);
    notify('完整旅行备份已下载，请妥善保管。');
  } catch (error) { notify(error.message || '未能导出旅行 ZIP。'); }
  finally { button.disabled = false; }
}

async function previewTripZip(input) {
  const file = input.files[0];
  if (!file) return;
  input.disabled = true;
  pendingTripZip = null;
  try {
    const { unpackTripZip } = await import('./trip-zip.js');
    const data = await unpackTripZip(file, uid);
    if (!input.isConnected || !dialog.open) return;
    pendingTripZip = data;
    const { trip, media: images } = data;
    showDialog(`<div class="dialog-top"><span class="eyebrow">RESTORE TRIP ZIP</span>${closeButton()}</div><h2 id="dialog-title">导入旅行副本</h2><p><strong>${safe(trip.name)}</strong> · ${trip.days.length} 天 · ${images.filter(p => p.kind === 'photo').length} 张照片${trip.coverMediaId ? ' · 含封面' : ''}</p><p class="muted">将新建一份旅行计划，不会覆盖原数据。导入的照片随新旅行同步到当前账号。</p><div class="delete-trip-actions"><button class="secondary" data-action="close">取消</button><button class="primary" data-action="confirm-trip-zip">导入为新旅行</button></div>`);
  } catch (error) { notify(error.message || '无法读取旅行 ZIP。'); }
  finally { input.disabled = false; input.value = ''; }
}

async function importTripZip(button) {
  if (!pendingTripZip || button.disabled) return;
  button.disabled = true;
  const { trip, media: images } = pendingTripZip;
  const id = uid();
  const copy = { ...trip, name: `${trip.name.slice(0, 35)}（副本）` };
  try {
    await media.importBatch(images.map(p => ({ ...p, tripId: id })), () => {
      if (!dialog.open || !button.isConnected) throw new Error('已取消导入。');
      const nextTrips = { ...customTrips, [id]: copy };
      const snapshot = saveTripState(localStorage, { customTrips: nextTrips, removedSamples, sampleStates });
      customTrips = nextTrips;
      trips[id] = copy;
      tripData[id] = copy.days;
      queueTripStateSync(snapshot);
    });
  } catch (error) { notify(error.message || '导入失败，请检查浏览器存储空间。'); return; }
  finally { button.disabled = false; }
  pendingTripZip = null;
  dialog.close(); selectTrip(id);
  await loadMedia().catch(() => {});
  void syncMedia();
  notify('已恢复为新旅行，原计划未修改。');
}

function exportTripBackup() {
  downloadTripBackup(createTripBackup(tripSnapshot()), 'travel-map-backup');
  notify('JSON 备份已下载，照片未包含在内。');
}

function exportRecoveryBackup() {
  const recovery = readRecoveryState(localStorage);
  if (!recovery) return notify('没有可用的恢复副本。');
  downloadTripBackup(createTripBackup(recovery.state, recovery.createdAt), 'travel-map-recovery');
  notify('恢复副本已下载。');
}

async function prepareBackupImport(file) {
  try {
    pendingBackup = parseTripBackup(await file.text());
    showDialog(`<div class="dialog-top"><span class="eyebrow">RESTORE BACKUP</span>${closeButton()}</div><h2 id="dialog-title">恢复这份备份？</h2>
      <p class="delete-trip-warning">当前本地行程快照会被备份内容覆盖。现有快照会先保存为恢复副本，照片不会随 JSON 恢复。</p>
      <div class="delete-trip-actions"><button class="secondary" data-action="close">取消</button><button class="primary" data-action="confirm-import-backup">覆盖并恢复</button></div>`);
  } catch (error) {
    pendingBackup = null;
    notify(error.message || '无法读取备份文件。');
  }
}

function showForm(point, coords, draft) {
  selectedId = null;
  const p = { ...point, ...draft };
  const candidate = !!getCandidate(p.id);
  const anchor = !p.placeId && Object.hasOwn(anchorTypes, p.kind);
  const visit = !!p.placeId;
  showDialog(`<div class="dialog-top"><span class="eyebrow">DAILY ITINERARY</span>${closeButton()}</div><h2 id="dialog-title">${visit ? '编辑本次到访' : point ? '编辑点位' : '添加行程点位'}</h2>
  <form id="point-form" data-id="${safe(p.id)}"><label>地点名<input name="name" required maxlength="60" value="${safe(p.name)}" placeholder="例如：鸭川河畔" ${visit ? 'readonly' : ''}></label>
  ${anchor ? `<label>地点类型<select name="kind">${Object.entries(anchorTypes).map(([kind, [label]]) => `<option value="${kind}" ${kind === p.kind ? 'selected' : ''}>${label}</option>`).join('')}</select></label><p class="muted">保存后，可在任意一天的「酒店与交通」中选择它作为起点或终点。</p>` : `<div class="form-row"><label>预计停留（分钟）<input name="stayMinutes" type="number" min="5" max="1440" required value="${safe(p.stayMinutes ?? defaultStay)}"></label><label>标签<input name="category" maxlength="60" value="${safe(p.category)}" placeholder="例如：古迹｜摄影"></label></div>
  <fieldset class="visit-windows"><legend>可游玩时段</legend><p>按小时多选，不选表示不限时段。</p><div class="hour-grid">${Array.from({ length: 24 }, (_, h) => `<label><input type="checkbox" name="hours" value="${h}" ${visitHours(p).includes(h) ? 'checked' : ''}><span>${clock(h * 60)}–${clock((h + 1) * 60)}</span></label>`).join('')}</div></fieldset>`}
  ${candidate || anchor ? '' : `<label>安排在<select name="day">${days.map((d, i) => `<option value="${i}" ${i === Number(draft?.day ?? dayIndex) ? 'selected' : ''}>DAY ${i + 1} · ${safe(d.title)}</option>`).join('')}</select></label>`}
  ${point && !visit ? `<button type="button" class="secondary relocate-button" data-action="relocate-point">${icon('map-pin', 16)} 在地图上拖动点位</button>` : ''}
  ${visit ? '<p class="muted">仅修改本次到访，不影响同一地点的其他行程。</p>' : `<div class="form-row coordinates"><label>纬度<input name="lat" type="number" step="any" min="-85" max="85" required value="${safe(p.lat ?? coords?.lat.toFixed(6) ?? '')}"></label><label>经度<input name="lng" type="number" step="any" min="-180" max="180" required value="${safe(p.lng ?? coords?.lng.toFixed(6) ?? '')}"></label></div>`}
  <div class="form-bottom">${point ? `<button type="button" class="danger" data-action="${anchor ? 'delete-anchor' : 'delete'}" data-id="${safe(p.id)}">${anchor ? '删除地点' : candidate ? '删除候选点' : currentTrip().custom ? '移回候选景点' : '移出行程'}</button>` : '<span></span>'}<button class="primary" type="submit">保存点位</button></div></form>`);
}

function startRelocation(candidate, isNew = false) {
  halfSheet();
  const form = candidate ? null : $('#point-form');
  const point = candidate || getPoint(form?.dataset.id);
  if (!point) return;
  const draft = form ? Object.fromEntries(new FormData(form)) : {};
  if (form && !form.elements.kind) draft.hours = new FormData(form).getAll('hours').map(Number);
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
  halfSheet();
  if (world) showTrip();
  if (mode === 'visits') exploring = false;
  picking = mode;
  render();
  if (mode === 'visits') fitRoute();
  $('#map').classList.add('picking');
  const hint = $('#map-hint');
  hint.hidden = false;
  hint.innerHTML = mode === 'visits'
    ? `${icon('map-pin', 16)} <span>点击标记连续加入当天，可重复选择；点空白处新建</span><button data-action="manual">手填坐标</button><button class="finish-pick" data-action="cancel-pick">完成选点</button>`
    : `${icon('map-pin', 16)} <span>点击地图选择酒店、火车站或机场位置</span><button data-action="manual">手填坐标</button><button data-action="cancel-pick" aria-label="取消选点">${icon('x', 16)}</button>`;
  if (!mapExpanded && matchMedia('(max-width: 740px)').matches) $('.map-card').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function addMapVisit(place) {
  const source = day();
  const originalId = placeIdOf(place);
  const candidate = getCandidate(originalId);
  const index = candidates().indexOf(candidate);
  // First use of a candidate keeps its original record; later selections are independent visits.
  const visit = candidate || createVisit(place, uid());
  if (candidate) candidates().splice(index, 1);
  source.points.push(visit);
  delete source.schedule;
  const saved = save(); render();
  if (saved) notify(`已加入「${visit.name}」，可继续选点`, () => {
    const i = source.points.indexOf(visit);
    if (i < 0) return;
    source.points.splice(i, 1);
    if (candidate) candidates().splice(index, 0, candidate);
    delete source.schedule;
    if (save()) notify('已撤销'); render();
  });
}

function pickLocation(coords) {
  const keepPicking = picking === 'visits';
  const draft = picking === 'anchor' ? { kind: 'hotel' } : undefined;
  if (!keepPicking) finishPicking();
  showForm(null, coords?.wrap(), draft);
}
map.on('click', (e) => {
  if (picking) pickLocation(e.latlng);
  else if (!mapExpanded) setMapExpanded(true);
});

function changeStatus(id, status) {
  const p = getPoint(id);
  if (!p) return;
  const was = p.status;
  const source = day();
  const previousSchedule = source.schedule;
  if (was === 'skipped' || status === 'skipped') delete source.schedule;
  p.status = status;
  const persisted = save(); render();
  if (dialog.open && selectedId === id) {
    const draft = $('#note')?.value;
    showPoint(id);
    if (draft !== undefined) $('#note').value = draft;
  }
  if (persisted) notify({ visited: '已标记到访，路线进度已更新', skipped: '已跳过，路线已更新', planned: '已恢复为待到访' }[status], () => {
    p.status = was;
    if (previousSchedule) source.schedule = previousSchedule;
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
    case 'retry-media':
      if (mediaDetail) notify(mediaDetail);
      void media.retryImages(new Set(brokenPhotoIds)).then(syncMedia).catch(() => notify('无法更新本机照片缓存，请重试。'));
      break;
    case 'home': halfSheet(); showTrip(); break;
    case 'world': toggleWorld(); break;
    case 'sign-out': {
      try { await signOut(); location.reload(); }
      catch { notify('退出登录失败，请重试。'); }
      break;
    }
    case 'fit': if (relocating) map.panTo(relocating.coords); else if (picking === 'visits') fitRoute(); else showTrip(); break;
    case 'map-expand': if (relocating) finishRelocation(false); else setMapExpanded(!mapExpanded); break;
    case 'retry-map': {
      if (activeTiles) map.removeLayer(activeTiles);
      activeTiles = null;
      tileFallback = false;
      setTiles();
      break;
    }
    case 'zoom-in': map.zoomIn(); break;
    case 'zoom-out': map.zoomOut(); break;
    case 'day': dayIndex = Number(index); exploring = overview = false; showTrip(); break;
    case 'new-trip': showNewTrip(); break;
    case 'manage-trip': {
      const trip = currentTrip();
      showDialog(`<div class="dialog-top"><span class="eyebrow">管理计划</span>${closeButton()}</div>
        <h2 id="dialog-title">${safe(trip.name)}</h2>
        <div class="manage-cover"><small>${safe(trip.coverLabel)}</small><strong>${safe(trip.coverTitle || trip.name)}</strong>
        <span>${safe(trip.location)} · ${safe($('#cover-duration').textContent)}</span></div>
        <div class="dialog-actions"><button class="primary" data-action="edit-trip">${icon('pencil',15)} 编辑计划</button>
        <button class="secondary danger" data-action="delete-trip">删除计划</button></div>`);
      $('.manage-cover').style.backgroundImage = getComputedStyle($('.trip-cover')).backgroundImage;
      break;
    }
    case 'edit-trip': showEditTrip(); break;
    case 'delete-trip': showDeleteTrip(); break;
    case 'confirm-delete-trip': await deleteTrip(id); break;
    case 'explore': exploring = true; overview = false; showTrip(); break;
    case 'itinerary': exploring = overview = false; showTrip(); break;
    case 'overview':
      halfSheet();
      overview = true; exploring = false; overviewPlace = null;
      showTrip(); $('[data-action="overview"]').focus({ preventScroll: true });
      if (matchMedia('(max-width: 740px)').matches) $('.map-card').scrollIntoView({ block: 'start' });
      break;
    case 'close-overview-photos':
      overviewPlace = null; renderOverviewPhotos(); renderMap(); break;
    case 'album-map': {
      const place = buildOverview(days, anchors()).places.get(id);
      if (!place) break;
      dialog.close();
      overview = true; exploring = false; overviewPlace = id;
      halfSheet(); showTrip();
      map.setView([place.point.lat, place.point.lng], Math.max(14, map.getZoom()), {animate:false});
      $('.map-card').scrollIntoView({block:'nearest'});
      break;
    }
    case 'overview-photo': {
      const scope = control.closest('#travel-album') || control.closest('.photo-grid, .collage-grid');
      const byId = new Map(photos.map(p => [p.id,p]));
      const items = Array.from(scope.querySelectorAll('[data-action="overview-photo"]'), b => byId.get(b.dataset.id)).filter(Boolean);
      viewPhotos(items, id);
      break;
    }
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
      const result = scheduleDay(day().points, { ...dayAnchors(day(), anchors()), roadRoutes: day().roadRoutes });
      if (result.conflictIds) {
        const blocked = day().points.filter((p) => result.conflictIds.includes(p.id));
        showDialog(`<div class="dialog-top"><span class="eyebrow">每日行程</span>${closeButton()}</div><h2 id="dialog-title">未找到符合时段的路线</h2><p>原顺序和时间未修改。</p>${blocked.length ? `<p>以下点位在尝试的路线中无法安排：</p><ul>${blocked.map((p) => `<li>${safe(p.name)} · ${safe(timePreference(p))} · ${p.stayMinutes ?? defaultStay} 分钟</li>`).join('')}</ul>` : ''}<p class="muted">${result.endBlocked ? '部分安排无法在当天抵达终点。' : ''}可以扩大可游玩时段、缩短停留时间，或将部分景点移到其他日期。</p>`);
        break;
      }
      day().points = result.points;
      day().schedule = result.visits;
      day().routed = true;
      exploring = false;
      const saved = save(); showTrip();
      if (saved) notify('已按可游玩时段安排路线，列表中可查看预计时间');
      break;
    }
    case 'edit': editing = !editing; render(); $('.edit-button').focus(); break;
    case 'point': showPoint(id); break;
    case 'transport': showTransport(Number(index)); break;
    case 'road-route': await applyRoadRoute(Number(index), control.dataset.mode, control); break;
    case 'transit': await showTransit(Number(index), control); break;
    case 'road-reset': updateTransport(Number(index), null); break;
    case 'album': showAlbum(); break;
    case 'backup': showBackup(); break;
    case 'export-backup': exportTripBackup(); break;
    case 'export-trip-zip': await exportCurrentTripZip(control); break;
    case 'confirm-trip-zip': await importTripZip(control); break;
    case 'export-recovery': exportRecoveryBackup(); break;
    case 'confirm-import-backup': {
      if (!pendingBackup) break;
      try {
        backupTripState(localStorage, tripSnapshot(), 'before-import');
        const snapshot = saveTripState(localStorage, pendingBackup);
        queueTripStateSync(snapshot);
        pendingBackup = null;
        location.reload();
      } catch { notify('无法恢复备份，请检查浏览器存储空间。'); }
      break;
    }
    case 'close': dialog.close(); break;
    case 'visit': changeStatus(id, 'visited'); break;
    case 'skip': changeStatus(id, 'skipped'); break;
    case 'reset': changeStatus(id, 'planned'); break;
    case 'add': startPicking('visits'); break;
    case 'add-anchor': startPicking('anchor'); break;
    case 'manual': pickLocation(); break;
    case 'cancel-pick': finishPicking(); break;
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
        if (d.startId === id || d.endId === id) delete d.schedule;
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
      const ordered = movePoint(day().points, i, Number(offset));
      if (ordered !== day().points) { day().points = ordered; delete day().schedule; save(); render(); }
      break;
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
      delete source.schedule;
      const returnCandidate = currentTrip().custom && !p.placeId;
      if (returnCandidate) candidates().push(p);
      const persisted = save(); dialog.close(); render();
      if (persisted) notify('已移出行程', () => {
        if (returnCandidate) { const j = candidates().indexOf(p); if (j < 0) return; candidates().splice(j, 1); }
        source.points.splice(i, 0, p); if (save()) notify('已撤销'); render();
      });
      break;
    }
    case 'photo-remove': {
      const picture = photos.find((x) => x.id === id);
      try {
        await media.remove(p => p.id === id);
        photos = photos.filter((x) => x.id !== id);
        if (picture) URL.revokeObjectURL(picture.url);
        refreshPhotos(); notify('已移除照片，正在同步'); void syncMedia();
      } catch { notify('无法移除照片，请重试。'); }
      break;
    }
  }
});

document.addEventListener('submit', (e) => {
  const form = e.target;
  e.preventDefault();
  if (form.matches('.transit-confirm')) {
    if (!roadRequest) updateTransport(Number(form.dataset.index), { mode:'transit', minutes:form.querySelector('input').valueAsNumber });
  } else if (form.id === 'new-trip-form') {
    submitTrip(form);
  } else if (form.id === 'edit-trip-form') {
    updateTripPresentation(form);
  } else if (form.id === 'assign-point-form') {
    const p = getCandidate(form.dataset.id);
    const target = days[Number(new FormData(form).get('day'))];
    if (!p || !target) return;
    candidates().splice(candidates().indexOf(p), 1);
    target.points.push(p);
    target.routed = false;
    delete target.schedule;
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
      syncVisitPlace(days, point);
      if (original && (original.lat !== point.lat || original.lng !== point.lng)) {
        for (const d of days) if (d.startId === point.id || d.endId === point.id) delete d.schedule;
      }
      const saved = save(); dialog.close(); render();
      if (saved) notify(index < 0 ? '地点已添加，可设置为当天起点或终点' : '地点已更新');
      return;
    }
    const target = Number(fields.get('day'));
    const p = { id: uid(), note: '', status: 'planned', ...original, name, time: '', hours: fields.getAll('hours').map(Number), stayMinutes: Number(fields.get('stayMinutes')), category: fields.get('category').trim() || '自定义点位', lat: original?.placeId ? original.lat : Number(fields.get('lat')), lng: original?.placeId ? original.lng : Number(fields.get('lng')) };
    if (getCandidate(form.dataset.id)) {
      candidates()[candidates().indexOf(original)] = p;
      syncVisitPlace(days, p);
      tagFilter = '';
      const saved = save(); dialog.close(); render();
      if (saved) notify('候选点位已保存');
      return;
    }
    delete day().schedule;
    delete days[target].schedule;
    if (original && target === dayIndex) day().points[day().points.indexOf(original)] = p;
    else {
      if (original) day().points = day().points.filter((x) => x !== original);
      days[target].points.push(p);
      if (currentTrip().custom) days[target].routed = false;
    }
    if (!p.placeId) syncVisitPlace(days, p);
    const continuePicking = picking === 'visits' && target === dayIndex;
    dayIndex = target;
    const persisted = save(); dialog.close();
    if (continuePicking) render(); else showTrip();
    if (persisted) notify('点位已保存');
  }
});

function refreshPhotos() {
  if (overview && !world) { renderTripCollage(); renderOverviewPhotos(); renderMap(); }
  if (dialog.open && selectedId && $('#photo-grid')) renderJournalPhotos();
  else if (dialog.open && $('#travel-album')) renderAlbum();
}

document.addEventListener('change', async (e) => {
  if (e.target.id === 'trip-zip-input') { await previewTripZip(e.target); return; }
  if (e.target.id === 'backup-input') {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await prepareBackupImport(file);
    return;
  }
  if (e.target.dataset.endpoint) {
    const key = `${e.target.dataset.endpoint}Id`;
    const p = getAnchor(e.target.value);
    if (p) day()[key] = p.id; else delete day()[key];
    delete day().schedule;
    const saved = save(); render();
    if (!world && !exploring) fitRoute();
    document.querySelector(`[data-endpoint="${e.target.dataset.endpoint}"]`).focus({ preventScroll: true });
    if (saved) notify('当天起终点已更新');
    return;
  }
  if (e.target.id === 'trip-select') { selectTrip(e.target.value); return; }
  if (e.target.id === 'tag-filter') { tagFilter = e.target.value; render(); fitRoute(); $('#tag-filter').focus(); return; }
  const input = e.target;
  const location = input.id === 'overview-photo-input' && input.dataset.placeId === overviewPlace ? { placeId: overviewPlace }
    : input.id === 'photo-input' && selectedId ? { pointId: selectedId } : null;
  if (!location) return;
  const owner = tripId, files = [...input.files];
  if (!files.length) return;
  input.disabled = true;
  let added = 0;
  let rejectedFormat = false;
  for (const file of files) {
    if (file.size > 15 * 1024 * 1024) continue;
    if (!Object.hasOwn(trips, owner)) break;
    let blob;
    try { blob = await normalizeImage(file); } catch { rejectedFormat = true; continue; }
    const photo = { id: uid(), tripId: owner, ...location, name: file.name, blob };
    try { await media.add(photo); added++; }
    catch { /* Report the number actually saved. */ }
  }
  input.value = ''; input.disabled = false;
  if (added) { await loadMedia(); void syncMedia(); }
  notify(added === files.length ? `已保存 ${added} 张照片，正在同步` : rejectedFormat ? `已保存 ${added}/${files.length} 张。部分图片格式不支持或已损坏，请改用 JPG 或 PNG。` : `已保存 ${added}/${files.length} 张。请检查存储空间和单张 15 MB 限制。`);
});

dialog.addEventListener('click', (e) => { if (e.target === dialog) { const r = dialog.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close(); } });
dialog.addEventListener('close', () => { roadRequest?.abort(); $('#transit-results')?.replaceChildren(); if (dialog.contains(toast)) $('#app').append(toast); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || dialog.open || $('#viewer').open) return;
  if (relocating) finishRelocation(false);
  else if (picking) finishPicking();
  else if (mapExpanded) setMapExpanded(false);
});
function tripForMedia(item) {
  if (item.tripId && Object.hasOwn(trips, item.tripId)) return item.tripId;
  for (const [id, trip] of Object.entries(trips)) {
    const points = [...tripData[id].flatMap(d => d.points), ...(trip.anchors || []), ...(trip.candidates || [])];
    if (points.some(p => item.pointId ? p.id === item.pointId : placeIdOf(p) === item.placeId)) return id;
  }
  return null;
}

function showMediaStatus(text, detail = '') {
  mediaDetail = detail;
  const status = $('#media-status');
  status.textContent = text;
  status.title = detail;
}

document.addEventListener('error', event => {
  const photo = event.target instanceof HTMLImageElement && photos.find(p => p.url === event.target.src);
  if (!photo) return;
  brokenPhotoIds.add(photo.id);
  if (!mediaDetail) showMediaStatus('照片显示失败 · 点击重试', '这台设备无法显示部分照片。已同步的照片会重新下载；若仍失败，请用 JPG 或 PNG 测试。');
}, true);

const media = createMediaSync({ tripFor: tripForMedia, canDeleteTrip: id => !Object.hasOwn(trips, id) && getSyncView().status === 'synced', onChange: loadMedia, onStatus: (text, detail) => {
  if (!detail && text === '照片已同步' && brokenPhotoIds.size) showMediaStatus('照片显示失败 · 点击重试', '这台设备无法显示部分照片。点击可重新下载。');
  else showMediaStatus(text, detail);
}, getOwner: async () => (await getSession())?.user.id, client: supabase, cache: { readPhotos, removePhoto, removePhotos, writePhoto, writePhotos } });

async function loadMedia() {
  const items = await media.cached();
  const old = new Map(photos.map(p => [p.id, p]));
  photos = items.filter(p => p.blob && p.kind !== 'cover').map(p => {
    const previous = old.get(p.id);
    const key = `${p.blob.size}:${p.blob.type}:${p.cacheVersion || 0}`;
    const changed = previous?.cacheKey !== key;
    if (changed && previous) URL.revokeObjectURL(previous.url);
    if (changed) brokenPhotoIds.delete(p.id);
    const url = changed ? URL.createObjectURL(p.blob) : previous.url;
    old.delete(p.id);
    return { ...p, url, cacheKey: key };
  });
  for (const p of old.values()) { URL.revokeObjectURL(p.url); brokenPhotoIds.delete(p.id); }
  const covers = items.filter(p => p.blob && p.kind === 'cover');
  for (const [id, url] of coverURLs) {
    if (!covers.some(p => p.id === id)) { URL.revokeObjectURL(url); coverURLs.delete(id); }
  }
  for (const p of covers) if (!coverURLs.has(p.id)) coverURLs.set(p.id, URL.createObjectURL(p.blob));
  const trip = currentTrip();
  renderCover(trip);
  refreshPhotos();
}

let syncingMedia = false;
let syncMediaAgain = false;
async function syncMedia() {
  if (syncingMedia) { syncMediaAgain = true; return; }
  syncingMedia = true;
  try {
    // Migrate covers one at a time and retain the embedded fallback until upload succeeds.
    const staged = [];
    let coverFailed = false;
    for (const [id, trip] of Object.entries(trips)) {
      if (!isCoverImage(trip.coverImage)) continue;
      try {
        const data = trip.coverImage;
        const blob = await (await fetch(data)).blob();
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${id}:${data}`));
        const mediaId = 'cover-' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
        await media.add({ id: mediaId, tripId: id, kind: 'cover', name: 'cover.jpg', blob });
        staged.push({ id, trip, data, mediaId });
      } catch { coverFailed = true; }
    }
    await media.retry();
    if (coverFailed) $('#media-status').textContent = '封面待同步 · 点击重试';
    const synced = new Set((await media.cached()).filter(p => p.synced).map(p => p.id));
    if (getSyncView().status === 'conflict') return;
    const changes = [];
    for (const { id, trip, data, mediaId } of staged) {
      if (!synced.has(mediaId) || trips[id] !== trip || trip.coverImage !== data) continue;
      changes.push({ id, trip, data, previousId: trip.coverMediaId, prior: sampleStates[id] });
      trip.coverMediaId = mediaId;
      delete trip.coverImage;
      if (!trip.custom) {
        const prior = sampleStates[id] || {};
        const presentation = { ...prior.presentation, coverMediaId: mediaId };
        delete presentation.coverImage;
        sampleStates[id] = { ...prior, presentation };
      }
    }
    if (changes.length) {
      if (!save()) {
        for (const { id, trip, data, previousId, prior } of changes) {
          Object.assign(trip, { coverImage: data, coverMediaId: previousId });
          if (prior) sampleStates[id] = prior; else delete sampleStates[id];
        }
        $('#media-status').textContent = '封面待同步 · 点击重试';
      }
      await loadMedia();
    }
  } catch { $('#media-status').textContent = '照片待同步 · 点击重试'; }
  finally {
    syncingMedia = false;
    if (syncMediaAgain) { syncMediaAgain = false; void syncMedia(); }
  }
}

window.addEventListener('online', () => void syncMedia());
loadMedia().catch(() => {});

let lastTripSyncStatus;
subscribeSync((view) => {
  renderSyncStatus(view);
  if (view.status === 'synced' && lastTripSyncStatus !== 'synced') void syncMedia();
  lastTripSyncStatus = view.status;
  if (view.notice && view.notice !== lastSyncNotice) notify(view.notice);
  lastSyncNotice = view.notice;
});
if (getSyncView().status !== 'synced') void syncMedia();
showTrip();
