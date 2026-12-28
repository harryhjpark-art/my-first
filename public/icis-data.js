// ICIS 브리핑 데이터 형식 (브라우저와 테스트가 같이 씀)
// 파일 위치: 데일리 public/data/icis/YYYYMMDD.json, 주간 public/data/icis/YYYYMMDD-weekly.json (YYYYMMDD = 작성일)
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
// 관련성: 1~5 정수, 없거나 이상하면 0
const relevanceOf = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(5, Math.max(0, n)) : 0; };
// 관련성 → 표시 이름
export function relevanceLabel(r) {
  if (r >= 4) return { level: 'hi', text: '관련성 높음' };
  if (r === 3) return { level: 'mid', text: '관련성 보통' };
  if (r >= 1) return { level: 'lo', text: '관련성 낮음' };
  return null;
}
const urls = (v) => arr(typeof v === 'string' ? [v] : v).map((u) => httpsUrl(typeof u === 'string' ? u : u?.url)).filter(Boolean);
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

  // 중요도 순위: S&C 사업 관련성(relevance) 높은 순, 같으면 rank 순
  const ranking = arr(raw.ranking).map((r, i) => ({
    rank: Number.isFinite(Number(r?.rank)) && str(r?.rank) ? Number(r.rank) : i + 1,
    product: str(r?.product),
    issue: str(r?.issue),
    impact: str(r?.impact),
    action: str(r?.action),
    source: str(r?.source),
    relevance: relevanceOf(r?.relevance),
    business: str(r?.business),
  })).filter((r) => r.product || r.issue)
    .sort((a, b) => b.relevance - a.relevance || a.rank - b.rank);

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

  // 기사 링크: 관련성 높은 순 (같으면 원래 순서)
  const links = arr(raw.links).map((l, i) => ({
    title: str(l?.title), url: httpsUrl(l?.url), source: str(l?.source),
    relevance: relevanceOf(l?.relevance), business: str(l?.business), i,
  })).filter((l) => l.url)
    .sort((a, b) => b.relevance - a.relevance || a.i - b.i)
    .map(({ i, ...l }) => ({ ...l, title: l.title || l.url }));

  // ICIS 밖의 공개 석유화학 뉴스 (선택). S&C 사업 관련성(relevance 5=가장 높음 ~ 1) 높은 순으로 정렬
  const news = arr(raw.news).map((n, i) => ({
    title: str(n?.title),
    source: str(n?.source),
    url: httpsUrl(n?.url),
    product: str(n?.product),
    summary: str(n?.summary),
    relevance: relevanceOf(n?.relevance),
    business: str(n?.business),
    why: str(n?.why),
    i,
  })).filter((n) => n.title && n.url)
    .sort((a, b) => b.relevance - a.relevance || a.i - b.i)
    .map(({ i, ...n }) => n);

  // 시장 상세 (품목별 동향, 지역별 시장, 공급 이벤트, 일정 등): 그룹 > 소제목 > 항목
  const sections = arr(raw.sections).map((sec) => ({
    group: str(sec?.group) || '시장 상세',
    title: str(sec?.title),
    items: arr(sec?.items).map((it) => ({
      label: str(it?.label),
      text: str(it?.text),
      partner: it?.partner === true,
      links: urls(it?.links),
    })).filter((it) => it.text || it.label),
  })).filter((sec) => sec.items.length);

  // 제조사 현황표
  const makers = arr(raw.makers).map((m) => ({
    region: str(m?.region) || '기타',
    company: str(m?.company),
    detail: str(m?.detail),
    partner: m?.partner === true,
    links: urls(m?.links),
  })).filter((m) => m.company && m.detail);

  // 누락 점검: 확인한 ICIS 기사 수 / 브리핑에 반영한 기사 수
  const cov = raw.coverage && typeof raw.coverage === 'object' ? raw.coverage : {};
  const count = (v) => (Number.isFinite(Number(v)) && str(v) ? Math.max(0, Math.round(Number(v))) : null);
  const coverage = { seen: count(cov.seen), included: count(cov.included), note: str(cov.note) };

  if (errors.length) throw new Error(errors.join(' / '));
  return {
    version: Number(raw.version) || 1,
    kind: raw.kind === 'weekly' ? 'weekly' : 'daily',
    period: str(raw.period),
    date,
    title: str(raw.title) || summary[0],
    summary,
    ranking,
    actions,
    prices,
    links,
    news,
    sections,
    makers,
    coverage,
  };
}
