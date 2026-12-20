// 무료 모드: 키 없이 OpenStreetMap 데이터로 동작 (서버 없이 브라우저에서 직접 호출)
//  - 식당 / 영업시간: Overpass API (OpenStreetMap)
//  - 도보 / 자동차 시간: OSRM (routing.openstreetmap.de, 교통상황 미반영)
import { parseOsmHours } from './hours.js';
import { categoryOf } from './category.js';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const AMENITY = '^(restaurant|cafe|fast_food|bar|pub|food_court|ice_cream|biergarten)$';

async function overpass(query) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`데이터 서버 응답 ${res.status}${res.status === 429 ? ' (요청이 많아 잠시 후 다시)' : ''}`);
      const text = await res.text();
      if (!text.trimStart().startsWith('{')) throw new Error('데이터 서버가 오류를 돌려줌');
      return JSON.parse(text).elements || [];
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`무료 데이터 서버(OpenStreetMap)가 응답하지 않아요: ${lastErr?.name === 'TimeoutError' ? '응답 시간 초과' : lastErr?.message === 'Failed to fetch' || lastErr?.message === 'Load failed' ? '접속 거부' : lastErr?.message || ''}`);
}

function addressOf(t) {
  if (t['addr:full']) return t['addr:full'];
  const parts = [t['addr:city'], t['addr:district'], t['addr:street'], t['addr:housenumber']].filter(Boolean);
  return parts.join(' ');
}

const AMENITY_TYPE = { cafe: 'cafe', bar: 'bar', pub: 'pub', biergarten: 'bar', ice_cream: 'ice_cream', fast_food: 'fast_food' };
const AMENITY_LABEL = { restaurant: '음식점', cafe: '카페', fast_food: '패스트푸드', bar: '술집', pub: '펍', food_court: '푸드코트', ice_cream: '아이스크림', biergarten: '맥주집' };

export function normalizeOsm(el) {
  const t = el.tags || {};
  const name = t['name:ko'] || t.name;
  if (!name) return null;
  const cuisine = (t.cuisine || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (lat == null || lng == null) return null;
  const hours = parseOsmHours(t.opening_hours);
  return {
    id: `osm_${el.type}_${el.id}`,
    name,
    category: categoryOf(AMENITY_TYPE[t.amenity] || '', cuisine, name),
    typeLabel: AMENITY_LABEL[t.amenity] || '',
    address: addressOf(t),
    fullAddress: addressOf(t),
    phone: t.phone || t['contact:phone'] || '',
    lat, lng,
    rating: null, ratingCount: 0, price: null,
    googleUrl: '',
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    hours,
    rawHours: hours ? '' : t.opening_hours || '',
    source: 'osm',
    fetchedAt: Date.now(),
  };
}

// 여러 구역을 한 번에: 구역들을 감싸는 영역을 한 번 조회한 뒤 구역별로 나눔
export async function loadTiles(keys, { lat: TL, lng: TG }) {
  const cells = keys.map((k) => { const [iy, ix] = k.split(':').map(Number); return { k, s: iy * TL, n: (iy + 1) * TL, w: ix * TG, e: (ix + 1) * TG }; });
  const s = Math.min(...cells.map((c) => c.s)), n = Math.max(...cells.map((c) => c.n));
  const w = Math.min(...cells.map((c) => c.w)), e = Math.max(...cells.map((c) => c.e));
  const q = `[out:json][timeout:25];nwr["amenity"~"${AMENITY}"]["name"](${s},${w},${n},${e});out center tags;`;
  const places = (await overpass(q)).map(normalizeOsm).filter(Boolean);
  const tiles = Object.fromEntries(cells.map((c) => [c.k, []]));
  for (const p of places) {
    const c = cells.find((c) => p.lat >= c.s && p.lat < c.n && p.lng >= c.w && p.lng < c.e);
    if (c) tiles[c.k].push(p);
  }
  return { mode: 'free', tiles, errors: [] };
}

const escRe = (s) => s.replace(/[\\^$.*+?()[\]{}|"]/g, '\\$&');
export async function search(q, at) {
  const re = escRe(q);
  const around = `around:3000,${at.lat},${at.lng}`;
  const query = `[out:json][timeout:25];(nwr["amenity"~"${AMENITY}"]["name"~"${re}",i](${around});nwr["amenity"~"${AMENITY}"]["cuisine"~"${re}",i](${around}););out center tags 60;`;
  const places = (await overpass(query)).map(normalizeOsm).filter(Boolean);
  return { mode: 'free', places };
}

export async function details(id) {
  const m = /^osm_(node|way|relation)_(\d+)$/.exec(id);
  if (!m) throw new Error('지원하지 않는 id');
  const [el] = await overpass(`[out:json][timeout:15];${m[1]}(${m[2]});out center tags;`);
  const place = el && normalizeOsm(el);
  if (!place) throw new Error('가게를 찾지 못했어요');
  return { place };
}

async function osrm(kind, from, to) {
  const base = kind === 'walk' ? 'https://routing.openstreetmap.de/routed-foot/route/v1/foot' : 'https://routing.openstreetmap.de/routed-car/route/v1/driving';
  const res = await fetch(`${base}/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`);
  if (!res.ok) throw new Error(`경로 서버 ${res.status}`);
  const r = (await res.json()).routes?.[0];
  if (!r) throw new Error('경로 없음');
  return { minutes: Math.max(1, Math.round(r.duration / 60)), km: +(r.distance / 1000).toFixed(2), source: 'osrm', path: r.geometry.coordinates.map(([x, y]) => [y, x]) };
}

export async function route(from, to, estimate) {
  const out = { ...estimate, errors: [] };
  await Promise.all([
    osrm('walk', from, to).then((r) => (out.walk = r)).catch((e) => out.errors.push(e.message)),
    osrm('car', from, to).then((r) => (out.car = r)).catch((e) => out.errors.push(e.message)),
  ]);
  return out;
}
