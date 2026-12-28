import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { normalizeBriefing, recentKeys, fileKey } from '../public/icis-data.js';

const DIR = fileURLToPath(new URL('../public/data/icis/', import.meta.url));

test('예시 파일이 형식에 맞음', async () => {
  const b = normalizeBriefing(JSON.parse(await readFile(DIR + '_example.json', 'utf8')));
  assert.equal(b.date, '2026-12-23');
  assert.equal(b.summary.length, 3);
  assert.equal(b.ranking[0].rank, 1);
  assert.equal(b.actions[0].isNew, true);
  assert.equal(b.links[0].url, 'https://subscriber.icis.com/news/');
  assert.equal(b.ranking[2].source, 'Reuters');
  assert.equal(b.news.length, 2);
  assert.equal(b.news[0].source, 'Reuters');
});

test('news: 제목과 https 링크가 없는 항목은 버림', () => {
  const b = normalizeBriefing({
    date: '2026-12-23',
    summary: ['a'],
    news: [{ title: '제목', url: 'http://x.example/' }, { url: 'https://x.example/' }, { title: 'ok', url: 'https://x.example/', source: 'Argus' }],
  });
  assert.deepEqual(b.news, [{ title: 'ok', source: 'Argus', url: 'https://x.example/', product: '', summary: '' }]);
  assert.deepEqual(normalizeBriefing({ date: '2026-12-23', summary: ['a'] }).news, []);
});

test('data/icis 폴더의 모든 YYYYMMDD.json 이 형식에 맞음', async () => {
  for (const f of await readdir(DIR)) {
    const m = f.match(/^(\d{8})\.json$/);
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
  assert.deepEqual(b.links, [{ title: 'https://a.example/', url: 'https://a.example/', source: '' }]);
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
