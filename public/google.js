// 구글 모드 (서버 없이 브라우저에서): Maps JavaScript API의 Place 기능으로
// 주변 식당 + 영업시간 + 평점을 가져옵니다. 앱을 열 때마다 구글에서 새로 받아오므로
// 영업시간이 바뀌면 바로 반영됩니다. (구글 약관상 구글 지도 위에서만 씁니다)
import { fromGooglePeriods } from './hours.js';
import { categoryOf } from './category.js';

const FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'primaryType', 'primaryTypeDisplayName', 'types', 'regularOpeningHours', 'nationalPhoneNumber', 'rating', 'userRatingCount', 'priceLevel', 'googleMapsURI', 'businessStatus', 'parkingOptions'];
const PRICE = { FREE: 0, INEXPENSIVE: 1, MODERATE: 2, EXPENSIVE: 3, VERY_EXPENSIVE: 4 };

let lib;
const places = async () => (lib ||= await window.google.maps.importLibrary('places'));

// 요금 보호: 이 기기에서 하루에 부르는 횟수 제한 (구글 콘솔 할당량도 꼭 같이 설정)
let dailyLimit = 200;
let limitNote = '';
let countKey = 'matzip.gcalls';
// 혼합 모드는 '가게 누르기' 횟수를 따로 셈 (예전 구글 목록 불러오기 횟수와 섞이지 않게)
export function setDailyLimit(n, note = '', key = 'matzip.gcalls') { if (n > 0) dailyLimit = n; limitNote = note; countKey = key; }
function spend() {
  const today = new Date().toLocaleDateString('sv');
  let u;
  try { u = JSON.parse(localStorage.getItem(countKey)) || {}; } catch { u = {}; }
  if (u.day !== today) u = { day: today, count: 0 };
  if (u.count >= dailyLimit) throw new Error(`오늘 구글 조회 한도(${dailyLimit}회)를 다 썼어요. 내일 다시 돼요${limitNote}`);
  u.count++;
  try { localStorage.setItem(countKey, JSON.stringify(u)); } catch { /* 저장 못 해도 진행 */ }
}

// LatLng(메서드) 또는 {lat, lng}(값) 둘 다 처리
const coord = (loc, k) => (typeof loc?.[k] === 'function' ? loc[k]() : loc?.[k]);
// 구글 주차 정보 → ['무료 주차장', '발레'] 같은 목록 (정보가 없으면 null)
const PARK = [['FreeParkingLot', '무료 주차장'], ['PaidParkingLot', '유료 주차장'], ['FreeGarageParking', '무료 주차빌딩'], ['PaidGarageParking', '유료 주차빌딩'], ['ValetParking', '발레'], ['FreeStreetParking', '무료 노상주차'], ['PaidStreetParking', '유료 노상주차']];
function parkingOf(o) {
  if (!o) return null;
  const v = (k) => o[`has${k}`] ?? o[k[0].toLowerCase() + k.slice(1)];
  const known = PARK.filter(([k]) => v(k) != null);
  if (!known.length) return null;
  return known.filter(([k]) => v(k)).map(([, label]) => label);
}
const point = (pt) => pt && { day: pt.day, hour: pt.hour, minute: pt.minute };

export function normalizePlace(p) {
  const name = p.displayName || '';
  const oh = p.regularOpeningHours;
  return {
    id: p.id,
    name,
    category: categoryOf(p.primaryType || '', p.types || [], name),
    typeLabel: p.primaryTypeDisplayName || '',
    address: (p.formattedAddress || '').replace(/^대한민국\s*/, ''),
    fullAddress: (p.formattedAddress || '').replace(/^대한민국\s*/, ''),
    phone: p.nationalPhoneNumber || '',
    lat: coord(p.location, 'lat'),
    lng: coord(p.location, 'lng'),
    rating: p.rating ?? null,
    ratingCount: p.userRatingCount ?? 0,
    price: PRICE[String(p.priceLevel || '').replace(/^PRICE_LEVEL_/, '')] ?? null,
    googleUrl: p.googleMapsURI || '',
    hours: oh?.periods?.length ? { periods: fromGooglePeriods(oh.periods.map((x) => ({ open: point(x.open), close: point(x.close) }))), text: oh.weekdayDescriptions || [] } : null,
    gParking: parkingOf(p.parkingOptions),
    closedPermanently: p.businessStatus === 'CLOSED_PERMANENTLY',
    source: 'google',
    fetchedAt: Date.now(),
  };
}

