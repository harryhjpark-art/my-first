import { createMap } from './map.js';

// ---------- 설정 ----------
const CATEGORIES = ['전체', '한식', '중식', '일식', '양식', '분식', '고기', '카페', '술집', '치킨', '피자', '아시안'];
const FLAGS = {
  great: { label: '정말 맛있음', color: '#e5322d', emoji: '😋' },
  again: { label: '또 오고 싶음', color: '#1e9e4a', emoji: '🔁' },
  never: { label: '절대 오지말것', color: '#222222', emoji: '🚫' },
  pricey: { label: '너무 비쌈', color: '#8a3ffc', emoji: '💸' },
};
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const DEFAULT_CENTER = { lat: 37.5666, lng: 126.9784 }; // 서울시청
const STORE_KEY = 'matzip.saved.v1';

// ---------- 상태 ----------
const state = {
  config: null,
  map: null,
  me: null,
  results: [],
  category: '전체',
  query: '',
  tab: 'results',
  flagFilter: null,
  openOnly: false,
  selectedId: null,
  saved: loadSaved(),
  resultMarkers: new Map(),
  flagMarkers: new Map(),
  meMarker: null,
};

const $ = (s) => document.querySelector(s);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- 저장 (이 기기의 브라우저에 저장) ----------
function loadSaved() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}
function persist() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state.saved));
}
function getPlace(id) {
  const r = state.results.find((p) => p.id === id);
  const s = state.saved[id];
  if (!r && !s) return null;
  return { ...r, ...s, hours: s?.hours ?? r?.hours ?? null };
}
function upsertSaved(place, patch) {
  const prev = state.saved[place.id] || {
    id: place.id, name: place.name, category: place.category, address: place.address,
    roadAddress: place.roadAddress, phone: place.phone, lat: place.lat, lng: place.lng,
    hours: place.hours || null, flag: null, memo: '', createdAt: Date.now(),
  };
  const next = { ...prev, ...patch, updatedAt: Date.now() };
  // 깃발도 메모도 영업시간도 없으면 삭제
  if (!next.flag && !next.memo?.trim() && !hasHours(next.hours)) delete state.saved[place.id];
  else state.saved[place.id] = next;
  persist();
}

// ---------- 거리 / 시간 ----------
function haversine(a, b) {
  const R = 6371000, r = (d) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const fmtDist = (m) => (m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`);
const walkMin = (m) => Math.max(1, Math.round((m * 1.3) / 75));
const carMin = (m) => Math.max(1, Math.round((m * 1.4) / 333 + 3));
const fmtMin = (min) => (min < 60 ? `${min}분` : `${Math.floor(min / 60)}시간 ${min % 60 ? `${min % 60}분` : ''}`.trim());

// ---------- 영업시간 ----------
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const hasHours = (h) => Boolean(h && h.open && h.close);

function openStatus(h, now = new Date()) {
  if (!hasHours(h)) return { code: 'unknown', text: '영업시간 미등록' };
  const day = now.getDay();
  const mins = now.getHours() * 60 + now.getMinutes();
  const o = toMin(h.open), c = toMin(h.close);
  const overnight = c <= o;
  const closed = h.closedDays || [];
  const yday = (day + 6) % 7;

  // 어제 시작한 심야 영업이 아직 이어지는 경우 (예: 17:00~02:00 의 새벽 1시)
  if (overnight && mins < c && !closed.includes(yday)) return soonOrOpen(c - mins, h.close);
  if (closed.includes(day)) return { code: 'closed', text: `오늘(${DAYS[day]}) 휴무` };
  if (mins < o) return { code: 'closed', text: `영업 전 · ${h.open} 오픈` };
  if (!overnight && mins >= c) return { code: 'closed', text: `영업 종료 · ${h.close} 마감` };
  if (h.breakStart && h.breakEnd) {
    const bs = toMin(h.breakStart), be = toMin(h.breakEnd);
    if (mins >= bs && mins < be) return { code: 'break', text: `브레이크타임 · ${h.breakEnd} 재오픈` };
  }
  return soonOrOpen(overnight ? c + 1440 - mins : c - mins, h.close);
}
function soonOrOpen(left, close) {
  return left <= 60 ? { code: 'soon', text: `곧 마감 · ${close}${left < 60 ? ` (${left}분 남음)` : ''}` } : { code: 'open', text: `영업 중 · ${close} 마감` };
}
function hoursText(h) {
  if (!hasHours(h)) return '';
  let s = `${h.open} ~ ${h.close}`;
  if (h.breakStart && h.breakEnd) s += ` (브레이크 ${h.breakStart}~${h.breakEnd})`;
  if (h.closedDays?.length) s += ` · 휴무 ${h.closedDays.map((d) => DAYS[d]).join(',')}`;
  return s;
}

function renderClock() {
  const now = new Date();
  $('#clock').textContent = `${now.getMonth() + 1}/${now.getDate()}(${DAYS[now.getDay()]}) ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} 기준`;
}

// ---------- 마커 HTML ----------
function flagSvg(color, size = 1) {
  const w = 30 * size, h = 38 * size;
  return `<svg class="flag-marker" width="${w}" height="${h}" viewBox="0 0 30 38"><rect x="4" y="2" width="3" height="34" rx="1.5" fill="#3a3a3a"/><path d="M7 3h20l-5 7.5 5 7.5H7z" fill="${color}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/><circle cx="5.5" cy="36" r="2" fill="#3a3a3a"/></svg>`;
}
const FLAG_ANCHOR = [5.5, 36];
function pinHtml(n, selected, name) {
  return `<div class="pin ${selected ? 'selected' : ''}">${selected ? `<div class="pin-label">${esc(name)}</div>` : ''}<div class="pin-num"><span>${n}</span></div></div>`;
}
const PIN_ANCHOR = [13, 30];

