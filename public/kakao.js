// 카카오 모드: 카카오맵 JavaScript SDK의 장소 검색으로 주변 식당 / 카페를 불러옵니다.
// (카카오 장소 API는 영업시간을 주지 않아서, 가게마다 '카카오맵에서 영업시간 보기' 링크를 둡니다)
import { categoryOf } from './category.js';

const k = () => window.kakao.maps;
let places;
const ps = () => (places ||= new (k().services.Places)());

// 카카오 카테고리 이름("음식점 > 한식 > 육류,고기") → 앱 카테고리
const KAKAO_CAT = [
  [/피자/, '피자'], [/치킨|닭강정/, '치킨'], [/육류|고기|곱창|막창|갈비|삼겹|족발|보쌈/, '고기'], [/분식/, '분식'],
  [/술집|호프|요리주점|이자카야|포장마차|와인바|칵테일바|칵테일/, '술집'], [/카페|간식|제과|베이커리|디저트|아이스크림|떡/, '카페'],
  [/아시아음식|베트남|태국|인도/, '아시안'], [/일식|초밥|돈까스|라멘|우동/, '일식'], [/중식|중국요리/, '중식'],
  [/양식|패밀리레스토랑|패스트푸드|햄버거|이탈리안|스테이크/, '양식'], [/한식/, '한식'],
];
export function kakaoCategory(categoryName = '', name = '', group = '') {
  const path = categoryName.split('>').slice(1).join('>');
  for (const [re, cat] of KAKAO_CAT) if (re.test(path)) return cat;
  if (group === 'CE7') return '카페';
  return categoryOf('', [], name);
}

export function normalizeKakao(d) {
  const parts = (d.category_name || '').split('>').map((s) => s.trim());
  return {
    id: `kakao_${d.id}`,
    name: d.place_name,
    category: kakaoCategory(d.category_name, d.place_name, d.category_group_code),
    typeLabel: parts[parts.length - 1] || '',
    address: d.road_address_name || d.address_name || '',
    fullAddress: d.road_address_name || d.address_name || '',
    phone: d.phone || '',
    lat: Number(d.y),
    lng: Number(d.x),
    rating: null, ratingCount: 0, price: null,
    googleUrl: '',
    kakaoUrl: (d.place_url || `https://place.map.kakao.com/${d.id}`).replace(/^http:/, 'https:'),
    hours: null,
    source: 'kakao',
    fetchedAt: Date.now(),
  };
}

// SDK 콜백 → Promise. 한 페이지 15개, 최대 3페이지(45개)
function searchPage(kind, arg, opts) {
  return new Promise((resolve, reject) => {
    const S = k().services.Status;
    ps()[kind](arg, (data, status, pagination) => {
      if (status === S.OK) resolve({ data, total: pagination?.totalCount ?? data.length, last: pagination?.last ?? 1 });
      else if (status === S.ZERO_RESULT) resolve({ data: [], total: 0, last: 1 });
      else reject(new Error('카카오 장소 검색 오류 (키 / 도메인 등록 확인)'));
    }, opts);
  });
}
async function searchAll(kind, arg, opts) {
  const first = await searchPage(kind, arg, { ...opts, page: 1 });
  const more = [];
  for (let p = 2; p <= Math.min(first.last, 3); p++) more.push(searchPage(kind, arg, { ...opts, page: p }));
  const rest = await Promise.all(more);
  return { data: first.data.concat(...rest.map((r) => r.data)), total: first.total };
}

const toBounds = (b) => new (k().LatLngBounds)(new (k().LatLng)(b.s, b.w), new (k().LatLng)(b.n, b.e));
function quarters(b) {
  const mLat = (b.s + b.n) / 2, mLng = (b.w + b.e) / 2;
  return [{ s: b.s, n: mLat, w: b.w, e: mLng }, { s: b.s, n: mLat, w: mLng, e: b.e }, { s: mLat, n: b.n, w: b.w, e: mLng }, { s: mLat, n: b.n, w: mLng, e: b.e }];
}

// 한 영역에서 한 카테고리 전부: 45개를 넘으면 4등분 (최대 2번 = 16조각)
async function categoryIn(code, b, depth = 0) {
  const r = await searchAll('categorySearch', code, { bounds: toBounds(b) });
  if (r.total <= r.data.length || depth >= 2) return r.data;
  const parts = await Promise.all(quarters(b).map((q) => categoryIn(code, q, depth + 1)));
  return parts.flat();
}

export async function loadTiles(keys, { lat: TL, lng: TG }) {
  const tiles = {};
  const errors = [];
  await Promise.all(keys.map(async (key) => {
    const [iy, ix] = key.split(':').map(Number);
    const b = { s: iy * TL, n: (iy + 1) * TL, w: ix * TG, e: (ix + 1) * TG };
    try {
      const [food, cafe] = await Promise.all([categoryIn('FD6', b), categoryIn('CE7', b)]);
      const byId = new Map();
      for (const d of [...food, ...cafe]) byId.set(d.id, normalizeKakao(d));
      tiles[key] = [...byId.values()].filter((p) => p.lat >= b.s && p.lat < b.n && p.lng >= b.w && p.lng < b.e);
    } catch (e) {
      errors.push(e.message);
    }
  }));
  if (!Object.keys(tiles).length && errors.length) throw new Error(errors[0]);
  return { mode: 'kakao', tiles, errors };
}

// 먼저 지도 가운데 5km 안에서 찾고, 없으면 전국에서 가까운 지점 순으로 다시 찾음 (예: 능라도 → 능라도 강남점)
export async function search(q, at) {
  const loc = new (k().LatLng)(at.lat, at.lng);
  const pick = (data) => {
    const food = data.filter((d) => ['FD6', 'CE7'].includes(d.category_group_code));
    return (food.length ? food : data).map(normalizeKakao);
  };
  const near = pick((await searchAll('keywordSearch', q, { location: loc, radius: 5000, sort: k().services.SortBy.ACCURACY })).data);
  if (near.length) return { mode: 'kakao', places: near };
  const wide = pick((await searchAll('keywordSearch', q, { location: loc, sort: k().services.SortBy.DISTANCE })).data);
  return { mode: 'kakao', places: wide, wide: true };
}

// 카카오는 id로 직접 조회하는 기능이 없어서, 이름으로 근처를 찾아 같은 id를 고릅니다
export async function details(id, hint) {
  if (!hint?.name) throw new Error('가게 정보 부족');
  const { data } = await searchPage('keywordSearch', hint.name, { location: new (k().LatLng)(hint.lat, hint.lng), radius: 500 });
  const d = data.find((x) => `kakao_${x.id}` === id);
  if (!d) throw new Error('가게를 찾지 못했어요 (폐업했을 수 있어요)');
  return { place: normalizeKakao(d) };
}
