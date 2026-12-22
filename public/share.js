// 리스트 공유: 서버 저장 없이 링크(#s=...) 안에 압축해서 담습니다.
// 받는 사람은 링크만 열면 지도에서 깃발/메모를 보고 자기 리스트에 담을 수 있어요.

const b64url = {
  encode(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  },
};

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

const FLAG_CODES = { great: 'g', again: 'a', never: 'n', pricey: 'p', meh: 'm', want: 'w' }; // 기존 링크 호환: 글자 바꾸지 말 것
const FLAG_FROM = Object.fromEntries(Object.entries(FLAG_CODES).map(([k, v]) => [v, k]));
const TAG_CODES = { date: 'd', client: 'c' }; // 기존 링크 호환: 글자 바꾸지 말 것
const TAG_FROM = Object.fromEntries(Object.entries(TAG_CODES).map(([k, v]) => [v, k]));
const r5 = (x) => Math.round(x * 1e5) / 1e5;

export async function encodeShare({ from, title, places }) {
  const data = {
    v: 1,
    f: from,
    t: title,
    p: places.map((p) => [p.id, p.name, r5(p.lat), r5(p.lng), FLAG_CODES[p.flag] || '', p.memo || '', p.category || '', p.address || '', p.myScore || 0, p.myParking === 'yes' ? 1 : p.myParking === 'no' ? 2 : 0, (p.tags || []).map((t) => TAG_CODES[t] || '').join('')]),
  };
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw'));
  return `${location.origin}${location.pathname}#s=${b64url.encode(bytes)}`;
}

export async function decodeShare(hash) {
  const m = /[#&]s=([\w-]+)/.exec(hash);
  if (!m) return null;
  const bytes = await pipe(b64url.decode(m[1]), new DecompressionStream('deflate-raw'));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (data.v !== 1 || !Array.isArray(data.p)) throw new Error('지원하지 않는 공유 링크');
  return {
    from: String(data.f || '친구').slice(0, 30),
    title: String(data.t || '').slice(0, 60),
    places: data.p.slice(0, 500).map(([id, name, lat, lng, f, memo, category, address, score, park, tags]) => ({
      id: String(id), name: String(name), lat: Number(lat), lng: Number(lng),
      flag: FLAG_FROM[f] || null, memo: String(memo || ''), category: String(category || ''), address: String(address || ''),
      score: Math.min(5, Math.max(0, Number(score) || 0)), parking: park === 1 ? 'yes' : park === 2 ? 'no' : null,
      tags: [...String(tags || '')].map((c) => TAG_FROM[c]).filter(Boolean),
    })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)),
  };
}

// 휴대폰이면 공유 시트(카카오톡, 메시지 등), 아니면 클립보드 복사
export async function shareLink({ title, text, url }) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    window.prompt('아래 링크를 복사해서 보내세요', url);
    return 'prompted';
  }
}
