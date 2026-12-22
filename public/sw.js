// 항상 서버에서 최신 파일을 먼저 받아오고(바뀐 게 없으면 금방 끝남), 인터넷이 안 될 때만 저장본을 씀.
// 홈 화면 앱이 예전 파일을 계속 쓰는 문제 방지
const CACHE = 'matzip-files';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req.url, copy)); }
        return res;
      })
      .catch(() => caches.match(req.url).then((r) => r || Response.error())),
  );
});
