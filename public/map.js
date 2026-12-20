// 지도 어댑터: 네이버 지도 (키 있을 때) / 데모 지도 (키 없을 때)
// 공통 인터페이스: setCenter, getCenter, addMarker -> { remove, setContent, el }, onMoved

export async function createMap(el, { ncpKeyId, center }) {
  if (ncpKeyId) {
    try {
      await loadNaverScript(ncpKeyId);
      return new NaverMap(el, center);
    } catch (e) {
      console.warn('네이버 지도를 불러오지 못해 데모 지도로 전환합니다:', e);
    }
  }
  return new DemoMap(el, center);
}

function loadNaverScript(keyId) {
  return new Promise((resolve, reject) => {
    if (window.naver?.maps) return resolve();
    window.navermap_authFailure = () => reject(new Error('네이버 지도 인증 실패 (Client ID / 서비스 URL 확인)'));
    const s = document.createElement('script');
    s.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(keyId)}`;
    s.onload = () => (window.naver?.maps ? resolve() : reject(new Error('naver.maps 없음')));
    s.onerror = () => reject(new Error('스크립트 로드 실패'));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('timeout')), 10000);
  });
}

class NaverMap {
  constructor(el, center) {
    const n = window.naver.maps;
    this.n = n;
    this.map = new n.Map(el, {
      center: new n.LatLng(center.lat, center.lng),
      zoom: 15,
      scaleControl: false,
      mapDataControl: false,
      logoControlOptions: { position: n.Position.BOTTOM_LEFT },
    });
    this.kind = 'naver';
  }
  setCenter({ lat, lng }, zoom) {
    this.map.panTo(new this.n.LatLng(lat, lng));
    if (zoom) this.map.setZoom(zoom);
  }
  getCenter() {
    const c = this.map.getCenter();
    return { lat: c.lat(), lng: c.lng() };
  }
  fitBounds(points) {
    if (!points.length) return;
    const b = new this.n.LatLngBounds();
    points.forEach((p) => b.extend(new this.n.LatLng(p.lat, p.lng)));
    this.map.fitBounds(b, { top: 160, right: 40, bottom: window.innerHeight * 0.48, left: 40 });
  }
  addMarker({ lat, lng, html, anchor = [0, 0], zIndex = 1, onClick }) {
    const n = this.n;
    const marker = new n.Marker({
      position: new n.LatLng(lat, lng),
      map: this.map,
      zIndex,
      icon: { content: html, anchor: new n.Point(anchor[0], anchor[1]) },
    });
    if (onClick) n.Event.addListener(marker, 'click', onClick);
    return {
      remove: () => marker.setMap(null),
      setContent: (h, a = anchor) => marker.setIcon({ content: h, anchor: new n.Point(a[0], a[1]) }),
      setZIndex: (z) => marker.setZIndex(z),
      setPosition: (p) => marker.setPosition(new n.LatLng(p.lat, p.lng)),
    };
  }
  onMoved(cb) {
    this.n.Event.addListener(this.map, 'dragend', cb);
    this.n.Event.addListener(this.map, 'zoom_changed', cb);
  }
}

// 키 없이도 동작 확인용 간단 지도 (격자 배경 + 드래그/휠 확대)
class DemoMap {
  constructor(el, center) {
    this.kind = 'demo';
    this.center = { ...center };
    this.mpp = 4; // meters per pixel
    this.markers = new Set();
    this.listeners = [];
    this.root = document.createElement('div');
    this.root.className = 'demo-map';
    this.layer = document.createElement('div');
    this.layer.className = 'layer';
    this.root.appendChild(this.layer);
    const badge = document.createElement('div');
    badge.className = 'demo-badge';
    badge.textContent = '데모 지도 · .env에 NCP_KEY_ID를 넣으면 네이버 지도로 바뀝니다';
    el.appendChild(this.root);
    el.appendChild(badge);
    this.#bind();
    window.addEventListener('resize', () => this.#render());
  }
  #project({ lat, lng }) {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    const k = 111320;
    const x = ((lng - this.center.lng) * k * Math.cos((this.center.lat * Math.PI) / 180)) / this.mpp + w / 2;
    const y = (-(lat - this.center.lat) * k) / this.mpp + h / 2;
    return { x, y };
  }
  #bind() {
    let drag = null;
    this.root.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.layer > div')) return;
      drag = { x: e.clientX, y: e.clientY, c: { ...this.center }, moved: false };
      this.root.setPointerCapture(e.pointerId);
    });
    this.root.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      const k = 111320;
      this.center.lat = drag.c.lat + (dy * this.mpp) / k;
      this.center.lng = drag.c.lng - (dx * this.mpp) / (k * Math.cos((drag.c.lat * Math.PI) / 180));
      this.#render();
    });
    this.root.addEventListener('pointerup', () => {
      if (drag?.moved) this.listeners.forEach((f) => f());
      drag = null;
    });
    this.root.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.mpp = Math.min(40, Math.max(0.5, this.mpp * (e.deltaY > 0 ? 1.2 : 1 / 1.2)));
      this.#render();
      this.listeners.forEach((f) => f());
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
  }
  setCenter(p) { this.center = { ...p }; this.#render(); }
  getCenter() { return { ...this.center }; }
  fitBounds(points) {
    if (!points.length) return;
    const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
    this.center = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
    const hM = (Math.max(...lats) - Math.min(...lats)) * 111320;
    const wM = (Math.max(...lngs) - Math.min(...lngs)) * 111320 * Math.cos((this.center.lat * Math.PI) / 180);
    this.mpp = Math.max(0.8, hM / (this.root.clientHeight * 0.45), wM / (this.root.clientWidth * 0.8));
    this.#render();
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
      setContent: (h, a = anchor) => { el.innerHTML = h; m.anchor = a; this.#render(); },
      setZIndex: (z) => { m.z = z; this.#render(); },
      setPosition: (p) => { m.pos = p; this.#render(); },
    };
  }
  onMoved(cb) { this.listeners.push(cb); }
}
