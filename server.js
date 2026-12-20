// 맛집 지도 서버: 정적 파일 + 구글 Places / TMAP API 중계 (의존성 없음)
// 비밀 키를 브라우저에 노출하지 않으려고 API 호출은 모두 서버에서 합니다.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromGooglePeriods, fromSimple } from './public/hours.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const env = process.env;
const GOOGLE_MAPS_KEY = env.GOOGLE_MAPS_KEY || ''; // 브라우저용 (Maps JavaScript API)
const GOOGLE_PLACES_KEY = env.GOOGLE_PLACES_KEY || GOOGLE_MAPS_KEY; // 서버용 (Places API (New))
const TMAP_APP_KEY = env.TMAP_APP_KEY || '';
const NCP_KEY_ID = env.NCP_KEY_ID || '';
const NCP_KEY = env.NCP_KEY || '';
const DAILY_LIMIT = Number(env.GOOGLE_DAILY_LIMIT) || 300; // 예상치 못한 요금 방지

const hasPlaces = Boolean(GOOGLE_PLACES_KEY);
const hasTmap = Boolean(TMAP_APP_KEY);
const hasNcp = Boolean(NCP_KEY_ID && NCP_KEY);

// 지도를 고정 격자(약 440m × 440m)로 나눠서 구역 단위로 식당을 불러옵니다
export const TILE_LAT = 0.004;
export const TILE_LNG = 0.005;