// ---------- 지도 마커 그리기 ----------
function drawResultMarkers() {
  state.resultMarkers.forEach((m) => m.remove());
  state.resultMarkers.clear();
  visibleResults().forEach((p, i) => {
    if (state.saved[p.id]?.flag) return; // 깃발 있는 곳은 깃발로 표시
    const sel = p.id === state.selectedId;
    const m = state.map.addMarker({
      lat: p.lat, lng: p.lng, html: pinHtml(i + 1, sel, p.name), anchor: PIN_ANCHOR,
      zIndex: sel ? 100 : 10, onClick: () => openDetail(p.id),
    });
    state.resultMarkers.set(p.id, m);
  });
}
function drawFlagMarkers() {
  state.flagMarkers.forEach((m) => m.remove());
  state.flagMarkers.clear();
  Object.values(state.saved).forEach((s) => {
    if (!s.flag) return;
    if (state.tab === 'saved' && state.flagFilter && s.flag !== state.flagFilter) return;
    const sel = s.id === state.selectedId;
    const m = state.map.addMarker({
      lat: s.lat, lng: s.lng, html: flagSvg(FLAGS[s.flag].color, sel ? 1.35 : 1),
      anchor: sel ? FLAG_ANCHOR.map((v) => v * 1.35) : FLAG_ANCHOR,
      zIndex: sel ? 120 : 50, onClick: () => openDetail(s.id),
    });
    state.flagMarkers.set(s.id, m);
  });
}
function redrawMarkers() { drawResultMarkers(); drawFlagMarkers(); }

function drawMe() {
  if (!state.me) return;
  if (state.meMarker) state.meMarker.setPosition(state.me);
  else state.meMarker = state.map.addMarker({ ...state.me, html: '<div class="me-dot"></div>', anchor: [9, 9], zIndex: 200 });
}

// ---------- 목록 ----------
function visibleResults() {
  return state.results.filter((p) => !state.openOnly || ['open', 'soon'].includes(openStatus(getPlace(p.id).hours).code));
}
function savedList() {
  let list = Object.values(state.saved);
  if (state.flagFilter) list = list.filter((s) => s.flag === state.flagFilter);
  if (state.openOnly) list = list.filter((s) => ['open', 'soon'].includes(openStatus(s.hours).code));
  const ref = state.me || state.map.getCenter();
  return list.map((s) => ({ ...s, distance: haversine(ref, s) })).sort((a, b) => a.distance - b.distance);
}

