import { createMap, loadKakao } from './map.js';
import { DAYS, openStatus, fromSimple } from './hours.js';
import { encodeShare, decodeShare, shareLink } from './share.js';
import * as free from './free.js';
import * as kakao from './kakao.js';
import * as gweb from './google.js';

// ---------- 설정 ----------
const CATEGORIES = [
  ['전체', '🍽️'], ['한식', '🍚'], ['중식', '🥟'], ['일식', '🍣'], ['양식', '🍝'], ['분식', '🍢'], ['고기', '🥩'],
  ['카페', '☕'], ['술집', '🍺'], ['치킨', '🍗'], ['피자', '🍕'], ['아시안', '🍜'],
];
const EMOJI = { ...Object.fromEntries(CATEGORIES), 기타: '🍽️' };
const FLAGS = {
  great: { label: '정말 맛있음', color: '#e5322d', emoji: '😋' },
  again: { label: '또 오고 싶음', color: '#1e9e4a', emoji: '🔁' },
  meh: { label: '그저 그럼', color: '#f08c00', emoji: '😐' },
  never: { label: '절대 오지말것', color: '#222222', emoji: '🚫' },
  pricey: { label: '너무 비쌈', color: '#8a3ffc', emoji: '💸' },
  want: { label: '가보고 싶음', color: '#1f6feb', emoji: '👀' }, // 아직 안 가본 곳
};
// 이런 자리에 좋아요 (깃발과 따로, 여러 개 붙일 수 있음)
const TAGS = {
  date: { label: '콩쥬와 데이트', emoji: '💑', color: '#e0559b' },
  client: { label: '고객식사', emoji: '🤝', color: '#0f8b8d' },
};
const DEFAULT_CENTER = { lat: 37.5666, lng: 126.9784 }; // 위치 권한이 없을 때: 서울시청
const STORE_KEY = 'matzip.saved.v2';
const NICK_KEY = 'matzip.nick';
const MIN_TILE_ZOOM = 14.5;
const REFRESH_AFTER = 3 * 24 * 3600 * 1000; // 저장한 곳 정보는 3일마다 자동 갱신

// ---------- 상태 ----------
const state = {
  config: {},
  map: null,
  places: new Map(), // 불러온 식당 (구역 / 검색)
  loadedTiles: new Set(),
  pendingTiles: new Set(),
  search: null, // { q, ids }
  category: '전체',
  openOnly: false,
  quick: { walk10: false, parking: false, hot: false },
  tagFilter: new Set(), // 상황 태그 필터 // 빠른 필터
  sort: 'dist', // dist | popular | rating | mine
  picked: false, // '오늘 뭐 먹지'로 연 가게
  tab: 'nearby',
  flagFilter: null,
  saved: loadSaved(),
  shared: null, // { from, title, places }
  me: null,
  centeredOnMe: false,
  selectedId: null,
  markers: new Map(), // id -> { handle, html }
  meMarker: null,
  clearRoute: null,
  lastRoute: null, // { id, from, r } 상세를 다시 그려도 실제 경로 시간 유지
  hint: '',
  loadError: '',
  gFailed: new Set(), // 이번에 구글 조회를 못 한 가게 (한도 초과 등) → 다음에 앱 열면 다시 시도 // 식당 불러오기 실패 이유 (목록에 보여줌)
};

const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// 데이터 출처: 구글(서버 + 키) / 무료 OpenStreetMap(브라우저에서 직접) / 데모(서버)
const isFree = () => state.config.places === 'free';
const isGWeb = () => state.config.places === 'google' && state.config.googleWeb; // 서버 없이 브라우저에서 구글
const isKakao = () => state.config.places === 'kakao';
// 혼합: 식당 목록·검색은 카카오(무료), 가게를 누르면 그때만 구글에서 영업시간·평점
const isHybrid = () => state.config.places === 'hybrid';
const kakaoList = () => isKakao() || isHybrid();
const backend = {
  tiles: (keys) => (isHybrid() ? kakao.loadTiles(keys, state.config.tile) : isGWeb() ? gweb.loadTiles(keys, state.config.tile) : isKakao() ? kakao.loadTiles(keys, state.config.tile) : isFree() ? free.loadTiles(keys, state.config.tile) : api(`api/tiles?tiles=${keys.join(',')}`)),
  search: (q, at) => (isHybrid() ? kakao.search(q, at) : isGWeb() ? gweb.search(q, at) : isKakao() ? kakao.search(q, at) : isFree() ? free.search(q, at) : api(`api/search?q=${encodeURIComponent(q)}&at=${at.lat},${at.lng}`)),
  details: (id) => (isHybrid() && id.startsWith('kakao_') ? enrichKakao(id) : (isGWeb() || isHybrid()) && !/^(kakao|osm|demo)_/.test(id) ? gweb.details(id) : id.startsWith('kakao_') ? kakao.details(id, getPlace(id)) : id.startsWith('osm_') ? free.details(id) : api(`api/place?id=${encodeURIComponent(id)}`)),
  route: (from, to) => {
    if (['tmap', 'naver', 'demo'].includes(state.config.route)) return api(`api/route?from=${from.lat},${from.lng}&to=${to.lat},${to.lng}`);
    const d = haversine(from, to);
    return free.route(from, to, { walk: { minutes: walkMin(d), source: 'estimate' }, car: { minutes: carMin(d), source: 'estimate' } });
  },
};
const canRefresh = (id) => (id.startsWith('kakao_') ? kakaoList() : !id.startsWith('demo_') && (id.startsWith('osm_') || state.config.places === 'google'));
const api = async (url) => {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
  return data;
};

// ---------- 저장 (이 기기 브라우저) ----------
function loadSaved() {
  try {
    const v2 = JSON.parse(localStorage.getItem(STORE_KEY));
    if (v2) return v2;
  } catch { /* 무시 */ }
  return {};
}
const persist = () => localStorage.setItem(STORE_KEY, JSON.stringify(state.saved));

const FACT_FIELDS = ['googleChecked', 'name', 'category', 'typeLabel', 'address', 'fullAddress', 'phone', 'lat', 'lng', 'googleUrl', 'kakaoUrl', 'rating', 'ratingCount', 'price', 'hours', 'source', 'gParking'];
const pickFacts = (p) => Object.fromEntries(FACT_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));

function getPlace(id) {
  const s = state.saved[id];
  const p = state.places.get(id);
  const sh = state.shared?.places.find((x) => x.id === id);
  if (!s && !p && !sh) return null;
  const facts = { ...(sh && { id, name: sh.name, lat: sh.lat, lng: sh.lng, category: sh.category, address: sh.address }), ...(s && pickFacts(s)), ...(p && pickFacts(p)) };
  const visits = s?.visits || [];
  const scored = visits.filter((v) => v.score);
  const myScore = scored.length ? Math.round((scored.reduce((a, v) => a + v.score, 0) / scored.length) * 10) / 10 : 0;
  return { id, ...facts, flag: s?.flag || null, memo: s?.memo || '', manualHours: s?.manualHours || null, from: s?.from || '', friendMemo: s?.friendMemo || '', friendFlag: s?.friendFlag || null, visits, myScore, myParking: s?.myParking || null, tags: s?.tags || [] };
}
function upsertSaved(id, patch) {
  const base = getPlace(id);
  if (!base) return;
  const prev = state.saved[id] || { id, createdAt: Date.now(), refreshedAt: Date.now() };
  const next = { ...prev, ...pickFacts(base), ...patch, updatedAt: Date.now() };
  if (!next.flag && !next.memo?.trim() && !next.manualHours && !next.from && !next.visits?.length && !next.myParking && !next.tags?.length) delete state.saved[id];
  else state.saved[id] = next;
  persist();
}
// 새로 불러온 정보로 저장해둔 곳을 자동 업데이트 (영업시간, 주소, 전화 등)
function syncSavedFacts(place) {
  const s = state.saved[place.id];
  if (!s || !['google', 'osm', 'kakao'].includes(place.source)) return;
  Object.assign(s, pickFacts(place), { refreshedAt: Date.now() });
  persist();
}

const periodsOf = (p) => (p?.manualHours ? fromSimple(p.manualHours) : p?.hours?.periods || []);
const statusOf = (p) => {
  if (isHybrid() && p?.source === 'kakao' && !p.googleChecked && !p.manualHours && !p.hours) return { code: 'unknown', text: '눌러서 영업시간 보기', open: null };
  return openStatus(periodsOf(p));
};

