// ICIS 데일리 브리핑 데이터 형식 (브라우저와 테스트가 같이 씀)
// 파일 위치: public/data/icis/YYYYMMDD.json  (예: public/data/icis/20261223.json)
// 형식 설명과 예시: public/data/icis/README.md, public/data/icis/_example.json

export const DATA_DIR = 'data/icis/';

// Date → 'YYYYMMDD' (기기 현지 날짜 기준)
export function fileKey(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

// 오늘부터 거꾸로 start일 뒤 ~ start+count일 뒤까지의 파일 이름 목록
export function recentKeys(today, start, count) {
  const keys = [];
  for (let i = start; i < start + count; i++) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    keys.push(fileKey(d));
  }
  return keys;
}

const str = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const arr = (v) => (Array.isArray(v) ? v : []);
const httpsUrl = (v) => (typeof v === 'string' && /^https:\/\//.test(v.trim()) ? v.trim() : '');

// 받은 JSON을 화면에 쓸 모양으로 정리. 꼭 필요한 값이 없으면 오류 목록과 함께 throw.
// key: 파일 이름의 YYYYMMDD (date와 맞는지 확인용, 없어도 됨)
export function normalizeBriefing(raw, key = '') {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('JSON 객체가 아닙니다');

  const date = str(raw.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push('date는 "YYYY-MM-DD" 형식이어야 합니다');
  else if (key && date.replaceAll('-', '') !== key) errors.push(`date(${date})가 파일 이름(${key})과 다릅니다`);

  const summary = arr(raw.summary).map(str).filter(Boolean);
  if (!summary.length) errors.push('summary(핵심 3줄)가 비어 있습니다');

  const ranking = arr(raw.ranking).map((r, i) => ({
    rank: Number.isFinite(Number(r?.rank)) && str(r?.rank) ? Number(r.rank) : i + 1,
    product: str(r?.product),
    issue: str(r?.issue),
    impact: str(r?.impact),
    action: str(r?.action),
    source: str(r?.source),
  })).filter((r) => r.product || r.issue);

  const actions = arr(raw.actions).map((a) => ({
    who: str(a?.who),
    what: str(a?.what),
    due: str(a?.due),
    isNew: a?.isNew === true,
  })).filter((a) => a.what);

  const prices = arr(raw.prices).map((p) => ({
    name: str(p?.name),
    value: str(p?.value),
    change: str(p?.change),
  })).filter((p) => p.name && p.value);

  const links = arr(raw.links).map((l) => ({ title: str(l?.title), url: httpsUrl(l?.url), source: str(l?.source) }))
    .filter((l) => l.url).map((l) => ({ ...l, title: l.title || l.url }));

  // ICIS 밖의 공개 석유화학 뉴스 (선택)
  const news = arr(raw.news).map((n) => ({
    title: str(n?.title),
    source: str(n?.source),
    url: httpsUrl(n?.url),
    product: str(n?.product),
    summary: str(n?.summary),
  })).filter((n) => n.title && n.url);

  if (errors.length) throw new Error(errors.join(' / '));
  return {
    version: Number(raw.version) || 1,
    date,
    title: str(raw.title) || summary[0],
    summary,
    ranking,
    actions,
    prices,
    links,
    news,
  };
}