function itemHtml(p, idx) {
  const place = getPlace(p.id) || p;
  const st = openStatus(place.hours);
  const dist = state.me ? haversine(state.me, place) : p.distance;
  const flag = place.flag ? FLAGS[place.flag] : null;
  const cat = (place.category || '').split('>').pop();
  return `<li class="item" data-id="${esc(p.id)}">
    ${flag ? `<div style="flex:none">${flagSvg(flag.color, 0.8)}</div>` : `<div class="num">${idx + 1}</div>`}
    <div class="body">
      <div class="name">${esc(place.name)} <span class="cat">${esc(cat)}</span></div>
      <div class="meta">
        <span class="status ${st.code}">${esc(st.text)}</span>
        ${dist != null ? `<span>📍${fmtDist(dist)}</span><span>🚶${fmtMin(walkMin(dist))}</span><span>🚗약 ${fmtMin(carMin(dist))}</span>` : ''}
      </div>
      ${flag ? `<div class="meta"><span style="color:${flag.color};font-weight:700">${flag.emoji} ${flag.label}</span></div>` : ''}
      ${place.memo ? `<div class="memo">📝 ${esc(place.memo)}</div>` : ''}
    </div>
  </li>`;
}

function renderList() {
  const list = $('#list');
  $('#savedCount').textContent = Object.keys(state.saved).length || '';
  $('#resultCount').textContent = state.results.length || '';
  $('#flagFilter').hidden = state.tab !== 'saved';

  if (state.tab === 'results') {
    const items = visibleResults();
    list.innerHTML = items.length
      ? items.map(itemHtml).join('')
      : `<li class="empty">${state.results.length ? '지금 영업 중인 곳이 없어요.<br>(영업시간이 등록된 곳만 판단합니다)' : '검색 결과가 없어요.<br>다른 카테고리나 검색어를 시도해 보세요.'}</li>`;
  } else {
    renderFlagFilter();
    const items = savedList();
    list.innerHTML = items.length
      ? items.map(itemHtml).join('')
      : '<li class="empty">아직 깃발을 꽂은 곳이 없어요.<br>맛집을 눌러 깃발을 꽂고 메모를 남겨보세요 🚩</li>';
  }
}

function renderFlagFilter() {
  const counts = {};
  Object.values(state.saved).forEach((s) => s.flag && (counts[s.flag] = (counts[s.flag] || 0) + 1));
  $('#flagFilter').innerHTML =
    `<button data-flag="" class="${!state.flagFilter ? 'active' : ''}">전체</button>` +
    Object.entries(FLAGS).map(([k, f]) =>
      `<button data-flag="${k}" class="${state.flagFilter === k ? 'active' : ''}">${flagSvg(f.color, 0.5)} ${f.label} ${counts[k] || 0}</button>`).join('');
}

// ---------- 상세 ----------
async function openDetail(id) {
  const place = getPlace(id);
  if (!place) return;
  state.selectedId = id;
  redrawMarkers();
  state.map.setCenter(place);
  renderDetail(place);
  $('#detail').hidden = false;

  // 실제 경로 시간 조회 (차량: 네이버 Directions, 도보: 추정)
  if (state.me) {
    try {
      const r = await fetch(`/api/route?from=${state.me.lat},${state.me.lng}&to=${place.lat},${place.lng}`).then((x) => x.json());
      if (state.selectedId !== id) return;
      const t = $('#travel');
      if (t && r.walk && r.car) {
        t.innerHTML = travelHtml(haversine(state.me, place), r.walk.minutes, r.car.minutes, r.car.source === 'naver');
      }
    } catch { /* 추정값 유지 */ }
  }
}

function travelHtml(dist, walk, car, carReal) {
  return `<div><small>직선거리</small><b>${fmtDist(dist)}</b></div>
    <div><small>🚶 도보 (추정)</small><b>${fmtMin(walk)}</b></div>
    <div><small>🚗 자동차 ${carReal ? '(실시간)' : '(추정)'}</small><b>${fmtMin(car)}</b></div>`;
}