// ---------- 유틸 ----------
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
const estimateWalk = (m) => ({ minutes: Math.max(1, Math.round((m * 1.3) / 75)), km: +((m * 1.3) / 1000).toFixed(2), source: 'estimate' });
const estimateCar = (m) => ({ minutes: Math.max(1, Math.round((m * 1.4) / 333 + 3)), km: +((m * 1.4) / 1000).toFixed(2), source: 'estimate' });

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fetchJson(url, init = {}) {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    let msg = text.slice(0, 200);
    try { const j = JSON.parse(text); msg = j.error?.message || j.errorMessage || msg; } catch { /* 텍스트 그대로 */ }
    throw new ApiError(502, `${new URL(url).host.split('.')[0]} 오류 (${res.status}): ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

// 짧은 메모리 캐시 (같은 구역을 연달아 부를 때 중복 호출 방지)
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = await fn();
  cache.set(key, { value, until: Date.now() + ttlMs });
  if (cache.size > 2000) cache.delete(cache.keys().next().value);
  return value;
}

// 구글 호출 횟수 제한
const usage = { day: '', count: 0 };
function spendGoogle(n = 1) {
  const today = new Date().toISOString().slice(0, 10);
  if (usage.day !== today) Object.assign(usage, { day: today, count: 0 });
  if (usage.count + n > DAILY_LIMIT) throw new ApiError(429, `오늘 구글 API 호출 한도(${DAILY_LIMIT}회)를 다 썼어요. .env의 GOOGLE_DAILY_LIMIT 로 조절할 수 있습니다.`);
  usage.count += n;
}

// ---------- 카테고리 분류 ----------
const TYPE_CAT = [
  [/korean_barbecue|barbecue|steak|meat/, '고기'],
  [/korean/, '한식'],
  [/chinese|dim_sum|hot_pot/, '중식'],
  [/japanese|sushi|ramen|izakaya/, '일식'],
  [/pizza/, '피자'],
  [/chicken/, '치킨'],
  [/thai|vietnamese|indian|indonesian|asian|malaysian|filipino|halal|middle_eastern|turkish/, '아시안'],
  [/italian|french|american|hamburger|spanish|mexican|greek|mediterranean|brunch|western|european|fine_dining|bistro|sandwich/, '양식'],
  [/cafe|coffee|bakery|dessert|tea|ice_cream|juice|donut|confectionery/, '카페'],
  [/bar|pub|wine|night_club|brewery|beer|cocktail/, '술집'],
];
const NAME_CAT = [
  [/치킨|통닭|닭강정/, '치킨'],
  [/피자/, '피자'],
  [/떡볶이|김밥|분식|순대|튀김|라볶이/, '분식'],
  [/고기|갈비|삼겹|한우|정육|곱창|막창|양꼬치|족발|보쌈|숯불|불고기|소고기|돼지/, '고기'],
  [/카페|커피|베이커리|빵|디저트|케이크|coffee|cafe/i, '카페'],
  [/포차|주점|이자카야|호프|맥주|와인|바$|펍|술/, '술집'],
  [/스시|초밥|라멘|돈카츠|돈까스|우동|소바|오마카세|이자카야|덮밥|규동/, '일식'],
  [/짜장|짬뽕|중화|마라|반점|딤섬|양장피|훠궈/, '중식'],
  [/쌀국수|팟타이|커리|카레|인도|태국|베트남|타코/, '아시안'],
  [/파스타|스테이크|버거|브런치|레스토랑|비스트로|샐러드/, '양식'],
  [/국밥|찌개|백반|한정식|냉면|국수|칼국수|해장|설렁탕|곰탕|감자탕|비빔밥|순두부|한식|쌈밥|죽/, '한식'],
];
function categoryOf(primaryType = '', types = [], name = '') {
  for (const [re, cat] of NAME_CAT) if (re.test(name)) return cat;
  for (const t of [primaryType, ...types]) for (const [re, cat] of TYPE_CAT) if (re.test(t)) return cat;
  return '기타';
}

// ---------- 구글 Places (New) ----------
const PLACE_FIELDS = ['id', 'displayName', 'formattedAddress', 'shortFormattedAddress', 'location', 'primaryType', 'primaryTypeDisplayName', 'types', 'regularOpeningHours', 'nationalPhoneNumber', 'rating', 'userRatingCount', 'priceLevel', 'googleMapsUri', 'businessStatus'];
const PRICE = { PRICE_LEVEL_FREE: 0, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };

function normalizeGoogle(p) {
  const name = p.displayName?.text || '';
  return {
    id: p.id,
    name,
    category: categoryOf(p.primaryType, p.types, name),
    typeLabel: p.primaryTypeDisplayName?.text || '',
    address: p.shortFormattedAddress || p.formattedAddress || '',
    fullAddress: p.formattedAddress || '',
    phone: p.nationalPhoneNumber || '',
    lat: p.location?.latitude,
    lng: p.location?.longitude,
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount ?? 0,
    price: PRICE[p.priceLevel] ?? null,
    googleUrl: p.googleMapsUri || '',
    hours: p.regularOpeningHours
      ? { periods: fromGooglePeriods(p.regularOpeningHours.periods), text: p.regularOpeningHours.weekdayDescriptions || [] }
      : null,
    closedPermanently: p.businessStatus === 'CLOSED_PERMANENTLY',
    source: 'google',
    fetchedAt: Date.now(),
  };
}

async function googlePost(endpoint, body) {
  spendGoogle();
  const data = await fetchJson(`https://places.googleapis.com/v1/places:${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': GOOGLE_PLACES_KEY,
      'X-Goog-FieldMask': [...PLACE_FIELDS.map((f) => `places.${f}`), ...(endpoint === 'searchText' ? ['nextPageToken'] : [])].join(','),
    },
    body: JSON.stringify({ languageCode: 'ko', regionCode: 'KR', ...body }),
  });
  return { places: (data.places || []).map(normalizeGoogle).filter((p) => !p.closedPermanently), next: data.nextPageToken };
}

function circleFor(b) {
  const lat = (b.s + b.n) / 2, lng = (b.w + b.e) / 2;
  return { center: { latitude: lat, longitude: lng }, radius: Math.ceil(haversine(lat, lng, b.n, b.e)) + 5 };
}
const inside = (p, b) => p.lat >= b.s && p.lat < b.n && p.lng >= b.w && p.lng < b.e;

async function nearbyIn(b) {
  const { places } = await googlePost('searchNearby', {
    includedTypes: ['restaurant', 'cafe', 'bar', 'bakery'],
    maxResultCount: 20,
    rankPreference: 'DISTANCE',
    locationRestriction: { circle: circleFor(b) },
  });
  return places;
}

