import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalizeBriefing, recentKeys, fileKey, relevanceLabel } from '../public/icis-data.js';

const DIR = fileURLToPath(new URL('../public/data/icis/', import.meta.url));

test('예시 파일이 형식에 맞음', async () => {
  const b = normalizeBriefing(JSON.parse(await readFile(DIR + '_example.json', 'utf8')));
  assert.equal(b.date, '2026-12-23');
  assert.equal(b.summary.length, 3);
  assert.equal(b.ranking[0].rank, 5); // 관련성 5가 맨 위
  assert.equal(b.ranking[0].relevance, 5);
  assert.deepEqual(b.ranking.slice(1, 4).map((r) => r.rank), [1, 3, 4]); // 관련성 4끼리는 rank 순
  assert.equal(b.ranking.at(-1).rank, 6);
  assert.equal(b.actions[0].isNew, true);
  assert.equal(b.links[0].relevance, 5);
  assert.match(b.links[0].url, /^https:\/\/subscriber\.icis\.com\//);
  assert.equal(b.news.length, 0);
  assert.equal(b.kind, 'daily');
  assert.deepEqual([...new Set(b.sections.map((x) => x.group))], ['품목별 동향', '지역별 시장', '공급 이벤트 트래커', '다음 주 일정·리스크']);
  assert.equal(b.sections[1].items[1].partner, true);
  assert.equal(b.sections[1].items[1].links.length, 2);
  assert.equal(b.makers.length, 3);
  assert.deepEqual([b.coverage.seen, b.coverage.included], [120, 64]);
});

test('주간 파일, 시장 상세·제조사표·누락 점검 정리', () => {
  const b = normalizeBriefing({
    kind: 'weekly', period: '12/14~12/18', date: '2026-12-18', summary: ['a'],
    sections: [{ items: [{ text: '내용', links: ['https://x.example/', 'http://bad.example/', { url: 'https://y.example/' }] }, {}] }, { group: 'g', items: [] }],
    makers: [{ company: 'A', detail: 'd' }, { company: 'B' }],
    coverage: { seen: '447', included: 'x' },
  }, '20261218');
  assert.equal(b.kind, 'weekly');
  assert.equal(b.period, '12/14~12/18');
  assert.equal(b.sections.length, 1);
  assert.equal(b.sections[0].group, '시장 상세');
  assert.deepEqual(b.sections[0].items[0].links, ['https://x.example/', 'https://y.example/']);
  assert.deepEqual(b.makers, [{ region: '기타', company: 'A', detail: 'd', partner: false, links: [] }]);
  assert.deepEqual(b.coverage, { seen: 447, included: null, note: '' });
});

test('관련성: 1~5로 맞추고 없으면 0, 높은 순 정렬', () => {
  const b = normalizeBriefing({
    date: '2026-12-23',
    summary: ['a'],
    ranking: [{ rank: 1, issue: 'a' }, { rank: 2, issue: 'b', relevance: 9 }, { rank: 3, issue: 'c', relevance: '3' }],
    links: [{ url: 'https://x.example/1' }, { url: 'https://x.example/2', relevance: 4 }],
  });
  assert.deepEqual(b.ranking.map((r) => [r.rank, r.relevance]), [[2, 5], [3, 3], [1, 0]]);
  assert.deepEqual(b.links.map((l) => l.url.at(-1)), ['2', '1']);
  assert.deepEqual(relevanceLabel(5), { level: 'hi', text: '관련성 높음' });
  assert.equal(relevanceLabel(3).level, 'mid');
  assert.equal(relevanceLabel(1).level, 'lo');
  assert.equal(relevanceLabel(0), null);
});

test('news: 제목과 https 링크가 없는 항목은 버림', () => {
  const b = normalizeBriefing({
    date: '2026-12-23',
    summary: ['a'],
    news: [{ title: '제목', url: 'http://x.example/' }, { url: 'https://x.example/' }, { title: 'ok', url: 'https://x.example/', source: 'Argus' }],
  });
  assert.deepEqual(b.news, [{ title: 'ok', source: 'Argus', url: 'https://x.example/', product: '', summary: '', relevance: 0, business: '', why: '' }]);
  assert.deepEqual(normalizeBriefing({ date: '2026-12-23', summary: ['a'] }).news, []);
});

test('data/icis 폴더의 모든 YYYYMMDD(-weekly).json 이 형식에 맞음', async () => {
  for (const f of await readdir(DIR)) {
    const m = f.match(/^(\d{8})(-weekly)?\.json$/);
    if (!m) continue;
    const raw = JSON.parse(await readFile(DIR + f, 'utf8'));
    assert.doesNotThrow(() => normalizeBriefing(raw, m[1]), f);
  }
});

test('필수 항목이 없거나 날짜가 파일 이름과 다르면 오류', () => {
  assert.throws(() => normalizeBriefing({ summary: ['a'] }), /date/);
  assert.throws(() => normalizeBriefing({ date: '2026-12-23', summary: [] }), /summary/);
  assert.throws(() => normalizeBriefing({ date: '2026-12-23', summary: ['a'] }, '20261224'), /파일 이름/);
  assert.throws(() => normalizeBriefing([]), /객체/);
});

test('https가 아닌 링크와 빈 행은 버림, title이 없으면 첫 줄', () => {
  const b = normalizeBriefing({
    date: '2026-12-23',
    summary: ['첫 줄', '둘째 줄'],
    links: [{ title: 'x', url: 'javascript:alert(1)' }, { url: 'https://a.example/' }],
    ranking: [{}, { product: 'PP', issue: 'T/A' }],
    prices: [{ name: 'Brent' }],
  });
  assert.equal(b.title, '첫 줄');
  assert.deepEqual(b.links, [{ title: 'https://a.example/', url: 'https://a.example/', source: '', relevance: 0, business: '' }]);
  assert.equal(b.ranking.length, 1);
  assert.equal(b.ranking[0].rank, 2);
  assert.equal(b.prices.length, 0);
});

test('최근 날짜 파일 이름 목록', () => {
  const today = new Date(2026, 0, 2);
  assert.equal(fileKey(today), '20260102');
  assert.deepEqual(recentKeys(today, 0, 3), ['20260102', '20260101', '20251231']);
  assert.deepEqual(recentKeys(today, 3, 1), ['20251230']);
});