// ---------- 카카오 가게 + 구글 영업시간 (혼합) ----------
// 한 번 찾은 구글 정보는 3일 동안 이 기기에 저장 → 같은 가게를 다시 눌러도 구글을 안 부름
const GCACHE_KEY = 'matzip.gcache';
const GCACHE_DAYS = 3;
const loadGCache = () => { try { return JSON.parse(localStorage.getItem(GCACHE_KEY)) || {}; } catch { return {}; } };
const gcache = loadGCache();
function saveGCache() {
  const ids = Object.keys(gcache);
  if (ids.length > 600) ids.sort((a, b) => gcache[a].at - gcache[b].at).slice(0, ids.length - 600).forEach((k) => delete gcache[k]);
  try { localStorage.setItem(GCACHE_KEY, JSON.stringify(gcache)); } catch { /* 공간 부족이면 저장 안 함 */ }
}
const googleFacts = (g) => g && { rating: g.rating, ratingCount: g.ratingCount, price: g.price, hours: g.hours, gParking: g.gParking, googleUrl: g.googleUrl, ...(g.phone && { phone: g.phone }) };
const withGoogle = (kp, hit) => ({ ...kp, ...(hit?.facts || {}), googleChecked: true, source: 'kakao' });
// 목록을 불러올 때: 예전에 찾아둔 정보가 있으면 구글 안 부르고 바로 붙임
// 3) 카카오로 바꾸기 전에 꽂은 깃발(구글 가게)을 같은 카카오 가게로 옮겨서 하나로 합침
function adoptOldSaved(kp) {
  if (!isHybrid() || state.saved[kp.id]) return;
  for (const s of Object.values(state.saved)) {
    if (/^(kakao|osm|demo)_/.test(s.id) || s.lat == null) continue;
    if (haversine(s, kp) > 80 || !gweb.sameName(s.name, kp.name)) continue;
    const oldId = s.id;
    state.saved[kp.id] = { ...s, id: kp.id, googleId: oldId, kakaoUrl: kp.kakaoUrl, googleChecked: true };
    delete state.saved[oldId];
    gcache[kp.id] ||= { gid: oldId, at: 0, facts: null }; // 다음 갱신 때 구글 가게를 이름 검색 없이 바로 조회
    saveGCache();
    persist();
    if (state.selectedId === oldId) state.selectedId = kp.id;
    return;
  }
}
// 카카오에서 받은 가게를 목록에 넣기 (저장해둔 구글 정보 붙이기 + 예전 깃발 합치기)
function ingest(raw) {
  const prev = state.places.get(raw.id);
  const p = isHybrid() ? (prev?.googleChecked ? prev : applyGCache(raw)) : raw;
  if (isHybrid()) adoptOldSaved(p);
  state.places.set(p.id, p);
  syncSavedFacts(p);
}

// 4) 화면 가운데(내 위치) 가까운 가게 몇 곳은 영업시간을 미리 가져옴 (하루 10곳까지)
const PREFETCH_PER_DAY = 10;
let prefetching = false;
async function prefetchNearby() {
  if (!isHybrid() || prefetching) return;
  const today = new Date().toLocaleDateString('sv');
  let u;
  try { u = JSON.parse(localStorage.getItem('matzip.gpre')) || {}; } catch { u = {}; }
  if (u.day !== today) u = { day: today, count: 0 };
  const left = PREFETCH_PER_DAY - u.count;
  if (left <= 0) return;
  const ref = refPoint();
  const b = state.map.getBounds();
  const todo = [...state.places.values()]
    .filter((p) => p.source === 'kakao' && !getPlace(p.id).googleChecked && !state.gFailed.has(p.id) && inBounds(p, b))
    .sort((a, c) => haversine(ref, a) - haversine(ref, c))
    .slice(0, left);
  if (!todo.length) return;
  prefetching = true;
  for (const p of todo) {
    try {
      u.count++;
      localStorage.setItem('matzip.gpre', JSON.stringify(u));
      const { place } = await enrichKakao(p.id);
      state.places.set(place.id, place);
      syncSavedFacts(place);
    } catch { break; }
  }
  prefetching = false;
  refresh();
}

function applyGCache(p) {
  const hit = gcache[p.id];
  return hit && Date.now() - hit.at < GCACHE_DAYS * 864e5 ? withGoogle(p, hit) : p;
}
async function enrichKakao(id) {
  const base = state.places.get(id) || getPlace(id);
  const hit = gcache[id];
  if (hit && Date.now() - hit.at < GCACHE_DAYS * 864e5) return { place: withGoogle(base, hit) };
  const g = await gweb.match(base, hit?.gid);
  gcache[id] = { gid: g?.id || hit?.gid || null, at: Date.now(), facts: googleFacts(g) };
  saveGCache();
  return { place: withGoogle(base, gcache[id]) };
}