const haversine = (a, b) => {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

async function nearbyIn(b) {
  const { Place, SearchNearbyRankPreference } = await places();
  spend();
  const center = { lat: (b.s + b.n) / 2, lng: (b.w + b.e) / 2 };
  const { places: found } = await Place.searchNearby({
    fields: FIELDS,
    locationRestriction: { center, radius: Math.ceil(haversine(center, { lat: b.n, lng: b.e })) + 5 },
    includedTypes: ['restaurant', 'cafe', 'bar', 'bakery'],
    maxResultCount: 20,
    rankPreference: SearchNearbyRankPreference?.DISTANCE ?? 'DISTANCE',
    language: 'ko',
    region: 'kr',
  });
  return (found || []).map(normalizePlace).filter((p) => !p.closedPermanently && p.lat != null);
}

export async function loadTiles(keys, { lat: TL, lng: TG }) {
  const tiles = {};
  const errors = [];
  await Promise.all(keys.map(async (key) => {
    const [iy, ix] = key.split(':').map(Number);
    const b = { s: iy * TL, n: (iy + 1) * TL, w: ix * TG, e: (ix + 1) * TG };
    try {
      // 요금 때문에 구역당 1번만 (가까운 순 최대 20곳). 빠진 곳은 검색창으로 찾기
      const found = await nearbyIn(b);
      const byId = new Map();
      for (const p of found) if (p.lat >= b.s && p.lat < b.n && p.lng >= b.w && p.lng < b.e) byId.set(p.id, p);
      tiles[key] = [...byId.values()];
    } catch (e) {
      errors.push(e.message);
    }
  }));
  if (!Object.keys(tiles).length && errors.length) throw new Error(errors[0]);
  return { mode: 'google', tiles, errors };
}

export async function search(q, at) {
  const { Place } = await places();
  spend();
  const { places: found } = await Place.searchByText({
    textQuery: q,
    fields: FIELDS,
    locationBias: { center: at, radius: 3000 },
    maxResultCount: 20,
    language: 'ko',
    region: 'kr',
  });
  return { mode: 'google', places: (found || []).map(normalizePlace).filter((p) => !p.closedPermanently && p.lat != null) };
}

export async function details(id) {
  const { Place } = await places();
  spend();
  const place = new Place({ id });
  await place.fetchFields({ fields: FIELDS });
  return { place: normalizePlace(place) };
}

// 카카오에서 찾은 가게를 구글에서 찾아 영업시간·평점을 붙임 (가게를 눌렀을 때만 1번)
// knownId: 예전에 찾아둔 구글 가게 id가 있으면 바로 조회
const squash = (s) => (s || '').toLowerCase().replace(/\s|\(.*?\)|본점|점$/g, '');
export function sameName(a, b) {
  const x = squash(a), y = squash(b);
  if (!x || !y) return false;
  return x.includes(y) || y.includes(x) || x.slice(0, 3) === y.slice(0, 3);
}
export async function match(hint, knownId) {
  const { Place } = await places();
  if (knownId) {
    spend();
    const place = new Place({ id: knownId });
    await place.fetchFields({ fields: FIELDS });
    return normalizePlace(place);
  }
  spend();
  const { places: found } = await Place.searchByText({
    textQuery: hint.name,
    fields: FIELDS,
    locationBias: { center: { lat: hint.lat, lng: hint.lng }, radius: 200 },
    maxResultCount: 5,
    language: 'ko',
    region: 'kr',
  });
  const cands = (found || []).map(normalizePlace).filter((p) => p.lat != null).map((p) => ({ p, d: haversine(hint, p) }));
  const named = cands.filter((c) => c.d <= 200 && sameName(c.p.name, hint.name)).sort((a, b) => a.d - b.d);
  if (named.length) return named[0].p;
  const close = cands.filter((c) => c.d <= 40).sort((a, b) => a.d - b.d);
  return close[0]?.p || null;
}