function renderDetail(place) {
  const st = openStatus(place.hours);
  const h = place.hours || { open: '', close: '', breakStart: '', breakEnd: '', closedDays: [] };
  const dist = state.me ? haversine(state.me, place) : null;
  const naverUrl = `https://map.naver.com/p/search/${encodeURIComponent(`${place.name} ${place.roadAddress || place.address || ''}`)}`;
  const routeUrl = state.me
    ? `nmap://route/car?slat=${state.me.lat}&slng=${state.me.lng}&sname=${encodeURIComponent('내 위치')}&dlat=${place.lat}&dlng=${place.lng}&dname=${encodeURIComponent(place.name)}&appname=matzip.map`
    : '';
  const memoTime = state.saved[place.id]?.updatedAt;

  $('#detail').innerHTML = `
    <button class="close" id="closeDetail" aria-label="닫기">✕</button>
    <h2>${esc(place.name)}</h2>
    <div class="cat">${esc(place.category || '')}</div>
    <div class="row"><span class="k">영업</span><span class="status ${st.code}">${esc(st.text)}</span></div>
    ${hasHours(place.hours) ? `<div class="row"><span class="k">시간</span><span>${esc(hoursText(place.hours))}</span></div>` : ''}
    <div class="row"><span class="k">주소</span><span>${esc(place.roadAddress || place.address || '-')}</span></div>
    ${place.phone ? `<div class="row"><span class="k">전화</span><a href="tel:${esc(place.phone)}">${esc(place.phone)}</a></div>` : ''}
    ${dist != null ? `<div class="travel" id="travel">${travelHtml(dist, walkMin(dist), carMin(dist), false)}</div>` : '<div class="hint">위치 권한을 허용하면 거리와 이동 시간을 보여드려요.</div>'}

    <h3>🚩 깃발 꽂기</h3>
    <div class="flags">
      ${Object.entries(FLAGS).map(([k, f]) => `<button data-setflag="${k}" class="${place.flag === k ? 'active' : ''}" style="--c:${f.color}">${flagSvg(f.color, 0.6)} ${f.label}</button>`).join('')}
      ${place.flag ? '<button class="clear" data-setflag="">깃발 빼기</button>' : ''}
    </div>

    <h3>📝 방문 메모</h3>
    <textarea id="memo" maxlength="500" placeholder="예) 김치찌개 진짜 맛있음. 점심엔 웨이팅 20분. 주차 불가.">${esc(place.memo || '')}</textarea>
    <div class="memo-meta"><span id="memoSaved">${memoTime ? `마지막 저장 ${new Date(memoTime).toLocaleString('ko-KR')}` : '입력하면 자동 저장돼요'}</span><span id="memoLen">${(place.memo || '').length}/500</span></div>

    <h3>🕒 영업시간</h3>
    <div class="hours">
      <div class="line">영업 <input type="time" id="hOpen" value="${h.open}"> ~ <input type="time" id="hClose" value="${h.close}"></div>
      <div class="line">브레이크 <input type="time" id="hBs" value="${h.breakStart || ''}"> ~ <input type="time" id="hBe" value="${h.breakEnd || ''}"></div>
      <div class="line">휴무
        <div class="days">${DAYS.map((d, i) => `<label><input type="checkbox" value="${i}" ${h.closedDays?.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      </div>
      <div class="hint">네이버 검색 API는 영업시간을 제공하지 않아서, 아래 '네이버 지도에서 보기'로 확인한 뒤 입력해 두면<br>현재 요일·시간 기준으로 영업 중인지 자동으로 알려드려요. (마감이 새벽이면 02:00처럼 입력)</div>
    </div>

    <div class="actions">
      <a href="${naverUrl}" target="_blank" rel="noopener">네이버 지도에서 보기</a>
      ${routeUrl ? `<a class="primary" href="${routeUrl}">네이버지도 앱 길찾기</a>` : ''}
    </div>`;

  $('#closeDetail').onclick = closeDetail;
  $('#detail').querySelectorAll('[data-setflag]').forEach((b) => (b.onclick = () => {
    const flag = b.dataset.setflag || null;
    const cur = getPlace(place.id);
    upsertSaved(cur, { flag: cur.flag === flag ? null : flag });
    toast(flag && cur.flag !== flag ? `${FLAGS[flag].emoji} '${FLAGS[flag].label}' 깃발을 꽂았어요` : '깃발을 뺐어요');
    renderDetail(getPlace(place.id) || place);
    redrawMarkers();
    renderList();
  }));

  let timer;
  $('#memo').oninput = (e) => {
    $('#memoLen').textContent = `${e.target.value.length}/500`;
    clearTimeout(timer);
    timer = setTimeout(() => {
      upsertSaved(getPlace(place.id) || place, { memo: e.target.value });
      $('#memoSaved').textContent = '저장됨 ✓';
      renderList();
    }, 400);
  };

  const saveHours = () => {
    const hours = {
      open: $('#hOpen').value, close: $('#hClose').value,
      breakStart: $('#hBs').value, breakEnd: $('#hBe').value,
      closedDays: [...$('#detail').querySelectorAll('.days input:checked')].map((i) => Number(i.value)),
    };
    upsertSaved(getPlace(place.id) || place, { hours });
    const p = getPlace(place.id) || { ...place, hours };
    const s = openStatus(p.hours);
    const row = $('#detail .row .status');
    row.className = `status ${s.code}`;
    row.textContent = s.text;
    renderList();
  };
  $('#detail').querySelectorAll('.hours input').forEach((i) => (i.onchange = saveHours));
}

function closeDetail() {
  $('#detail').hidden = true;
  state.selectedId = null;
  redrawMarkers();
}

// ---------- 검색 ----------
async function search({ at } = {}) {
  const center = at || state.me || state.map.getCenter();
  $('#researchBtn').hidden = true;
  $('#list').innerHTML = '<li class="empty">맛집을 찾는 중... 🍽️</li>';
  try {
    const params = new URLSearchParams({ at: `${center.lat},${center.lng}`, category: state.category, q: state.query });
    const res = await fetch(`/api/search?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    state.results = data.items;
    $('#modeNote').textContent = data.mode === 'demo' ? '⚠️ 데모 데이터' : data.area ? `📍 ${data.area} 주변` : '';
    switchTab('results', false);
    if (state.results.length) state.map.fitBounds([...state.results, ...(state.me ? [state.me] : [])].slice(0, 15));
  } catch (e) {
    state.results = [];
    $('#list').innerHTML = `<li class="empty">검색 중 오류가 났어요 😢<br><small>${esc(e.message)}</small></li>`;
    return;
  }
  renderList();
  redrawMarkers();
}