// ---------- 거리 / 시간 ----------
function haversine(a, b) {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => (m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`);
const walkMin = (m) => Math.max(1, Math.round((m * 1.3) / 75));
// 시내(20km까지)는 시속 약 20km, 그 너머는 고속도로 기준 시속 약 70km로 예상
const carMin = (m) => Math.max(1, Math.round(m <= 20000 ? (m * 1.4) / 333 + 3 : (20000 * 1.4) / 333 + 3 + ((m - 20000) * 1.25) / 1170));
const fmtMin = (min) => (min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간${min % 60 ? ` ${min % 60}분` : ''}`);
const refPoint = () => state.me || state.map.getCenter();

function renderClock() {
  const n = new Date();
  $('#clock').textContent = `${n.getMonth() + 1}/${n.getDate()}(${DAYS[n.getDay()]}) ${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')} 기준 · ${APP_LABEL}`;
}

// ---------- 마커 ----------
function flagSvg(color, size = 1, friend = false) {
  const w = 30 * size, h = 38 * size;
  return `<svg class="flag-marker" width="${w}" height="${h}" viewBox="0 0 30 38"><rect x="4" y="2" width="3" height="34" rx="1.5" fill="#3a3a3a"/><path d="M7 3h20l-5 7.5 5 7.5H7z" fill="${color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round" ${friend ? 'stroke-dasharray="3 2"' : ''}/>${friend ? '<circle cx="24" cy="5" r="4.5" fill="#ffd60a" stroke="#fff" stroke-width="1.2"/>' : ''}<circle cx="5.5" cy="36" r="2" fill="#3a3a3a"/></svg>`;
}
const flagAnchor = (s) => [5.5 * s, 36 * s];
function dotHtml(p, selected) {
  const st = statusOf(p);
  return `<div class="dot st-${st.code} ${selected ? 'selected' : ''} ${isHot(p) ? 'hot' : ''}"><span class="dot-emoji">${EMOJI[p.category] || '🍽️'}</span><span class="dot-label">${esc(p.name)}</span></div>`;
}

// 🔥 핫플: 구글 평점이 높으면서 리뷰가 많이 쌓인 곳 (리뷰 수가 적으면 평점을 4.0 쪽으로 깎아서 계산)
const bayes = (p) => (p.rating ? (p.rating * p.ratingCount + 4.0 * 30) / (p.ratingCount + 30) : 0);
const popularity = (p) => bayes(p) * Math.log10((p.ratingCount || 0) + 10);
const isHot = (p) => !!p.rating && ((p.ratingCount >= 100 && p.rating >= 4.3) || (p.ratingCount >= 500 && p.rating >= 4.1));
// 🅿️ 주차: 내가 표시한 게 우선, 없으면 구글 정보
const hasParking = (p) => (p.myParking ? p.myParking === 'yes' : !!p.gParking?.length);

// 내 깃발 탭 위쪽 필터: 깃발 종류 또는 'tag:date' 같은 상황 표시
const passFlagFilter = (p) => {
  const f = state.flagFilter;
  if (!f) return true;
  return f.startsWith('tag:') ? (p.tags || []).includes(f.slice(4)) : p.flag === f;
};
// 지도 깃발 + 옆에 상황 표시(💑 🤝)
function savedMarkerHtml(s, sz) {
  const tags = (s.tags || []).filter((t) => TAGS[t]);
  const color = s.flag ? FLAGS[s.flag].color : TAGS[tags[0]]?.color || '#999';
  if (!tags.length) return flagSvg(color, sz);
  return `<div class="flag-wrap">${flagSvg(color, sz)}<span class="tag-pins">${tags.map((t) => `<i style="background:${TAGS[t].color}">${TAGS[t].emoji}</i>`).join('')}</span></div>`;
}

function matchesFilters(p) {
  if (state.category !== '전체' && p.category !== state.category) return false;
  if (state.openOnly && !statusOf(p).open) return false;
  if (state.quick.walk10 && walkMin(haversine(refPoint(), p)) > 10) return false;
  if (state.quick.parking && !hasParking(p)) return false;
  if (state.quick.hot && !isHot(p)) return false;
  for (const t of state.tagFilter) if (!p.tags?.includes(t)) return false;
  return true;
}
const SORTS = {
  dist: (a, b) => a.d - b.d,
  popular: (a, b) => popularity(b.p) - popularity(a.p) || a.d - b.d,
  rating: (a, b) => (b.p.rating || 0) - (a.p.rating || 0) || (b.p.ratingCount || 0) - (a.p.ratingCount || 0),
  mine: (a, b) => (b.p.myScore || 0) - (a.p.myScore || 0) || (b.p.visits.length - a.p.visits.length) || a.d - b.d,
};
const sortItems = (items) => items.sort(SORTS[state.sort] || SORTS.dist);

function inBounds(p, b) { return b && p.lat <= b.n && p.lat >= b.s && p.lng <= b.e && p.lng >= b.w; }

// 지도에 보여줄 마커 계산 → 바뀐 것만 다시 그림
function syncMarkers() {
  const want = new Map();
  const sel = state.selectedId;

  // 1) 식당 점 (검색 중이면 검색 결과만)
  const pool = state.search ? state.search.ids.map((id) => state.places.get(id)).filter(Boolean) : [...state.places.values()];
  for (const raw of pool) {
    const p = getPlace(raw.id);
    if (!matchesFilters(p)) continue;
    want.set(p.id, { html: dotHtml(p, p.id === sel), anchor: [13, 13], z: p.id === sel ? 300 : 10 });
  }
  // 2) 친구 리스트 (공유받은 탭)
  if (state.shared && state.tab === 'shared') {
    for (const sp of state.shared.places) {
      const s = sp.id === sel ? 1.35 : 1.05;
      want.set(sp.id, { html: flagSvg(FLAGS[sp.flag]?.color || '#999', s, true), anchor: flagAnchor(s), z: sp.id === sel ? 320 : 60 });
    }
  }
  // 3) 내 깃발 (항상 위에)
  for (const s of Object.values(state.saved)) {
    if (!s.flag && !s.tags?.length) continue;
    if (state.tab === 'saved' && !passFlagFilter(s)) continue;
    if (state.tab === 'shared' && want.has(s.id) && state.shared.places.some((x) => x.id === s.id)) continue;
    const sz = s.id === sel ? 1.35 : 1;
    want.set(s.id, { html: savedMarkerHtml(s, sz), anchor: flagAnchor(sz), z: s.id === sel ? 330 : 80 });
  }

  for (const [id, m] of state.markers) {
    if (!want.has(id)) { m.handle.remove(); state.markers.delete(id); }
  }
  for (const [id, w] of want) {
    const cur = state.markers.get(id);
    const key = w.html + w.z;
    if (cur && cur.key === key) continue;
    const p = getPlace(id);
    if (cur) { cur.handle.setContent(w.html, w.anchor); cur.handle.setZIndex(w.z); cur.key = key; continue; }
    const handle = state.map.addMarker({ lat: p.lat, lng: p.lng, html: w.html, anchor: w.anchor, zIndex: w.z, onClick: () => openDetail(id) });
    state.markers.set(id, { handle, key });
  }
}

function drawMe(accuracy) {
  if (!state.me) return;
  if (state.meMarker) state.meMarker.setPosition(state.me);
  else state.meMarker = state.map.addMarker({ ...state.me, html: '<div class="me-dot"></div>', anchor: [9, 9], zIndex: 500 });
  $('#locateBtn').classList.toggle('weak', accuracy > 150);
}

// ---------- 목록 ----------
function nearbyItems() {
  const ref = refPoint();
  let list;
  if (state.search) list = state.search.ids.map(getPlace).filter(Boolean);
  else {
    const b = state.map.getBounds();
    list = [...state.places.values()].filter((p) => inBounds(p, b)).map((p) => getPlace(p.id));
  }
  return sortItems(list.filter(matchesFilters).map((p) => ({ p, d: haversine(ref, p) })));
}
function savedItems() {
  const ref = refPoint();
  const items = Object.keys(state.saved)
    .map(getPlace)
    .filter((p) => passFlagFilter(p) && matchesFilters(p))
    .map((p) => ({ p, d: haversine(ref, p) }));
  return sortItems(items);
}
function sharedItems() {
  const ref = refPoint();
  return (state.shared?.places || []).map((sp) => ({ p: getPlace(sp.id), sp, d: haversine(ref, sp) })).sort((a, b) => a.d - b.d);
}

const priceText = (n) => (n ? '₩'.repeat(n) : '');

function itemHtml({ p, d, sp }) {
  const st = statusOf(p);
  const flag = p.flag ? FLAGS[p.flag] : null;
  const ff = sp?.flag ? FLAGS[sp.flag] : null;
  const icon = ff && !flag ? flagSvg(ff.color, 0.8, true) : flag || p.tags?.length ? savedMarkerHtml(p, 0.8) : `<span class="item-emoji">${EMOJI[p.category] || '🍽️'}</span>`;
  return `<li class="item" data-id="${esc(p.id)}">
    <div class="item-icon">${icon}</div>
    <div class="body">
      <div class="name">${esc(p.name)} <span class="cat">${esc(p.typeLabel || p.category || '')}</span>${isHot(p) ? '<span class="badge hot">🔥 핫플</span>' : ''}${hasParking(p) ? '<span class="badge park">🅿️</span>' : ''}${(p.tags || []).map((t) => (TAGS[t] ? `<span class="badge tag">${TAGS[t].emoji} ${TAGS[t].label}</span>` : '')).join('')}</div>
      <div class="meta">
        ${p.rating ? `<span class="rating">★ ${p.rating.toFixed(1)}<small> (${p.ratingCount})</small></span>` : ''}
        ${p.price ? `<span>${priceText(p.price)}</span>` : ''}
        <span class="status ${st.code}">${esc(st.text)}</span>
      </div>
      <div class="meta"><span>📍${fmtDist(d)}</span>${d < 5000 ? `<span>🚶${fmtMin(walkMin(d))}</span>` : ''}<span>🚗${fmtMin(carMin(d))}</span><small class="est">(예상)</small></div>
      ${sp ? `<div class="friend-line">👤 ${esc(state.shared.from)}${ff ? ` · <b style="color:${ff.color}">${ff.emoji} ${ff.label}</b>` : ''}${sp.score ? ` · ★${sp.score}` : ''}${(sp.tags || []).map((t) => ` · ${TAGS[t].emoji} ${TAGS[t].label}`).join('')}${sp.parking === 'yes' ? ' · 🅿️ 주차 가능' : sp.parking === 'no' ? ' · 주차 불가' : ''}${sp.memo ? ` — ${esc(sp.memo)}` : ''}</div>` : ''}
      ${flag ? `<div class="meta"><b style="color:${flag.color}">${flag.emoji} ${flag.label}</b>${p.from ? `<small>· 👤 ${esc(p.from)} 추천</small>` : ''}</div>` : ''}
      ${p.visits.length ? `<div class="meta"><span>🧾 ${p.visits.length}번 방문</span>${p.myScore ? `<span class="my-score">내 점수 ★${p.myScore}</span>` : ''}<small>최근 ${esc(p.visits[0].date.slice(5).replace('-', '/'))}</small></div>` : ''}
      ${p.memo ? `<div class="memo">📝 ${esc(p.memo)}</div>` : ''}
    </div>
  </li>`;
}

function renderList() {
  const list = $('#list');
  $('#savedCount').textContent = Object.keys(state.saved).length || '';
  $('#tabShared').hidden = !state.shared;
  if (state.shared) $('#tabShared').textContent = `🎁 ${state.shared.from}`;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  $('#flagFilter').hidden = state.tab !== 'saved';
  document.body.classList.toggle('tab-saved', state.tab === 'saved');
  $('#savedTools').hidden = state.tab !== 'saved';
  $('#sharedBanner').hidden = state.tab !== 'shared';
  $('#searchBanner').hidden = !(state.tab === 'nearby' && state.search);

  let items = [];
  let empty = '';
  if (state.tab === 'nearby') {
    items = nearbyItems();
    $('#nearbyCount').textContent = items.length || '';
    if (state.search) $('#searchBanner span').textContent = `‘${state.search.q}’ ${state.search.wide ? '전국 ' : ''}검색 결과 ${items.length}곳${state.search.wide ? ' · 가까운 순' : ''}`;
    empty = state.hint || (state.loadError && !items.length ? `😢 식당 정보를 불러오지 못했어요<br><small>${esc(state.loadError)}</small><br><button id="retryLoad" class="share-btn" style="margin-top:10px">다시 시도</button>` : '') || (state.pendingTiles.size ? '맛집을 불러오는 중... 🍽️' : '이 근처에 조건에 맞는 곳이 없어요.<br>카테고리를 바꾸거나 지도를 움직여 보세요.');
  } else if (state.tab === 'saved') {
    renderFlagFilter();
    items = savedItems();
    empty = '아직 깃발을 꽂은 곳이 없어요.<br>식당을 눌러 깃발을 꽂고 메모를 남겨보세요 🚩';
  } else {
    items = sharedItems();
    $('#sharedBanner .title').textContent = `${state.shared.from}님의 ${state.shared.title || '맛집 리스트'} · ${items.length}곳`;
    empty = '리스트가 비어 있어요';
  }
  const LIMIT = 200;
  list.innerHTML = items.length
    ? items.slice(0, LIMIT).map(itemHtml).join('') + (items.length > LIMIT ? `<li class="empty">가까운 ${LIMIT}곳만 보여요. 지도를 확대해 보세요.</li>` : '')
    : `<li class="empty">${empty}</li>`;
  $('#loading').hidden = !state.pendingTiles.size;
}

function renderFlagFilter() {
  const counts = {};
  Object.values(state.saved).forEach((s) => {
    if (s.flag) counts[s.flag] = (counts[s.flag] || 0) + 1;
    (s.tags || []).forEach((t) => (counts[`tag:${t}`] = (counts[`tag:${t}`] || 0) + 1));
  });
  // 상황 표시(데이트, 고객식사)를 앞쪽에: 누르면 그곳들만 가까운 순으로
  $('#flagFilter').innerHTML =
    `<button data-flag="" class="${!state.flagFilter ? 'active' : ''}">전체</button>` +
    Object.entries(TAGS).map(([k, t]) => `<button data-flag="tag:${k}" class="tagf ${state.flagFilter === `tag:${k}` ? 'active' : ''}" style="--c:${t.color}">${t.emoji} ${t.label} ${counts[`tag:${k}`] || 0}</button>`).join('') +
    Object.entries(FLAGS).map(([k, f]) => `<button data-flag="${k}" class="${state.flagFilter === k ? 'active' : ''}">${flagSvg(f.color, 0.5)} ${f.label} ${counts[k] || 0}</button>`).join('');
}

function refresh() { renderList(); syncMarkers(); }

// ---------- 구역별 식당 불러오기 ----------
let tileTimer;
function onMapIdle() {
  clearTimeout(tileTimer);
  tileTimer = setTimeout(loadVisibleTiles, 150);
  if (state.tab === 'nearby') renderList();
}
async function loadVisibleTiles() {
  const b = state.map.getBounds();
  if (!b) return;
  const { lat: TL, lng: TG } = state.config.tile;
  if (state.map.getZoom() < MIN_TILE_ZOOM) {
    state.hint = '🔍 지도를 조금 더 확대하면 주변 식당이 모두 보여요';
    return renderList();
  }
  const keys = [];
  for (let iy = Math.floor(b.s / TL); iy <= Math.floor(b.n / TL); iy++)
    for (let ix = Math.floor(b.w / TG); ix <= Math.floor(b.e / TG); ix++) keys.push(`${iy}:${ix}`);
  if (keys.length > 24) {
    state.hint = '🔍 지도를 조금 더 확대하면 주변 식당이 모두 보여요';
    return renderList();
  }
  state.hint = '';
  // 화면 가운데 구역부터
  const c = state.map.getCenter();
  const dist = (k) => { const [iy, ix] = k.split(':').map(Number); return Math.hypot((iy + 0.5) * TL - c.lat, (ix + 0.5) * TG - c.lng); };
  const missing = keys.filter((k) => !state.loadedTiles.has(k) && !state.pendingTiles.has(k)).sort((a, b2) => dist(a) - dist(b2));
  if (!missing.length) return renderList();
  for (let i = 0; i < missing.length; i += 8) {
    const batch = missing.slice(i, i + 8);
    batch.forEach((k) => state.pendingTiles.add(k));
    renderList();
    try {
      const data = await backend.tiles(batch);
      $('#modeNote').textContent = { demo: '⚠️ 데모 데이터', free: '무료 지도 데이터 (OpenStreetMap)', kakao: '카카오맵 데이터', google: '구글 지도 데이터 · 영업시간 자동' }[isHybrid() ? 'hybrid' : data.mode] || (isHybrid() ? '카카오 목록 · 누르면 구글 영업시간' : '');
      for (const [k, places] of Object.entries(data.tiles)) {
        state.loadedTiles.add(k);
        for (const raw of places) ingest(raw);
      }
      state.loadError = '';
      if (data.errors?.length) toast(data.errors[0]);
    } catch (e) {
      state.loadError = e.message;
    } finally {
      batch.forEach((k) => state.pendingTiles.delete(k));
    }
    refresh();
    prefetchNearby(); // 가운데 구역부터 오니 첫 구역이 오자마자 시작
  }
}

// ---------- 상세 ----------
async function openDetail(id, picked = false) {
  if (!picked && state.picked && state.selectedId !== id) state.picked = false;
  const place = getPlace(id);
  if (!place) return;
  state.selectedId = id;
  syncMarkers();
  state.map.setCenter(place);
  renderDetail(id);
  $('#detail').hidden = false;
  document.body.classList.add('detail-open');

  // 친구 리스트에서 처음 보는 곳이면 구글에서 최신 정보 가져오기
  const needGoogle = isHybrid() && id.startsWith('kakao_') && !place.googleChecked && !state.gFailed.has(id);
  if (needGoogle || (!state.places.has(id) && canRefresh(id))) {
    backend.details(id).then(({ place: p }) => {
      state.places.set(p.id, p);
      syncSavedFacts(p);
      if (state.selectedId === id) renderDetail(id);
      refresh();
    }).catch((e) => {
      if (needGoogle) {
        toast(e.message);
        state.gFailed.add(id);
        if (state.selectedId === id) renderDetail(id);
      }
    });
  }
  loadRoute(id);
}

async function loadRoute(id) {
  state.clearRoute?.();
  state.clearRoute = null;
  if (!state.me) return;
  const place = getPlace(id);
  try {
    const r = await backend.route(state.me, place);
    if (state.selectedId !== id) return;
    state.lastRoute = { id, r };
    const t = $('#travel');
    if (t) t.innerHTML = travelHtml(haversine(state.me, place), r.walk, r.car);
    // 걸어서 25분 이내면 도보 경로, 아니면 자동차 경로를 지도에 표시
    const show = r.walk.minutes <= 25 ? r.walk : r.car;
    if (show.path?.length) state.clearRoute = state.map.drawPath(show.path, show === r.walk ? '#12a150' : '#3d7bfd');
  } catch { /* 예상값 유지 */ }
}

const SRC = { tmap: 'TMAP', naver: '네이버', osrm: 'OSM', estimate: '예상' };
function travelHtml(dist, walk, car) {
  return `<div><small>직선거리</small><b>${fmtDist(dist)}</b></div>
    <div><small>🚶 도보 · ${SRC[walk.source]}</small><b>${fmtMin(walk.minutes)}</b>${walk.km ? `<small>${walk.km}km</small>` : ''}</div>
    <div><small>🚗 자동차 · ${SRC[car.source]}${car.source === 'tmap' ? ' 실시간' : ''}</small><b>${fmtMin(car.minutes)}</b>${car.km ? `<small>${car.km}km</small>` : ''}${car.source === 'osrm' ? '<small>교통 미반영</small>' : ''}</div>`;
}

function hoursTableHtml(p) {
  if (p.manualHours) return `<div class="hours-text"><div class="today">직접 입력: ${esc(simpleHoursText(p.manualHours))}</div></div>`;
  const lines = p.hours?.text;
  if (isHybrid() && p.source === 'kakao' && !p.googleChecked && !lines?.length && !p.manualHours) {
    return state.gFailed.has(p.id)
      ? `<div class="hint">오늘은 구글 조회 한도를 다 써서 영업시간을 못 가져왔어요. 내일 다시 눌러보세요. <a href="${esc(p.kakaoUrl)}" target="_blank" rel="noopener"><b>카카오맵에서 영업시간 보기 ›</b></a></div>`
      : '<div class="hint">⏳ 구글에서 영업시간·평점 가져오는 중…</div>';
  }
  if (!lines?.length && p.kakaoUrl && isHybrid()) return `<div class="hint">구글에 이 가게 영업시간이 없어요. <a href="${esc(p.kakaoUrl)}" target="_blank" rel="noopener"><b>카카오맵에서 영업시간 보기 ›</b></a><br>확인한 시간을 아래 '영업시간 직접 수정'에 넣어두면 그다음부터 영업 중인지 자동으로 알려드려요.</div>`;
  if (!lines?.length && p.kakaoUrl) return `<div class="hint">카카오 지도 API는 영업시간을 주지 않아요. <a href="${esc(p.kakaoUrl)}" target="_blank" rel="noopener"><b>카카오맵에서 영업시간 보기 ›</b></a><br>확인한 시간을 아래 '영업시간 직접 수정'에 넣어두면 그다음부터 영업 중인지 자동으로 알려드려요.</div>`;
  if (!lines?.length) return `<div class="hint">${p.rawHours ? `등록된 영업시간: ${esc(p.rawHours)}<br>` : ''}영업시간 정보가 없어요. 네이버지도에서 확인하고 아래에서 직접 입력할 수 있어요.</div>`;
  const today = DAYS[new Date().getDay()];
  return `<div class="hours-text">${lines.map((l) => `<div class="${l.startsWith(today) ? 'today' : ''}">${esc(l)}</div>`).join('')}</div>
    <div class="hint">${p.googleChecked ? '구글 지도 정보로 자동 업데이트돼요' : { google: '구글 지도 정보로 자동 업데이트돼요', osm: 'OpenStreetMap 정보로 자동 업데이트돼요' }[p.source] || '데모 데이터'}</div>`;
}
const todayStr = () => new Date().toLocaleDateString('sv'); // 2026-12-21
function parkingText(p) {
  const mine = p.myParking === 'yes' ? '<b>내가 확인: 주차 돼요</b>' : p.myParking === 'no' ? '<b>내가 확인: 주차 안 돼요</b>' : '';
  const g = p.gParking == null ? '' : p.gParking.length ? `구글: ${esc(p.gParking.join(', '))}` : '구글: 주차 불가';
  return [mine, g].filter(Boolean).join('<br>') || '<small style="color:var(--sub)">정보 없음 · 가봤다면 아래에서 표시해 두세요</small>';
}
function simpleHoursText(h) {
  let s = `${h.open}~${h.close}`;
  if (h.breakStart && h.breakEnd) s += ` (브레이크 ${h.breakStart}~${h.breakEnd})`;
  if (h.closedDays?.length) s += ` · 휴무 ${h.closedDays.map((d) => DAYS[d]).join(',')}`;
  return s;
}

function renderDetail(id) {
  const p = getPlace(id);
  if (!p) return closeDetail();
  const st = statusOf(p);
  const dist = state.me ? haversine(state.me, p) : null;
  const sp = state.shared?.places.find((x) => x.id === id);
  const ff = sp?.flag ? FLAGS[sp.flag] : p.friendFlag ? FLAGS[p.friendFlag] : null;
  const friendName = sp ? state.shared.from : p.from;
  const friendMemo = sp ? sp.memo : p.friendMemo;
  const mh = p.manualHours || { open: '', close: '', breakStart: '', breakEnd: '', closedDays: [] };
  const q = encodeURIComponent(`${p.name} ${p.address || ''}`.trim());
  const naverUrl = `https://map.naver.com/p/search/${q}`;
  const googleUrl = p.googleUrl || `https://www.google.com/maps/search/?api=1&query=${q}`;
  const tmapUrl = `tmap://route?goalname=${encodeURIComponent(p.name)}&goalx=${p.lng}&goaly=${p.lat}`;

  $('#detail').innerHTML = `
    <button class="close" id="closeDetail" aria-label="닫기">✕</button>
    <h2>${esc(p.name)}</h2>
    <div class="cat">${EMOJI[p.category] || ''} ${esc(p.typeLabel || p.category || '')}
      ${p.rating ? ` · <span class="rating">★ ${p.rating.toFixed(1)}</span> (${p.ratingCount})` : ''}${p.price ? ` · ${priceText(p.price)}` : ''}</div>

    ${friendName ? `<div class="friend-box">👤 <b>${esc(friendName)}</b>님 ${ff ? `<span style="color:${ff.color};font-weight:700">${ff.emoji} ${ff.label}</span>` : '추천'}${friendMemo ? `<div class="friend-memo">“${esc(friendMemo)}”</div>` : ''}</div>` : ''}

    <div class="status-big status ${st.code}">${esc(st.text)}</div>
    ${hoursTableHtml(p)}
    <div class="row"><span class="k">주소</span><span>${esc(p.fullAddress || p.address || '-')}</span></div>
    ${p.phone ? `<div class="row"><span class="k">전화</span><a href="tel:${esc(p.phone)}">${esc(p.phone)}</a></div>` : ''}
    <div class="row"><span class="k">주차</span><span>${parkingText(p)}</span></div>
    <div class="seg" id="parkSeg"><button data-park="yes" class="${p.myParking === 'yes' ? 'active' : ''}">🅿️ 주차 돼요</button><button data-park="no" class="${p.myParking === 'no' ? 'active' : ''}">🚫 주차 안 돼요</button></div>

    ${dist != null ? `<div class="travel" id="travel">${state.lastRoute?.id === id ? travelHtml(dist, state.lastRoute.r.walk, state.lastRoute.r.car) : travelHtml(dist, { minutes: walkMin(dist), source: 'estimate' }, { minutes: carMin(dist), source: 'estimate' })}</div>` : '<div class="hint">위치 권한을 허용하면 거리와 이동 시간을 보여드려요.</div>'}

    <div class="actions">
      <a href="${naverUrl}" target="_blank" rel="noopener" class="naver">N 네이버지도</a>
      ${p.kakaoUrl ? `<a href="${esc(p.kakaoUrl)}" target="_blank" rel="noopener" class="kakao">카카오맵</a>` : `<a href="${esc(googleUrl)}" target="_blank" rel="noopener">구글 지도</a>`}
      <a href="${tmapUrl}" class="primary">TMAP 길안내</a>
    </div>

    <h3>🚩 내 깃발</h3>
    <div class="flags">
      ${Object.entries(FLAGS).map(([k, f]) => `<button data-setflag="${k}" class="${p.flag === k ? 'active' : ''}" style="--c:${f.color}">${flagSvg(f.color, 0.6)} ${f.label}</button>`).join('')}
      ${p.flag ? '<button class="clear" data-setflag="">깃발 빼기</button>' : ''}
    </div>
    <div class="hint" style="margin-top:10px">＋ 깃발과 함께 표시 (둘 다 가능)</div>
    <div class="flags" id="tagSeg">${Object.entries(TAGS).map(([k, t]) => `<button data-tag="${k}" class="${p.tags.includes(k) ? 'active' : ''}" style="--c:${t.color}"><span class="tag-ico" style="background:${t.color}">${t.emoji}</span> ${t.label}${p.tags.includes(k) ? ' ✓' : ''}</button>`).join('')}</div>

    <h3>🧾 방문 기록 ${p.visits.length ? `<small style="font-weight:400;color:var(--sub)">${p.visits.length}번${p.myScore ? ` · 평균 ★${p.myScore}` : ''}</small>` : ''}</h3>
    <ul class="visits">${p.visits.map((v, i) => `<li><div class="v-body"><b>${esc(v.date.replace(/-/g, '.'))}</b> ${v.score ? `<span class="my-score">${'★'.repeat(v.score)}</span>` : ''}<br>${v.menu ? esc(v.menu) : '<small>메뉴 없음</small>'}${v.price ? ` <small>· 1인 ${Number(v.price).toLocaleString('ko-KR')}원</small>` : ''}</div><button class="v-del" data-delvisit="${i}" aria-label="삭제">✕</button></li>`).join('')}</ul>
    <div class="visit-form">
      <input type="date" id="vDate" value="${todayStr()}">
      <input type="text" id="vPrice" inputmode="numeric" placeholder="1인 가격(원)">
      <input type="text" id="vMenu" class="wide" maxlength="100" placeholder="먹은 메뉴 (예: 김치찌개, 제육)">
      <div class="stars wide" id="vStars"><small style="color:var(--sub);margin-right:6px">내 점수</small>${[1, 2, 3, 4, 5].map((n) => `<button data-star="${n}">★</button>`).join('')}</div>
      <button class="add" id="addVisit">+ 방문 기록 추가</button>
    </div>

    <h3>📝 방문 메모</h3>
    <textarea id="memo" maxlength="500" placeholder="예) 김치찌개 진짜 맛있음. 점심엔 웨이팅 20분. 주차 불가.">${esc(p.memo)}</textarea>
    <div class="memo-meta"><span id="memoSaved">${state.saved[id]?.updatedAt ? `마지막 저장 ${new Date(state.saved[id].updatedAt).toLocaleString('ko-KR')}` : '입력하면 자동 저장돼요'}</span><span id="memoLen">${p.memo.length}/500</span></div>

    <div class="actions"><button id="shareOne">📤 이 가게 친구에게 공유</button></div>

    <details class="manual" ${p.manualHours ? 'open' : ''}>
      <summary>🕒 영업시간 직접 수정 (정보가 틀릴 때)</summary>
      <div class="hours">
        <div class="line">영업 <input type="time" id="hOpen" value="${mh.open}"> ~ <input type="time" id="hClose" value="${mh.close}"></div>
        <div class="line">브레이크 <input type="time" id="hBs" value="${mh.breakStart || ''}"> ~ <input type="time" id="hBe" value="${mh.breakEnd || ''}"></div>
        <div class="line">휴무 <div class="days">${DAYS.map((d, i) => `<label><input type="checkbox" value="${i}" ${mh.closedDays?.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
        <div class="hint">입력하면 자동 정보 대신 이 시간이 쓰여요. 마감이 새벽이면 02:00처럼 입력.</div>
        ${p.manualHours ? '<button id="clearManual" class="link">직접 입력 지우고 자동 정보 쓰기</button>' : ''}
      </div>
    </details>`;

  $('#closeDetail').onclick = closeDetail;
  if (state.picked) {
    const again = document.createElement('div');
    again.className = 'actions';
    again.innerHTML = '<button id="pickAgain" class="primary">🎲 다른 데 다시 뽑기</button>';
    $('#detail .status-big').before(again);
    $('#pickAgain').onclick = pickRandom;
  }
  $('#tagSeg').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const cur = getPlace(id).tags;
    const k = b.dataset.tag;
    const tags = cur.includes(k) ? cur.filter((t) => t !== k) : [...cur, k];
    upsertSaved(id, { tags });
    toast(tags.includes(k) ? `${TAGS[k].emoji} '${TAGS[k].label}'에 좋은 곳으로 표시했어요` : `'${TAGS[k].label}' 표시를 뺐어요`);
    renderDetail(id);
    refresh();
  };
  $('#parkSeg').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    upsertSaved(id, { myParking: getPlace(id).myParking === b.dataset.park ? null : b.dataset.park });
    renderDetail(id);
    refresh();
  };
  let star = 0;
  $('#vStars').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    star = Number(b.dataset.star) === star ? 0 : Number(b.dataset.star);
    $('#vStars').querySelectorAll('button').forEach((x) => x.classList.toggle('on', Number(x.dataset.star) <= star));
  };
  $('#addVisit').onclick = () => {
    const v = { date: $('#vDate').value || todayStr(), menu: $('#vMenu').value.trim(), price: Number($('#vPrice').value.replace(/[^\d]/g, '')) || 0, score: star };
    const visits = [...getPlace(id).visits, v].sort((a, b) => b.date.localeCompare(a.date));
    upsertSaved(id, { visits });
    toast('🧾 방문 기록을 남겼어요');
    renderDetail(id);
    refresh();
  };
  $('#detail').querySelectorAll('[data-delvisit]').forEach((b) => (b.onclick = () => {
    if (!window.confirm('이 방문 기록을 지울까요?')) return;
    const visits = getPlace(id).visits.filter((_, i) => i !== Number(b.dataset.delvisit));
    upsertSaved(id, { visits });
    renderDetail(id);
    refresh();
  }));
  $('#detail').querySelectorAll('[data-setflag]').forEach((b) => (b.onclick = () => {
    const flag = b.dataset.setflag || null;
    const cur = getPlace(id);
    const next = cur.flag === flag ? null : flag;
    upsertSaved(id, { flag: next });
    toast(next ? `${FLAGS[next].emoji} '${FLAGS[next].label}' 깃발을 꽂았어요` : '깃발을 뺐어요');
    renderDetail(id);
    refresh();
  }));

  let timer;
  $('#memo').oninput = (e) => {
    $('#memoLen').textContent = `${e.target.value.length}/500`;
    clearTimeout(timer);
    timer = setTimeout(() => {
      upsertSaved(id, { memo: e.target.value });
      $('#memoSaved').textContent = '저장됨 ✓';
      renderList();
    }, 400);
  };

  $('#shareOne').onclick = () => doShare([getPlace(id)], p.name);

  const saveManual = () => {
    const h = {
      open: $('#hOpen').value, close: $('#hClose').value, breakStart: $('#hBs').value, breakEnd: $('#hBe').value,
      closedDays: [...$('#detail').querySelectorAll('.days input:checked')].map((i) => Number(i.value)),
    };
    upsertSaved(id, { manualHours: h.open && h.close ? h : null });
    const s = statusOf(getPlace(id));
    const el = $('#detail .status-big');
    el.className = `status-big status ${s.code}`;
    el.textContent = s.text;
    refresh();
  };
  $('#detail').querySelectorAll('.hours input').forEach((i) => (i.onchange = saveManual));
  const cm = $('#clearManual');
  if (cm) cm.onclick = () => { upsertSaved(id, { manualHours: null }); renderDetail(id); refresh(); };
}

function closeDetail() {
  state.picked = false;
  $('#detail').hidden = true;
  document.body.classList.remove('detail-open');
  state.selectedId = null;
  state.clearRoute?.();
  state.clearRoute = null;
  syncMarkers();
}

// ---------- 🎲 오늘 뭐 먹지 ----------
// 지금 영업 중이고 가까운 곳 중에서 랜덤. 핫플, '가보고 싶음', '정말 맛있음/또 오고 싶음'은 더 잘 뽑힘
async function pickRandom() {
  if (picking) return;
  const ref = refPoint();
  const pool = new Map();
  for (const { p } of nearbyItems()) pool.set(p.id, p);
  for (const p of savedItems().map((x) => x.p)) if (state.tagFilter.size || ['want', 'great', 'again'].includes(p.flag)) pool.set(p.id, p);
  const maxWalk = state.quick.walk10 ? 10 : 20;
  let cands = [...pool.values()].filter((p) => !['never', 'meh'].includes(p.flag) && statusOf(p).code !== 'closed' && statusOf(p).code !== 'break');
  const near = cands.filter((p) => walkMin(haversine(ref, p)) <= maxWalk);
  if (near.length) cands = near;
  if (state.selectedId && cands.length > 1) cands = cands.filter((p) => p.id !== state.selectedId);
  if (!cands.length) return toast('지금 고를 만한 곳이 없어요. 필터를 풀거나 지도를 움직여 보세요');
  // 영업시간을 모르는 곳(카카오)은 뽑은 뒤 확인하므로 비중을 깎지 않음
  const unchecked = (p) => isHybrid() && p.id.startsWith('kakao_') && !p.googleChecked && !state.gFailed.has(p.id);
  const weight = (p) => (statusOf(p).open || unchecked(p) ? 1 : 0.3) * (isHot(p) ? 3 : 1) * (p.flag === 'want' ? 3 : ['great', 'again'].includes(p.flag) ? 2.5 : 1);
  picking = true;
  try {
    for (let tries = 0; tries < 5 && cands.length; tries++) {
      let r = Math.random() * cands.reduce((a, p) => a + weight(p), 0);
      let pick = cands.find((p) => (r -= weight(p)) <= 0) || cands[cands.length - 1];
      if (unchecked(pick)) {
        toast(`🎲 ${pick.name} 영업시간 확인 중…`);
        try {
          const { place } = await enrichKakao(pick.id);
          state.places.set(place.id, place);
          syncSavedFacts(place);
          pick = getPlace(place.id);
        } catch { /* 한도 초과 등: 확인 못 해도 그대로 추천 */ }
        const code = statusOf(pick).code;
        // 닫았으면 다시 뽑기. 구글에 영업시간이 없는 곳도 처음 두 번은 다시 뽑아서 문 연 게 확실한 곳을 우선
        if (code === 'closed' || code === 'break' || (code === 'unknown' && tries < 2)) { cands = cands.filter((p) => p.id !== pick.id); continue; }
      }
      state.picked = true;
      openDetail(pick.id, true);
      refresh();
      toast(`🎲 오늘은 여기 어때요? ${isHot(pick) ? '🔥 ' : ''}${pick.name}`);
      return;
    }
    toast('지금 문 연 곳을 못 찾았어요. 지도를 움직여 다시 해보세요');
  } finally {
    picking = false;
  }
}
let picking = false;

// ---------- 검색 ----------
async function runSearch(q) {
  if (!q) return clearSearch();
  state.tab = 'nearby';
  if (sheetMode() === 'collapsed') setSheet('normal');
  $('#list').innerHTML = '<li class="empty">검색 중... 🔎</li>';
  try {
    const data = await backend.search(q, state.map.getCenter());
    data.places.forEach(ingest);
    state.search = { q, ids: data.places.map((p) => p.id), wide: !!data.wide };
    if (data.wide && data.places.length) {
      // 전국 검색이면 가장 가까운 지점 몇 곳으로 지도 이동 (전국이 다 보이게 축소하지 않음)
      const ref = refPoint();
      const nearest = [...data.places].sort((a, b) => haversine(ref, a) - haversine(ref, b)).slice(0, 3);
      state.map.fitBounds(nearest, mapPadding());
      toast(`근처 5km에 없어서 전국에서 찾았어요 · 가장 가까운 곳 ${fmtDist(haversine(ref, nearest[0]))}`);
    } else if (data.places.length) state.map.fitBounds(data.places, mapPadding());
  } catch (e) {
    toast(e.message);
  }
  refresh();
}
function clearSearch() {
  state.search = null;
  $('#q').value = '';
  refresh();
}
const mapPadding = () => (window.innerWidth >= 900 ? { top: 80, left: 420, right: 40, bottom: 40 } : { top: 150, left: 30, right: 30, bottom: window.innerHeight * 0.48 });

// ---------- 공유 ----------
function nickname() {
  let n = localStorage.getItem(NICK_KEY);
  if (!n) {
    n = (window.prompt('친구에게 보일 내 이름(닉네임)을 입력하세요', '') || '').trim().slice(0, 20) || '친구';
    localStorage.setItem(NICK_KEY, n);
  }
  return n;
}
async function doShare(places, title) {
  if (!places.length) return toast('공유할 깃발이 없어요');
  const from = nickname();
  const url = await encodeShare({ from, title, places });
  const r = await shareLink({ title: `${from}님의 맛집 리스트`, text: `🚩 ${from}님이 맛집 ${places.length}곳을 공유했어요`, url });
  if (r === 'copied') toast('링크를 복사했어요. 카톡에 붙여넣기 하세요 📋');
}
function shareSavedList() {
  const places = savedItems().map((x) => x.p).filter((p) => p.flag || p.memo || p.visits.length || p.myParking || p.tags.length);
  const f = state.flagFilter;
  const title = !f ? '맛집 리스트' : f.startsWith('tag:') ? `'${TAGS[f.slice(4)].label}' 리스트` : `'${FLAGS[f].label}' 리스트`;
  doShare(places, title);
}
function importShared() {
  let added = 0;
  for (const sp of state.shared.places) {
    if (state.saved[sp.id]) {
      Object.assign(state.saved[sp.id], { from: state.shared.from, friendMemo: sp.memo, friendFlag: sp.flag });
      if (sp.parking && !state.saved[sp.id].myParking) state.saved[sp.id].myParking = sp.parking;
      if (sp.tags?.length) state.saved[sp.id].tags = [...new Set([...(state.saved[sp.id].tags || []), ...sp.tags])];
      continue;
    }
    state.saved[sp.id] = {
      id: sp.id, ...pickFacts(getPlace(sp.id)), flag: sp.flag, memo: '', ...(sp.parking && { myParking: sp.parking }), ...(sp.tags?.length && { tags: sp.tags }), from: state.shared.from, friendMemo: sp.memo, friendFlag: sp.flag,
      createdAt: Date.now(), updatedAt: Date.now(), refreshedAt: 0,
    };
    added++;
  }
  persist();
  toast(`${added}곳을 내 리스트에 담았어요 🚩`);
  closeShared();
  state.tab = 'saved';
  refresh();
  refreshStaleSaved();
}
function closeShared() {
  state.shared = null;
  history.replaceState(null, '', location.pathname);
  if (state.tab === 'shared') state.tab = 'nearby';
  refresh();
}

// 저장한 곳 중 오래된 정보는 구글에서 다시 받아와 자동 업데이트
async function refreshStaleSaved() {
  const stale = Object.values(state.saved)
    .filter((s) => canRefresh(s.id) && Date.now() - (s.refreshedAt || 0) > REFRESH_AFTER && !state.places.has(s.id))
    .slice(0, isHybrid() ? 5 : 15);
  for (const s of stale) {
    try {
      const { place } = await backend.details(s.id);
      state.places.set(place.id, place);
      syncSavedFacts(place);
    } catch { break; }
  }
  if (stale.length) refresh();
}

// ---------- 내 위치 (휴대폰 GPS) ----------
function startLocation() {
  if (!navigator.geolocation) {
    toast('이 브라우저는 위치를 지원하지 않아요');
    return;
  }
  if (!window.isSecureContext) toast('휴대폰 위치는 https 주소에서만 동작해요');
  let last = null;
  navigator.geolocation.watchPosition(
    (pos) => {
      state.me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      drawMe(pos.coords.accuracy);
      if (!state.centeredOnMe) {
        state.centeredOnMe = true;
        if (!state.shared) state.map.setCenter(state.me, 16);
        if (pos.coords.accuracy > 150) toast(`위치 정확도가 낮아요 (±${Math.round(pos.coords.accuracy)}m). GPS를 켜주세요`);
      }
      // 30m 이상 움직였을 때만 목록 거리 갱신
      if (!last || haversine(last, state.me) > 30) { last = state.me; renderList(); }
    },
    (err) => {
      if (!state.centeredOnMe) {
        state.centeredOnMe = true;
        toast(err.code === 1 ? '위치 권한이 꺼져 있어요. 설정에서 허용해 주세요' : '위치를 찾지 못했어요');
      }
    },
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
  );
}

// ---------- 아래 목록 높이 ----------
const sheetMode = () => ($('#sheet').classList.contains('collapsed') ? 'collapsed' : $('#sheet').classList.contains('expanded') ? 'expanded' : 'normal');
function setSheet(mode) {
  const sh = $('#sheet');
  sh.classList.toggle('collapsed', mode === 'collapsed');
  sh.classList.toggle('expanded', mode === 'expanded');
  document.body.classList.toggle('sheet-collapsed', mode === 'collapsed');
  document.body.classList.toggle('sheet-expanded', mode === 'expanded');
  $('#sheetToggle').textContent = mode === 'collapsed' ? '▲ 목록 보기' : '▼ 지도 크게';
}

// ---------- 기타 UI ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function bindUI() {
  $('#chips').innerHTML = CATEGORIES.map(([c, e]) => `<button class="chip ${c === state.category ? 'active' : ''}" data-cat="${c}">${e} ${c}</button>`).join('');
  $('#chips').onclick = (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state.category = b.dataset.cat;
    document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    refresh();
  };
  $('#searchForm').onsubmit = (e) => { e.preventDefault(); $('#q').blur(); runSearch($('#q').value.trim()); };
  $('#clearSearch').onclick = clearSearch;
  $('#locateBtn').onclick = () => {
    if (state.me) state.map.setCenter(state.me, 16);
    else toast('위치를 찾는 중이에요. 위치 권한을 확인해 주세요');
  };
  document.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.tab = b.dataset.tab;
    if (sheetMode() === 'collapsed') setSheet('normal');
    if (state.tab === 'shared') state.map.fitBounds(state.shared.places, mapPadding());
    refresh();
  };
  $('#flagFilter').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.flagFilter = b.dataset.flag || null;
    refresh();
    $('#list').scrollTop = 0;
  };
  $('#shareList').onclick = shareSavedList;
  $('#importShared').onclick = importShared;
  $('#closeShared').onclick = closeShared;
  $('#quick').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const k = b.dataset.q;
    if (k.startsWith('tag:')) {
      const t = k.slice(4);
      if (state.tagFilter.has(t)) state.tagFilter.delete(t); else state.tagFilter.add(t);
      b.classList.toggle('active', state.tagFilter.has(t));
      return refresh();
    }
    if (k === 'open') state.openOnly = !state.openOnly;
    else state.quick[k] = !state.quick[k];
    if (k === 'walk10' && state.quick.walk10 && !state.me) toast('내 위치를 못 찾아서 지도 가운데 기준으로 계산해요');
    b.classList.toggle('active', k === 'open' ? state.openOnly : state.quick[k]);
    refresh();
  };
  $('#sort').onchange = (e) => { state.sort = e.target.value; renderList(); $('#list').scrollTop = 0; };
  $('#pickBtn').onclick = pickRandom;
  $('#list').onclick = (e) => {
    if (e.target.id === 'retryLoad') { state.loadError = ''; loadVisibleTiles(); return; }
    const li = e.target.closest('.item');
    if (li) openDetail(li.dataset.id);
  };
  // 아래 목록: 손잡이를 아래로 밀면 내려가서 지도가 크게, 위로 밀면 올라옴 (버튼으로도 가능)
  $('#sheetToggle').onclick = (e) => { e.stopPropagation(); setSheet(sheetMode() === 'collapsed' ? 'normal' : 'collapsed'); };
  let dragEndAt = 0;
  $('#sheetHandle').onclick = () => Date.now() - dragEndAt > 400 && setSheet({ collapsed: 'normal', normal: 'expanded', expanded: 'normal' }[sheetMode()]);
  // 손잡이를 잡고 끌면 목록이 손가락을 따라 움직이고, 놓으면 가까운 높이(내림/보통/크게)에 맞춰짐
  let startY = null, startH = 0, moved = false;
  const sh = $('#sheet');
  sh.addEventListener('touchstart', (e) => {
    if (window.innerWidth >= 900 || !e.target.closest('.sheet-top, .tabs')) { startY = null; return; }
    startY = e.touches[0].clientY;
    startH = sh.getBoundingClientRect().height;
    moved = false;
  }, { passive: true });
  sh.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    const dy = e.touches[0].clientY - startY;
    if (!moved && Math.abs(dy) < 8) return;
    moved = true;
    e.preventDefault();
    sh.style.transition = 'none';
    sh.style.height = `${Math.max(60, Math.min(window.innerHeight * 0.9, startH - dy))}px`;
  }, { passive: false });
  const endDrag = (e) => {
    if (startY == null) return;
    const dy = (e.changedTouches?.[0]?.clientY ?? startY) - startY;
    startY = null;
    if (!moved) return;
    dragEndAt = Date.now();
    sh.style.transition = '';
    sh.style.height = '';
    const order = ['collapsed', 'normal', 'expanded'];
    const cur = order.indexOf(sheetMode());
    // 조금만 밀어도(40px) 한 단계, 많이 밀면 두 단계
    const steps = Math.abs(dy) < 40 ? 0 : Math.abs(dy) > window.innerHeight * 0.35 ? 2 : 1;
    setSheet(order[Math.max(0, Math.min(2, cur + (dy > 0 ? -steps : steps)))]);
  };
  sh.addEventListener('touchend', endDrag);
  sh.addEventListener('touchcancel', endDrag);
  state.map.onIdle(() => {
    $('#map').classList.toggle('labels', state.map.getZoom() >= 17);
    onMapIdle();
  });
  // 1분마다 시계 / 영업상태 갱신
  setInterval(() => { renderClock(); refresh(); }, 60000);
}

// ---------- 자동 업데이트 ----------
// 앱을 열거나 다시 볼 때 서버 버전(version.txt)과 비교해서 다르면 새로 불러옴. 배포할 때 둘 다 올릴 것
const APP_VERSION = '2026-12-22.12'; // 자동 업데이트 확인용 (version.txt와 같게)
const APP_LABEL = '콩쥬 콩순 맛집 V1'; // 화면에 보이는 이름과 버전
async function checkUpdate() {
  try {
    const v = (await (await fetch(`version.txt?t=${Date.now()}`, { cache: 'no-store' })).text()).trim();
    if (!v || v === APP_VERSION || sessionStorage.getItem('matzip.reloaded') === v) return;
    sessionStorage.setItem('matzip.reloaded', v); // 무한 새로고침 방지
    location.reload();
  } catch { /* 인터넷 안 되면 그냥 사용 */ }
}
function startAutoUpdate() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
}

// ---------- 시작 ----------
(async function init() {
  startAutoUpdate();
  renderClock();
  // 서버가 없으면(GitHub Pages 등) 무료 모드
  state.config = await api('api/config').catch(() => ({ places: 'free', route: 'free', tile: { lat: 0.004, lng: 0.005 } }));
  // 카카오 JavaScript 키 (config.json, 웹에 공개해서 쓰는 키. 등록한 도메인에서만 동작)
  const site = await api('config.json').catch(() => ({}));
  // 구글 키(config.json)가 있으면 서버 없이 구글 지도 + 영업시간
  const webGoogleKey = state.config.googleMapsKey ? '' : site.googleMapsKey || '';
  const kakaoKey = state.config.places === 'google' || webGoogleKey ? '' : site.kakaoJsKey || '';
  state.map = await createMap($('#map'), { googleMapsKey: state.config.googleMapsKey || webGoogleKey, kakaoKey, center: DEFAULT_CENTER, mode: state.config.places });
  if (state.map.kind === 'google' && webGoogleKey) {
    state.config.places = 'google';
    state.config.googleWeb = true;
    gweb.setDailyLimit(site.googleDailyLimit);
    // 카카오 키도 있으면 혼합: 식당 목록은 카카오(무료), 영업시간만 구글
    if (site.kakaoJsKey) {
      try {
        await loadKakao(site.kakaoJsKey);
        state.config.places = 'hybrid';
        gweb.setDailyLimit(site.googleTapLimit || 30, '. 가게 목록과 검색은 계속 돼요', 'matzip.gtaps');
      } catch {
        toast('카카오 키를 확인해 주세요. 지금은 구글로만 불러와요');
      }
    }
  } else if (state.map.kind === 'kakao') state.config.places = 'kakao';
  else if (kakaoKey || webGoogleKey) toast('지도를 불러오지 못했어요. 키와 허용 도메인을 확인해 주세요');
  window.gm_authFailure = () => toast('구글 키 인증 실패: 키의 허용 웹사이트와 API 사용 설정을 확인해 주세요');
  if (state.map.kind === 'demo') $('#modeNote').textContent = '⚠️ 데모 데이터';
  // 구글 키가 있는데 지도를 못 띄웠으면 OSM 지도 위에 구글 데이터를 올리지 않도록 무료 모드로
  if (state.map.kind !== 'google' && state.config.places === 'google') state.config.places = 'free';

  if (location.hash.includes('s=')) {
    try {
      state.shared = await decodeShare(location.hash);
      state.tab = 'shared';
      state.centeredOnMe = true; // 친구 리스트를 먼저 보여줌
      if (state.shared.places.length) state.map.fitBounds(state.shared.places, mapPadding());
    } catch (e) {
      toast('공유 링크를 읽지 못했어요');
    }
  }
  bindUI();
  refresh();
  startLocation();
  refreshStaleSaved();
})();