async function tileGoogle(b) {
  let places = await nearbyIn(b);
  // 한 번에 최대 20개라서, 꽉 차면 4등분해서 다시 불러옴 (식당 밀집 지역)
  if (places.length >= 20) {
    const mLat = (b.s + b.n) / 2, mLng = (b.w + b.e) / 2;
    const subs = [
      { s: b.s, n: mLat, w: b.w, e: mLng }, { s: b.s, n: mLat, w: mLng, e: b.e },
      { s: mLat, n: b.n, w: b.w, e: mLng }, { s: mLat, n: b.n, w: mLng, e: b.e },
    ];
    const more = await Promise.all(subs.map(nearbyIn));
    places = places.concat(...more);
  }
  const byId = new Map();
  for (const p of places) if (inside(p, b)) byId.set(p.id, p);
  return [...byId.values()];
}

async function searchGoogle(q, at) {
  const body = { textQuery: q, pageSize: 20, locationBias: { circle: { center: { latitude: at.lat, longitude: at.lng }, radius: 3000 } } };
  const first = await googlePost('searchText', body);
  let places = first.places;
  if (first.next) {
    const second = await googlePost('searchText', { ...body, pageToken: first.next }).catch(() => ({ places: [] }));
    places = places.concat(second.places);
  }
  return places;
}

async function detailsGoogle(id) {
  spendGoogle();
  const data = await fetchJson(`https://places.googleapis.com/v1/places/${encodeURIComponent(id)}?languageCode=ko&regionCode=KR`, {
    headers: { 'X-Goog-Api-Key': GOOGLE_PLACES_KEY, 'X-Goog-FieldMask': PLACE_FIELDS.join(',') },
  });
  return normalizeGoogle(data);
}

// ---------- 데모 데이터 (구글 키 없을 때) ----------
const MOCK_NAMES = {
  한식: ['할머니순두부', '진미 백반', '고향 칼국수', '봉평 메밀막국수', '종로 국밥', '엄마 김치찌개'],
  중식: ['홍콩반점 골목점', '진진 짜장', '마라공방', '북경 오리'],
  일식: ['스시 하루', '라멘 이치방', '돈카츠 연구소', '우동 키노야'],
  양식: ['파스타 포레스트', '브루클린 버거', '트라토리아 로사', '스테이크 하우스 13'],
  분식: ['엄마손 떡볶이', '김밥 천사', '튀김 공방'],
  고기: ['한우 명가', '삼겹 1번지', '숯불 닭갈비', '왕갈비집'],
  카페: ['카페 온도', '로스터리 해변', '디저트 상점', '베이커리 밀'],
  술집: ['동네 이자카야', '포차 우리집', '와인 바 노을'],
  치킨: ['바삭 치킨', '옛날 통닭'],
  피자: ['나폴리 화덕피자', '시카고 딥디쉬'],
  아시안: ['쌀국수 하노이', '방콕 키친', '인도 커리 하우스'],
};
const MOCK_POOL = Object.entries(MOCK_NAMES).flatMap(([cat, names]) => names.map((name) => ({ cat, name })));
const MOCK_HOURS = [
  { open: '11:00', close: '21:00', breakStart: '15:00', breakEnd: '17:00', closedDays: [1] },
  { open: '10:30', close: '22:00', closedDays: [] },
  { open: '17:00', close: '02:00', closedDays: [0] },
  { open: '08:00', close: '20:00', closedDays: [] },
  { open: '11:30', close: '14:30', closedDays: [0, 6] },
  { open: '12:00', close: '23:00', closedDays: [2] },
  null,
];
const DAYNAME = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function tileMock(iy, ix, b) {
  const rnd = seeded(iy * 92821 + ix * 68917);
  const n = 4 + Math.floor(rnd() * 6);
  return Array.from({ length: n }, (_, i) => {
    const pick = MOCK_POOL[Math.floor(rnd() * MOCK_POOL.length)];
    const h = MOCK_HOURS[Math.floor(rnd() * MOCK_HOURS.length)];
    const order = [1, 2, 3, 4, 5, 6, 0];
    return {
      id: `demo_${iy}_${ix}_${i}`,
      name: pick.name,
      category: pick.cat,
      typeLabel: pick.cat,
      address: `데모로 ${Math.abs(iy % 100)}길 ${i + 1}`,
      fullAddress: `데모시 데모구 데모로 ${Math.abs(iy % 100)}길 ${i + 1}`,
      phone: `02-${1000 + Math.floor(rnd() * 8999)}-${1000 + Math.floor(rnd() * 8999)}`,
      lat: b.s + rnd() * (b.n - b.s),
      lng: b.w + rnd() * (b.e - b.w),
      rating: +(3.4 + rnd() * 1.5).toFixed(1),
      ratingCount: Math.floor(rnd() * 900),
      price: 1 + Math.floor(rnd() * 3),
      googleUrl: '',
      hours: h ? {
        periods: fromSimple(h),
        text: order.map((d) => `${DAYNAME[d]}: ${h.closedDays?.includes(d) ? '휴무일' : `${h.open}~${h.close}${h.breakStart ? ` (브레이크 ${h.breakStart}~${h.breakEnd})` : ''}`}`),
      } : null,
      source: 'demo',
      fetchedAt: Date.now(),
    };
  });
}

