// 영업시간 계산
// 내부 형식: periods = [[open, close], ...]  (일요일 00:00부터 센 '주간 분', close > open, 최대 10080+α)
// 구글 Places의 regularOpeningHours.periods 와 직접 입력한 영업시간 모두 이 형식으로 바꿔서 계산합니다.

export const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
const WEEK = 10080;
const DAY = 1440;

const toMin = (t) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};
const hhmm = (m) => {
  const x = ((m % DAY) + DAY) % DAY;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};
const dayOf = (m) => Math.floor((((m % WEEK) + WEEK) % WEEK) / DAY);

// 구글 periods → 내부 형식
export function fromGooglePeriods(periods = []) {
  const out = [];
  for (const p of periods) {
    if (!p.open) continue;
    const o = p.open.day * DAY + (p.open.hour || 0) * 60 + (p.open.minute || 0);
    if (!p.close) return [[0, WEEK]]; // 24시간 영업
    let c = p.close.day * DAY + (p.close.hour || 0) * 60 + (p.close.minute || 0);
    if (c <= o) c += WEEK;
    out.push([o, c]);
  }
  return out;
}

// 직접 입력 { open, close, breakStart, breakEnd, closedDays } → 내부 형식
export function fromSimple(h) {
  if (!h?.open || !h?.close) return [];
  const out = [];
  for (let d = 0; d < 7; d++) {
    if (h.closedDays?.includes(d)) continue;
    const base = d * DAY;
    const o = base + toMin(h.open);
    let c = base + toMin(h.close);
    if (c <= o) c += DAY; // 새벽 마감
    if (h.breakStart && h.breakEnd) {
      const bs = base + toMin(h.breakStart);
      const be = base + toMin(h.breakEnd);
      if (bs > o && be > bs && be < c) {
        out.push([o, bs], [be, c]);
        continue;
      }
    }
    out.push([o, c]);
  }
  return out;
}

// 영업은 '시작한 날'의 영업으로 봅니다 (토 18:00~일 02:00 은 토요일 영업)
const startsIn = (o, a, b) => [o, o - WEEK, o + WEEK].some((x) => x >= a && x < b);

export function openStatus(periods, now = new Date()) {
  if (!periods?.length) return { code: 'unknown', text: '영업시간 정보 없음', open: null };
  const t = now.getDay() * DAY + now.getHours() * 60 + now.getMinutes();

  for (const [o, c] of periods) {
    if (c - o >= WEEK) return { code: 'open', text: '24시간 영업', open: true };
    for (const tt of [t, t + WEEK]) {
      if (tt >= o && tt < c) {
        const left = c - tt;
        return left <= 60
          ? { code: 'soon', text: `곧 마감 · ${hhmm(c)}${left < 60 ? ` (${left}분 남음)` : ''}`, open: true }
          : { code: 'open', text: `영업 중 · ${hhmm(c)} 마감`, open: true };
      }
    }
  }

  // 지금은 닫힘 → 다음 오픈 시각
  let wait = Infinity;
  for (const [o] of periods) {
    let d = o - t;
    while (d <= 0) d += WEEK;
    wait = Math.min(wait, d);
  }
  const next = t + wait;
  const d0 = Math.floor(t / DAY) * DAY;
  const openedEarlierToday = periods.some(([o]) => startsIn(o, d0, t));
  const opensLaterToday = next < d0 + DAY;
  const nextText = next >= d0 + 2 * DAY ? `${DAYS[dayOf(next)]}요일 ${hhmm(next)} 오픈` : `내일 ${hhmm(next)} 오픈`;

  if (opensLaterToday) {
    return openedEarlierToday
      ? { code: 'break', text: `브레이크타임 · ${hhmm(next)} 재오픈`, open: false }
      : { code: 'closed', text: `영업 전 · ${hhmm(next)} 오픈`, open: false };
  }
  if (!periods.some(([o]) => startsIn(o, d0, d0 + DAY))) {
    return { code: 'closed', text: `오늘(${DAYS[now.getDay()]}) 휴무 · ${nextText}`, open: false };
  }
  return { code: 'closed', text: `영업 종료 · ${nextText}`, open: false };
}
