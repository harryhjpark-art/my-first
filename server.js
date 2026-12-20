// 맛집 지도 서버: 정적 파일 제공 + 네이버 API 중계 (의존성 없음)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;

const { NCP_KEY_ID = '', NCP_KEY = '', NAVER_SEARCH_ID = '', NAVER_SEARCH_SECRET = '' } = process.env;
const hasSearch = Boolean(NAVER_SEARCH_ID && NAVER_SEARCH_SECRET);
const hasNcp = Boolean(NCP_KEY_ID && NCP_KEY);
const NCP_BASE = 'https://maps.apigw.ntruss.com';

// ---------- 공통 유틸 ----------
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function cleanText(s = '') {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

// 걷기/차 예상 시간 (API 없을 때). 직선거리에 우회 계수를 곱해 추정
function estimateWalk(meters) {
  const road = meters * 1.3;
  return { minutes: Math.max(1, Math.round(road / 75)), km: +(road / 1000).toFixed(2), source: 'estimate' };
}
function estimateCar(meters) {
  const road = meters * 1.4;
  return { minutes: Math.max(1, Math.round(road / 333 + 3)), km: +(road / 1000).toFixed(2), source: 'estimate' };
}

async function fetchJson(url, headers) {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${await res.text().catch(() => '')}`.slice(0, 300));
  return res.json();
}

const ncpHeaders = () => ({ 'x-ncp-apigw-api-key-id': NCP_KEY_ID, 'x-ncp-apigw-api-key': NCP_KEY });

// ---------- 네이버 API ----------
async function reverseGeocode(lat, lng) {
  const url = `${NCP_BASE}/map-reversegeocode/v2/gc?coords=${lng},${lat}&orders=admcode,legalcode&output=json`;
  const data = await fetchJson(url, ncpHeaders());
  const region = data.results?.[0]?.region;
  if (!region) return '';
  return [region.area2?.name, region.area3?.name].filter(Boolean).join(' ');
}

async function naverLocal(query, sort) {
  const url = `https://openapi.naver.com/v1/search/local.json?query=${encodeURIComponent(query)}&display=5&start=1&sort=${sort}`;
  const data = await fetchJson(url, {
    'X-Naver-Client-Id': NAVER_SEARCH_ID,
    'X-Naver-Client-Secret': NAVER_SEARCH_SECRET,
  });
  return (data.items || []).map((it) => ({
    name: cleanText(it.title),
    category: cleanText(it.category),
    address: it.address,
    roadAddress: it.roadAddress,
    phone: it.telephone,
    link: it.link,
    // 2023년 이후 mapx/mapy는 WGS84 * 1e7
    lng: Number(it.mapx) / 1e7,
    lat: Number(it.mapy) / 1e7,
  }));
}

async function searchReal({ lat, lng, category, q }) {
  let area = '';
  if (hasNcp) area = await reverseGeocode(lat, lng).catch(() => '');
  const dong = area.split(' ').pop() || '';
  const keyword = q || (category && category !== '전체' ? category : '');

  // 네이버 지역검색은 한 번에 최대 5개 → 여러 질의를 합쳐 결과를 늘림
  const queries = q
    ? [`${dong} ${q}`.trim(), `${area} ${q}`.trim(), q]
    : [`${dong} ${keyword} 맛집`, `${area} ${keyword} 맛집`, `${dong} ${keyword || '음식점'}`];
  const unique = [...new Set(queries.map((s) => s.replace(/\s+/g, ' ').trim()))];

  const jobs = unique.flatMap((qq) => [naverLocal(qq, 'random'), naverLocal(qq, 'comment')]);
  const settled = await Promise.allSettled(jobs);
  const errors = settled.filter((s) => s.status === 'rejected').map((s) => s.reason.message);
  if (errors.length === settled.length) throw new Error(errors[0]);

  const map = new Map();
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const p of s.value) {
      const id = `${p.name}|${p.roadAddress || p.address}`;
      if (!map.has(id)) map.set(id, { id, ...p, hours: null });
    }
  }
  let list = [...map.values()].map((p) => ({ ...p, distance: Math.round(haversine(lat, lng, p.lat, p.lng)) }));
  // 동네 이름을 몰라 엉뚱한 지역이 섞이면 가까운 곳만 남김
  const near = list.filter((p) => p.distance <= 5000);
  if (near.length >= 3) list = near;
  list.sort((a, b) => a.distance - b.distance);
  return { area, items: list };
}

