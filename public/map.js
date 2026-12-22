// 지도 어댑터: 구글 지도 / 카카오맵 / OpenStreetMap (무료, Leaflet) / 데모 지도 (테스트용)
// 공통: setCenter, getCenter, getBounds, getZoom, fitBounds, addMarker, drawPath, onIdle, onDragStart

export async function createMap(el, { googleMapsKey, kakaoKey, center, mode }) {
  if (googleMapsKey) {
    try {
      await loadGoogle(googleMapsKey);
      return new GoogleMap(el, center);
    } catch (e) {
      console.warn('구글 지도를 불러오지 못했습니다:', e);
    }
  }
  if (kakaoKey) {
    try {
      await loadKakao(kakaoKey);
      return new KakaoMap(el, center);
    } catch (e) {
      console.warn('카카오맵을 불러오지 못했습니다:', e);
    }
  }
  if (mode !== 'demo' && window.L) return new LeafletMap(el, center);
  return new DemoMap(el, center);
}

export function loadKakao(key) {
  return new Promise((resolve, reject) => {
    if (window.kakao?.maps?.services) return resolve();
    const timer = setTimeout(() => reject(new Error('카카오맵 로드 시간 초과 (키 / 도메인 등록 확인)')), 10000);
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`;
    s.onload = () => {
      if (!window.kakao?.maps?.load) return reject(new Error('카카오맵 인증 실패 (키 / 도메인 등록 확인)'));
      window.kakao.maps.load(() => { clearTimeout(timer); resolve(); });
    };
    s.onerror = () => { clearTimeout(timer); reject(new Error('카카오맵 스크립트 로드 실패')); };
    document.head.appendChild(s);
  });
}

// 카카오맵. 확대 단계(level)는 1(가장 가까이)~14. 다른 지도와 맞추려고 zoom = 20 - level 로 바꿔 씁니다
class KakaoMap {
  constructor(el, center) {
    const k = window.kakao.maps;
    this.k = k;
    this.kind = 'kakao';
    this.map = new k.Map(el, { center: new k.LatLng(center.lat, center.lng), level: 4 });
  }
  ll(p) { return new this.k.LatLng(p.lat, p.lng); }
  setCenter(p, zoom) { if (zoom) this.map.setLevel(Math.max(1, Math.round(20 - zoom))); this.map.panTo(this.ll(p)); }
  getCenter() { const c = this.map.getCenter(); return { lat: c.getLat(), lng: c.getLng() }; }
  getZoom() { return 20 - this.map.getLevel(); }
  getBounds() {
    const b = this.map.getBounds();
    const sw = b.getSouthWest(), ne = b.getNorthEast();
    return { s: sw.getLat(), w: sw.getLng(), n: ne.getLat(), e: ne.getLng() };
  }
  fitBounds(points, pad = {}) {
    if (!points.length) return;
    const b = new this.k.LatLngBounds();
    points.forEach((p) => b.extend(this.ll(p)));
    this.map.setBounds(b, pad.top ?? 30, pad.right ?? 30, pad.bottom ?? 30, pad.left ?? 30);
  }
  addMarker({ lat, lng, html, anchor = [0, 0], zIndex = 1, onClick }) {
    const el = document.createElement('div');
    const paint = (h, a) => { el.innerHTML = h; el.style.transform = `translate(${-a[0]}px, ${-a[1]}px)`; };
    paint(html, anchor);
    let cur = anchor;
    if (onClick) el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    const o = new this.k.CustomOverlay({ position: new this.k.LatLng(lat, lng), content: el, xAnchor: 0, yAnchor: 0, zIndex, clickable: true });
    o.setMap(this.map);
    return {
      remove: () => o.setMap(null),
      setContent: (h, a = cur) => { cur = a; paint(h, a); },
      setPosition: (p) => o.setPosition(this.ll(p)),
      setZIndex: (z) => o.setZIndex(z),
    };
  }
  drawPath(coords, color = '#3d7bfd') {
    const line = new this.k.Polyline({ path: coords.map(([lat, lng]) => new this.k.LatLng(lat, lng)), strokeWeight: 6, strokeColor: color, strokeOpacity: 0.85 });
    line.setMap(this.map);
    return () => line.setMap(null);
  }
  onIdle(cb) { this.k.event.addListener(this.map, 'idle', cb); setTimeout(cb, 0); }
  onDragStart(cb) { this.k.event.addListener(this.map, 'dragstart', cb); }
}

// 무료 지도: OpenStreetMap + Leaflet (앱 안에 포함된 vendor/leaflet)
class LeafletMap {
  constructor(el, center) {
    const L = window.L;
    this.L = L;
    this.kind = 'leaflet';
    this.map = L.map(el, { zoomControl: false, attributionControl: true }).setView([center.lat, center.lng], 16);
    this.map.attributionControl.setPrefix(false);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(this.map);
  }
  setCenter(p, zoom) { if (zoom) this.map.setView([p.lat, p.lng], zoom); else this.map.panTo([p.lat, p.lng]); }
  getCenter() { const c = this.map.getCenter(); return { lat: c.lat, lng: c.lng }; }
  getZoom() { return this.map.getZoom(); }
  getBounds() { const b = this.map.getBounds(); return { n: b.getNorth(), s: b.getSouth(), e: b.getEast(), w: b.getWest() }; }
  fitBounds(points, pad = {}) {
    if (!points.length) return;
    this.map.fitBounds(points.map((p) => [p.lat, p.lng]), {
      paddingTopLeft: [pad.left ?? 30, pad.top ?? 30], paddingBottomRight: [pad.right ?? 30, pad.bottom ?? 30], maxZoom: 17,
    });
  }
  addMarker({ lat, lng, html, anchor = [0, 0], zIndex = 1, onClick }) {
    const L = this.L;
    const icon = (h, a) => L.divIcon({ html: h, className: 'lf-icon', iconSize: null, iconAnchor: a });
    let cur = anchor;
    const m = L.marker([lat, lng], { icon: icon(html, anchor), zIndexOffset: zIndex * 10, keyboard: false }).addTo(this.map);
    if (onClick) m.on('click', onClick);
    return {
      remove: () => m.remove(),
      setContent: (h, a = cur) => { cur = a; m.setIcon(icon(h, a)); },
      setPosition: (p) => m.setLatLng([p.lat, p.lng]),
      setZIndex: (z) => m.setZIndexOffset(z * 10),
    };
  }
  drawPath(coords, color = '#3d7bfd') {
    const line = this.L.polyline(coords, { color, weight: 6, opacity: 0.85 }).addTo(this.map);
    return () => line.remove();
  }
  onIdle(cb) { this.map.on('moveend', cb); setTimeout(cb, 0); }
  onDragStart(cb) { this.map.on('dragstart', cb); }
}

function loadGoogle(key) {
  return new Promise((resolve, reject) => {
    if (window.google?.maps?.Map) return resolve();
    window.gm_authFailure = () => reject(new Error('구글 지도 키 인증 실패 (키 / 허용 도메인 확인)'));
    window.__gmapsReady = () => resolve();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&language=ko&region=KR&loading=async&callback=__gmapsReady`;
    s.async = true;
    s.onerror = () => reject(new Error('구글 지도 스크립트 로드 실패'));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('timeout')), 12000);
  });
}