// ---------- 구역(타일) ----------
function tileBounds(iy, ix) {
  return { s: iy * TILE_LAT, n: (iy + 1) * TILE_LAT, w: ix * TILE_LNG, e: (ix + 1) * TILE_LNG };
}
async function getTile(iy, ix) {
  const b = tileBounds(iy, ix);
  if (!hasPlaces) return tileMock(iy, ix, b);
  return cached(`tile:${iy}:${ix}`, 30 * 60 * 1000, () => tileGoogle(b));
}

// ---------- 이동 시간: TMAP (도보 + 실시간 자동차) ----------
function tmapPath(features = []) {
  const out = [];
  for (const f of features) if (f.geometry?.type === 'LineString') for (const [x, y] of f.geometry.coordinates) out.push([y, x]);
  return out;
}
async function tmap(kind, from, to) {
  const url = kind === 'walk' ? 'https://apis.openapi.sk.com/tmap/routes/pedestrian?version=1&format=json' : 'https://apis.openapi.sk.com/tmap/routes?version=1&format=json';
  const body = {
    startX: String(from.lng), startY: String(from.lat), endX: String(to.lng), endY: String(to.lat),
    reqCoordType: 'WGS84GEO', resCoordType: 'WGS84GEO', searchOption: '0',
    ...(kind === 'walk' ? { startName: encodeURIComponent('출발'), endName: encodeURIComponent('도착') } : { trafficInfo: 'N' }),
  };
  const data = await fetchJson(url, { method: 'POST', headers: { appKey: TMAP_APP_KEY, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) });
  const props = data.features?.[0]?.properties;
  if (!props?.totalTime) throw new Error('TMAP 응답에 시간 정보 없음');
  return { minutes: Math.max(1, Math.round(props.totalTime / 60)), km: +(props.totalDistance / 1000).toFixed(2), source: 'tmap', path: tmapPath(data.features) };
}
async function naverCar(from, to) {
  const url = `https://maps.apigw.ntruss.com/map-direction/v1/driving?start=${from.lng},${from.lat}&goal=${to.lng},${to.lat}&option=traoptimal`;
  const data = await fetchJson(url, { headers: { 'x-ncp-apigw-api-key-id': NCP_KEY_ID, 'x-ncp-apigw-api-key': NCP_KEY } });
  const r = data.route?.traoptimal?.[0];
  if (!r) throw new Error('네이버 경로 없음');
  return { minutes: Math.max(1, Math.round(r.summary.duration / 60000)), km: +(r.summary.distance / 1000).toFixed(2), source: 'naver', path: r.path.map(([x, y]) => [y, x]) };
}
async function route(from, to) {
  const d = haversine(from.lat, from.lng, to.lat, to.lng);
  const out = { walk: estimateWalk(d), car: estimateCar(d), errors: [] };
  const tasks = [];
  if (hasTmap && d < 20000) tasks.push(tmap('walk', from, to).then((r) => (out.walk = r)).catch((e) => out.errors.push(`도보: ${e.message}`)));
  if (hasTmap) tasks.push(tmap('car', from, to).then((r) => (out.car = r)).catch((e) => out.errors.push(`자동차: ${e.message}`)));
  else if (hasNcp) tasks.push(naverCar(from, to).then((r) => (out.car = r)).catch((e) => out.errors.push(`자동차: ${e.message}`)));
  await Promise.all(tasks);
  return out;
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon' };

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function parseLatLng(s) {
  const [lat, lng] = String(s || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const q = url.searchParams;
  try {
    if (url.pathname === '/api/config') {
      return sendJson(res, 200, {
        googleMapsKey: GOOGLE_MAPS_KEY,
        places: hasPlaces ? 'google' : 'demo',
        route: hasTmap ? 'tmap' : hasNcp ? 'naver' : 'estimate',
        tile: { lat: TILE_LAT, lng: TILE_LNG },
      });
    }
    if (url.pathname === '/api/tiles') {
      // tiles=iy:ix,iy:ix (최대 16개)
      const keys = (q.get('tiles') || '').split(',').filter((k) => /^-?\d+:-?\d+$/.test(k)).slice(0, 16);
      const results = await Promise.allSettled(keys.map((k) => getTile(...k.split(':').map(Number))));
      const tiles = {};
      const errors = [];
      results.forEach((r, i) => (r.status === 'fulfilled' ? (tiles[keys[i]] = r.value) : errors.push(r.reason.message)));
      if (!Object.keys(tiles).length && errors.length) throw new ApiError(errors[0].includes('한도') ? 429 : 502, errors[0]);
      return sendJson(res, 200, { mode: hasPlaces ? 'google' : 'demo', tiles, errors });
    }
    if (url.pathname === '/api/search') {
      const at = parseLatLng(q.get('at'));
      const text = (q.get('q') || '').trim().slice(0, 100);
      if (!at || !text) return sendJson(res, 400, { error: 'q, at 이 필요합니다' });
      let places;
      if (hasPlaces) places = await cached(`search:${text}:${at.lat.toFixed(3)},${at.lng.toFixed(3)}`, 10 * 60 * 1000, () => searchGoogle(text, at));
      else {
        const iy = Math.floor(at.lat / TILE_LAT), ix = Math.floor(at.lng / TILE_LNG);
        places = [];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) places.push(...tileMock(iy + dy, ix + dx, tileBounds(iy + dy, ix + dx)));
        places = places.filter((p) => p.name.includes(text) || p.category.includes(text));
      }
      return sendJson(res, 200, { mode: hasPlaces ? 'google' : 'demo', places });
    }
    if (url.pathname === '/api/place') {
      const id = q.get('id') || '';
      if (!/^[\w-]{10,300}$/.test(id) || id.startsWith('demo_')) return sendJson(res, 400, { error: 'id 형식 오류' });
      if (!hasPlaces) return sendJson(res, 400, { error: '구글 키가 없습니다' });
      return sendJson(res, 200, { place: await cached(`place:${id}`, 30 * 60 * 1000, () => detailsGoogle(id)) });
    }
    if (url.pathname === '/api/route') {
      const from = parseLatLng(q.get('from'));
      const to = parseLatLng(q.get('to'));
      if (!from || !to) return sendJson(res, 400, { error: 'from, to 가 필요합니다' });
      return sendJson(res, 200, await route(from, to));
    }

    // 정적 파일
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: 'forbidden' });
    const body = await readFile(file).catch(() => null);
    if (!body) return sendJson(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch (e) {
    console.error(e.message);
    sendJson(res, e.status || 500, { error: e.message });
  }
});

server.listen(PORT, () => {
  console.log(`🍜 맛집 지도: http://localhost:${PORT}`);
  console.log(`   지도: ${GOOGLE_MAPS_KEY ? '구글 지도' : '데모 지도 (GOOGLE_MAPS_KEY 없음)'}`);
  console.log(`   식당/영업시간: ${hasPlaces ? `구글 Places (하루 최대 ${DAILY_LIMIT}회)` : '데모 데이터'}`);
  console.log(`   이동 시간: ${hasTmap ? 'TMAP (도보 + 자동차)' : hasNcp ? '자동차만 네이버, 도보는 추정' : '거리 기반 추정 (TMAP_APP_KEY 없음)'}`);
});