// ---------- 데모 데이터 (키 없을 때) ----------
const MOCK = {
  한식: ['할머니순두부', '진미 백반', '대감집 갈비', '고향 칼국수', '봉평 메밀막국수'],
  중식: ['홍콩반점 골목점', '진진 짜장', '마라공방', '북경 오리'],
  일식: ['스시 하루', '라멘 이치방', '돈카츠 연구소', '우동 키노야'],
  양식: ['파스타 포레스트', '브루클린 버거', '트라토리아 로사', '스테이크 하우스 13'],
  분식: ['엄마손 떡볶이', '김밥 천사', '튀김 공방'],
  고기: ['한우 명가', '삼겹 1번지', '숯불 닭갈비'],
  카페: ['카페 온도', '블루보틀 스타일 로스터리', '디저트 상점'],
  술집: ['동네 이자카야', '포차 우리집', '와인 바 노을'],
  치킨: ['바삭 치킨', '옛날 통닭'],
  피자: ['나폴리 화덕피자', '시카고 딥디쉬'],
  아시안: ['쌀국수 하노이', '방콕 키친', '인도 커리 하우스'],
};
const MOCK_HOURS = [
  { open: '11:00', close: '21:00', breakStart: '15:00', breakEnd: '17:00', closedDays: [1] },
  { open: '10:30', close: '22:00', breakStart: '', breakEnd: '', closedDays: [] },
  { open: '17:00', close: '02:00', breakStart: '', breakEnd: '', closedDays: [0] },
  { open: '08:00', close: '20:00', breakStart: '', breakEnd: '', closedDays: [] },
  { open: '11:30', close: '14:30', breakStart: '', breakEnd: '', closedDays: [0, 6] },
  { open: '12:00', close: '23:00', breakStart: '', breakEnd: '', closedDays: [2] },
];

function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function searchMock({ lat, lng, category, q }) {
  const rnd = seeded(Math.round(lat * 1000) * 7919 + Math.round(lng * 1000));
  let entries = Object.entries(MOCK).flatMap(([cat, names]) => names.map((name) => ({ cat, name })));
  if (category && category !== '전체') entries = entries.filter((e) => e.cat === category);
  if (q) entries = entries.filter((e) => e.name.includes(q) || e.cat.includes(q));
  const items = entries.map(({ cat, name }, i) => {
    const r = 120 + rnd() * 1800;
    const t = rnd() * Math.PI * 2;
    const pLat = lat + (r * Math.cos(t)) / 111320;
    const pLng = lng + (r * Math.sin(t)) / (111320 * Math.cos((lat * Math.PI) / 180));
    return {
      id: `${name}|데모로 ${i + 1}`,
      name,
      category: `음식점>${cat}`,
      address: `데모동 ${100 + i}-${i + 3}`,
      roadAddress: `데모로 ${i + 1}길 ${10 + i}`,
      phone: `02-${1000 + i * 37}-${2000 + i * 11}`,
      link: '',
      lat: pLat,
      lng: pLng,
      hours: MOCK_HOURS[i % MOCK_HOURS.length],
      distance: Math.round(haversine(lat, lng, pLat, pLng)),
    };
  });
  items.sort((a, b) => a.distance - b.distance);
  return { area: '데모 지역', items };
}

async function route(from, to) {
  const d = haversine(from.lat, from.lng, to.lat, to.lng);
  const result = { walk: estimateWalk(d), car: estimateCar(d) };
  if (hasNcp) {
    try {
      const url = `${NCP_BASE}/map-direction/v1/driving?start=${from.lng},${from.lat}&goal=${to.lng},${to.lat}&option=traoptimal`;
      const data = await fetchJson(url, ncpHeaders());
      const s = data.route?.traoptimal?.[0]?.summary;
      if (s) result.car = { minutes: Math.max(1, Math.round(s.duration / 60000)), km: +(s.distance / 1000).toFixed(2), source: 'naver' };
    } catch (e) {
      result.carError = e.message;
    }
  }
  return result;
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function parseLatLng(s) {
  const [lat, lng] = String(s || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/config') {
      return sendJson(res, 200, { ncpKeyId: NCP_KEY_ID, search: hasSearch ? 'naver' : 'demo', route: hasNcp ? 'naver' : 'estimate' });
    }
    if (url.pathname === '/api/search') {
      const center = parseLatLng(url.searchParams.get('at'));
      if (!center) return sendJson(res, 400, { error: 'at=lat,lng 가 필요합니다' });
      const args = { ...center, category: url.searchParams.get('category') || '전체', q: (url.searchParams.get('q') || '').trim() };
      const data = hasSearch ? await searchReal(args) : searchMock(args);
      return sendJson(res, 200, { mode: hasSearch ? 'naver' : 'demo', ...data });
    }
    if (url.pathname === '/api/route') {
      const from = parseLatLng(url.searchParams.get('from'));
      const to = parseLatLng(url.searchParams.get('to'));
      if (!from || !to) return sendJson(res, 400, { error: 'from, to 가 필요합니다' });
      return sendJson(res, 200, await route(from, to));
    }

    // 정적 파일
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'forbidden' });
    const body = await readFile(file).catch(() => null);
    if (!body) return sendJson(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    console.error(e);
    sendJson(res, 502, { error: `네이버 API 오류: ${e.message}` });
  }
});

server.listen(PORT, () => {
  console.log(`🍜 맛집 지도: http://localhost:${PORT}`);
  console.log(`   지도: ${NCP_KEY_ID ? '네이버 지도' : '데모 지도 (NCP_KEY_ID 없음)'}`);
  console.log(`   검색: ${hasSearch ? '네이버 지역검색' : '데모 데이터 (NAVER_SEARCH_ID/SECRET 없음)'}`);
  console.log(`   차량 시간: ${hasNcp ? '네이버 Directions 5' : '거리 기반 추정'}`);
});
