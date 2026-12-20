import test from 'node:test';
import assert from 'node:assert/strict';
import { openStatus, fromSimple, fromGooglePeriods } from '../public/hours.js';

// 2026-12-20 은 일요일. 요일 d(0=일), 시:분 으로 날짜 만들기
const at = (d, h, m = 0) => new Date(2026, 11, 20 + d, h, m);

const lunchDinner = fromSimple({ open: '11:00', close: '21:00', breakStart: '15:00', breakEnd: '17:00', closedDays: [1] });
const lateNight = fromSimple({ open: '17:00', close: '02:00', closedDays: [0] });

test('일반 영업 / 곧 마감 / 마감', () => {
  assert.equal(openStatus(lunchDinner, at(2, 12)).code, 'open');
  assert.equal(openStatus(lunchDinner, at(2, 20, 30)).code, 'soon');
  assert.match(openStatus(lunchDinner, at(2, 21, 30)).text, /영업 종료 · 내일 11:00/);
  assert.match(openStatus(lunchDinner, at(2, 9)).text, /영업 전 · 11:00/);
});

test('브레이크타임', () => {
  const s = openStatus(lunchDinner, at(3, 16));
  assert.equal(s.code, 'break');
  assert.match(s.text, /17:00 재오픈/);
});

test('휴무일', () => {
  assert.match(openStatus(lunchDinner, at(1, 12)).text, /오늘\(월\) 휴무 · 내일 11:00/);
});

test('새벽 마감 (전날 영업이 이어짐)', () => {
  assert.equal(openStatus(lateNight, at(1, 1)).code, 'closed'); // 월 01:00 ← 일요일 휴무라 일요일 밤 영업 없음
  assert.equal(openStatus(lateNight, at(2, 1)).code, 'soon'); // 화 01:00 ← 월요일 밤 영업
  assert.equal(openStatus(lateNight, at(0, 1)).code, 'soon'); // 일 01:00 ← 토요일 영업
  assert.equal(openStatus(lateNight, at(1, 3)).code, 'closed');
  assert.match(openStatus(lateNight, at(2, 3)).text, /영업 전 · 17:00/); // 새벽 마감 후는 브레이크가 아님
  assert.match(openStatus(lateNight, at(0, 20)).text, /휴무/); // 일요일 저녁
});

test('구글 periods: 24시간 / 주 경계 넘김', () => {
  assert.equal(openStatus(fromGooglePeriods([{ open: { day: 0, hour: 0, minute: 0 } }]), at(3, 4)).text, '24시간 영업');
  const sat = fromGooglePeriods([{ open: { day: 6, hour: 18, minute: 0 }, close: { day: 0, hour: 3, minute: 0 } }]);
  assert.equal(openStatus(sat, at(0, 2)).code, 'soon');
  assert.equal(openStatus(sat, at(6, 19)).code, 'open');
  assert.match(openStatus(sat, at(2, 12)).text, /토요일 18:00 오픈/);
});

test('정보 없음', () => {
  assert.equal(openStatus([], at(0, 12)).code, 'unknown');
});

import { parseOsmHours } from '../public/hours.js';

test('OSM 영업시간 해석', () => {
  const h = parseOsmHours('Mo-Fr 11:00-15:00,17:00-22:00; Sa 12:00-20:00; Su off');
  assert.equal(openStatus(h.periods, at(1, 12)).code, 'open'); // 월 12시
  assert.equal(openStatus(h.periods, at(1, 16)).code, 'break'); // 월 16시
  assert.match(openStatus(h.periods, at(0, 12)).text, /휴무/); // 일요일
  assert.equal(openStatus(h.periods, at(6, 19, 30)).code, 'soon'); // 토 19:30
  assert.equal(h.text[0], '월요일: 11:00~15:00, 17:00~22:00');
  assert.equal(h.text[6], '일요일: 휴무일');
});

test('OSM: 매일 / 24/7 / 새벽 / 모르는 형식', () => {
  assert.equal(openStatus(parseOsmHours('10:00-22:00').periods, at(3, 21)).code, 'soon');
  assert.equal(openStatus(parseOsmHours('24/7').periods, at(3, 3)).text, '24시간 영업');
  const late = parseOsmHours('Tu-Su 18:00-02:00');
  assert.equal(openStatus(late.periods, at(3, 1)).code, 'soon'); // 수 01시 ← 화요일 밤 영업
  assert.equal(openStatus(late.periods, at(2, 1)).code, 'closed'); // 화 01시 ← 월요일 휴무
  assert.equal(parseOsmHours('sunrise-sunset'), null);
  assert.equal(parseOsmHours(''), null);
  assert.ok(parseOsmHours('Mo-Sa 09:00-21:00; PH off'));
});