function switchTab(tab, render = true) {
  state.tab = tab;
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (render) { renderList(); redrawMarkers(); }
}

// ---------- 위치 ----------
function locate({ andSearch = false } = {}) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { toast('이 브라우저는 위치를 지원하지 않아요'); return resolve(null); }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        drawMe();
        state.map.setCenter(state.me, 16);
        if (andSearch) search({ at: state.me });
        resolve(state.me);
      },
      () => {
        toast('위치 권한이 없어 서울시청 기준으로 보여드려요');
        if (andSearch) search({ at: state.map.getCenter() });
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  });
}

// ---------- 기타 UI ----------
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2000);
}

function bindUI() {
  $('#chips').innerHTML = CATEGORIES.map((c) => `<button class="chip ${c === state.category ? 'active' : ''}" data-cat="${c}">${c}</button>`).join('');
  $('#chips').onclick = (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    state.category = b.dataset.cat;
    state.query = '';
    $('#q').value = '';
    document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    search({ at: state.map.getCenter() });
  };
  $('#searchForm').onsubmit = (e) => {
    e.preventDefault();
    state.query = $('#q').value.trim();
    $('#q').blur();
    search({ at: state.map.getCenter() });
  };
  $('#locateBtn').onclick = () => (state.me ? state.map.setCenter(state.me, 16) : locate());
  $('#researchBtn').onclick = () => search({ at: state.map.getCenter() });
  document.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) switchTab(b.dataset.tab);
  };
  $('#flagFilter').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    state.flagFilter = b.dataset.flag || null;
    renderList();
    drawFlagMarkers();
  };
  $('#openOnly').onchange = (e) => { state.openOnly = e.target.checked; renderList(); redrawMarkers(); };
  $('#list').onclick = (e) => {
    const li = e.target.closest('.item');
    if (li) openDetail(li.dataset.id);
  };
  $('#sheetHandle').onclick = () => {
    const s = $('#sheet');
    if (s.classList.contains('expanded')) { s.classList.remove('expanded'); s.classList.add('collapsed'); }
    else if (s.classList.contains('collapsed')) s.classList.remove('collapsed');
    else s.classList.add('expanded');
  };
  state.map.onMoved(() => { if (state.tab === 'results') $('#researchBtn').hidden = false; });
  // 1분마다 시계/영업상태 갱신
  setInterval(() => { renderClock(); renderList(); }, 60000);
}

// ---------- 시작 ----------
(async function init() {
  renderClock();
  state.config = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  state.map = await createMap($('#map'), { ncpKeyId: state.config.ncpKeyId, center: DEFAULT_CENTER });
  bindUI();
  renderList();
  drawFlagMarkers();
  locate({ andSearch: true });
})();