class GoogleMap {
  constructor(el, center) {
    const g = window.google.maps;
    this.g = g;
    this.kind = 'google';
    this.map = new g.Map(el, {
      center,
      zoom: 16,
      disableDefaultUI: true,
      zoomControl: false,
      clickableIcons: false,
      gestureHandling: 'greedy',
      // 구글 기본 가게 아이콘은 숨기고 우리 마커만 보이게
      styles: [
        { featureType: 'poi.business', stylers: [{ visibility: 'off' }] },
        { featureType: 'poi', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
      ],
    });
    this.markers = new Set();
    const self = this;
    class Layer extends g.OverlayView {
      onAdd() {
        self.container = document.createElement('div');
        self.container.style.position = 'absolute';
        this.getPanes().overlayMouseTarget.appendChild(self.container);
        for (const m of self.markers) self.container.appendChild(m.el);
      }
      draw() { self.#drawAll(); }
      onRemove() { self.container?.remove(); }
    }
    this.layer = new Layer();
    this.layer.setMap(this.map);
  }
  #drawOne(m) {
    const proj = this.layer.getProjection();
    if (!proj) return;
    const p = proj.fromLatLngToDivPixel(new this.g.LatLng(m.pos.lat, m.pos.lng));
    m.el.style.transform = `translate(${p.x - m.anchor[0]}px, ${p.y - m.anchor[1]}px)`;
    m.el.style.zIndex = m.z;
  }
  #drawAll() { for (const m of this.markers) this.#drawOne(m); }

  setCenter(p, zoom) { this.map.panTo(p); if (zoom) this.map.setZoom(zoom); }
  getCenter() { const c = this.map.getCenter(); return { lat: c.lat(), lng: c.lng() }; }
  getZoom() { return this.map.getZoom(); }
  getBounds() {
    const b = this.map.getBounds();
    if (!b) return null;
    const ne = b.getNorthEast(), sw = b.getSouthWest();
    return { n: ne.lat(), e: ne.lng(), s: sw.lat(), w: sw.lng() };
  }
  fitBounds(points, padding) {
    if (!points.length) return;
    const b = new this.g.LatLngBounds();
    points.forEach((p) => b.extend(p));
    this.map.fitBounds(b, padding);
  }
  addMarker({ lat, lng, html, anchor = [0, 0], zIndex = 1, onClick }) {
    const el = document.createElement('div');
    el.style.position = 'absolute';
    el.innerHTML = html;
    this.g.OverlayView.preventMapHitsAndGesturesFrom(el);
    if (onClick) el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    const m = { el, pos: { lat, lng }, anchor, z: zIndex };
    this.markers.add(m);
    this.container?.appendChild(el);
    this.#drawOne(m);
    return {
      remove: () => { el.remove(); this.markers.delete(m); },
      setContent: (h, a = m.anchor) => { el.innerHTML = h; m.anchor = a; this.#drawOne(m); },
      setPosition: (p) => { m.pos = p; this.#drawOne(m); },
      setZIndex: (z) => { m.z = z; this.#drawOne(m); },
    };
  }
  drawPath(coords, color = '#3d7bfd') {
    const line = new this.g.Polyline({ path: coords.map(([lat, lng]) => ({ lat, lng })), strokeColor: color, strokeOpacity: 0.85, strokeWeight: 6, map: this.map });
    return () => line.setMap(null);
  }
  onIdle(cb) { this.map.addListener('idle', cb); }
  onDragStart(cb) { this.map.addListener('dragstart', cb); }
}

// 키 없이도 동작 확인용 간단 지도 (격자 배경 + 드래그 / 휠 / 핀치 확대)
class DemoMap {
  constructor(el, center) {
    this.kind = 'demo';
    this.center = { ...center };
    this.mpp = 3; // meters per pixel
    this.markers = new Set();
    this.paths = new Set();
    this.idle = [];
    this.dragStart = [];
    this.root = document.createElement('div');
    this.root.className = 'demo-map';
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'demo-paths');
    this.layer = document.createElement('div');
    this.layer.className = 'layer';
    this.root.append(this.svg, this.layer);
    const badge = document.createElement('div');
    badge.className = 'demo-badge';
    badge.textContent = '데모 지도 · .env에 GOOGLE_MAPS_KEY를 넣으면 구글 지도로 바뀝니다';
    el.append(this.root, badge);
    this.#bind();
    window.addEventListener('resize', () => { this.#render(); this.#fireIdle(); });
    requestAnimationFrame(() => this.#fireIdle());
  }
  #k() { return 111320; }
  #project({ lat, lng }) {
    const w = this.root.clientWidth, h = this.root.clientHeight, k = this.#k();
    return {
      x: ((lng - this.center.lng) * k * Math.cos((this.center.lat * Math.PI) / 180)) / this.mpp + w / 2,
      y: (-(lat - this.center.lat) * k) / this.mpp + h / 2,
    };
  }
  #fireIdle() { clearTimeout(this.idleT); this.idleT = setTimeout(() => this.idle.forEach((f) => f()), 120); }
  #bind() {
    const pts = new Map();
    let start = null;
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.layer > div')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.root.setPointerCapture(e.pointerId);
      start = { pts: new Map(pts), c: { ...this.center }, mpp: this.mpp, moved: false };
    });
    this.root.addEventListener('pointermove', (e) => {
      if (!start || !pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...pts.values()];
      const [a0, b0] = [...start.pts.values()];
      if (b && b0) {
        const d = Math.hypot(a.x - b.x, a.y - b.y), d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y);
        this.mpp = Math.min(40, Math.max(0.5, start.mpp * (d0 / d)));
      } else {
        const dx = a.x - a0.x, dy = a.y - a0.y;
        if (!start.moved && Math.abs(dx) + Math.abs(dy) > 3) { start.moved = true; this.dragStart.forEach((f) => f()); }
        const k = this.#k();
        this.center.lat = start.c.lat + (dy * this.mpp) / k;
        this.center.lng = start.c.lng - (dx * this.mpp) / (k * Math.cos((start.c.lat * Math.PI) / 180));
      }
      this.#render();
    });
    const end = (e) => {
      pts.delete(e.pointerId);
      if (!pts.size) { start = null; this.#fireIdle(); } else start = { pts: new Map(pts), c: { ...this.center }, mpp: this.mpp, moved: true };
    };
    this.root.addEventListener('pointerup', end);
    this.root.addEventListener('pointercancel', end);
    this.root.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.mpp = Math.min(40, Math.max(0.5, this.mpp * (e.deltaY > 0 ? 1.2 : 1 / 1.2)));
      this.#render();
      this.#fireIdle();
    }, { passive: false });
  }
  #render() {
    const size = Math.max(20, 200 / this.mpp);
    const o = this.#project({ lat: 0, lng: 0 });
    this.root.style.backgroundSize = `${size}px ${size}px`;
    this.root.style.backgroundPosition = `${o.x % size}px ${o.y % size}px`;
    for (const m of this.markers) {
      const { x, y } = this.#project(m.pos);
      m.el.style.transform = `translate(${x - m.anchor[0]}px, ${y - m.anchor[1]}px)`;
      m.el.style.zIndex = m.z;
    }
    for (const p of this.paths) p.el.setAttribute('points', p.coords.map(([lat, lng]) => { const q = this.#project({ lat, lng }); return `${q.x},${q.y}`; }).join(' '));
  }
  setCenter(p) { this.center = { ...p }; this.#render(); this.#fireIdle(); }
  getCenter() { return { ...this.center }; }
  getZoom() { return Math.log2((156543 * Math.cos((this.center.lat * Math.PI) / 180)) / this.mpp); }
  getBounds() {
    const k = this.#k();
    const hw = (this.root.clientWidth / 2) * this.mpp, hh = (this.root.clientHeight / 2) * this.mpp;
    const dLat = hh / k, dLng = hw / (k * Math.cos((this.center.lat * Math.PI) / 180));
    return { n: this.center.lat + dLat, s: this.center.lat - dLat, e: this.center.lng + dLng, w: this.center.lng - dLng };
  }
  fitBounds(points) {
    if (!points.length) return;
    const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
    this.center = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
    const hM = (Math.max(...lats) - Math.min(...lats)) * this.#k();
    const wM = (Math.max(...lngs) - Math.min(...lngs)) * this.#k() * Math.cos((this.center.lat * Math.PI) / 180);
    this.mpp = Math.min(40, Math.max(0.8, hM / (this.root.clientHeight * 0.45), wM / (this.root.clientWidth * 0.8)));
    this.#render();
    this.#fireIdle();
  }
  addMarker({ lat, lng, html, anchor = [0, 0], zIndex = 1, onClick }) {
    const el = document.createElement('div');
    el.innerHTML = html;
    if (onClick) el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    const m = { el, pos: { lat, lng }, anchor, z: zIndex };
    this.layer.appendChild(el);
    this.markers.add(m);
    this.#render();
    return {
      remove: () => { el.remove(); this.markers.delete(m); },
      setContent: (h, a = m.anchor) => { el.innerHTML = h; m.anchor = a; this.#render(); },
      setPosition: (p) => { m.pos = p; this.#render(); },
      setZIndex: (z) => { m.z = z; this.#render(); },
    };
  }
  drawPath(coords, color = '#3d7bfd') {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    el.setAttribute('stroke', color);
    this.svg.appendChild(el);
    const p = { el, coords };
    this.paths.add(p);
    this.#render();
    return () => { el.remove(); this.paths.delete(p); };
  }
  onIdle(cb) { this.idle.push(cb); }
  onDragStart(cb) { this.dragStart.push(cb); }
}
