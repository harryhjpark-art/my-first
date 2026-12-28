// ICIS 데일리 브리핑 화면: public/data/icis/YYYYMMDD.json 파일을 최근 날짜부터 찾아서 보여줌
import { DATA_DIR, recentKeys, normalizeBriefing } from './icis-data.js';

const PAGE_DAYS = 21; // 한 번에 찾는 날짜 수
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let searched = 0; // 지금까지 찾은 날짜 수
let found = 0;

async function load(key) {
  const res = await fetch(`${DATA_DIR}${key}.json`, { cache: 'no-cache' }).catch(() => null);
  if (!res || !res.ok) return null; // 그날 파일 없음
  try {
    return { key, data: normalizeBriefing(await res.json(), key) };
  } catch (e) {
    return { key, error: e.message };
  }
}

// 출처 표시 (ICIS가 아닌 곳만)
const src = (s) => (s && !/^icis$/i.test(s) ? ` <span class="src">${esc(s)}</span>` : '');

function dateLabel(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${y}년 ${m}월 ${d}일 (${WD[dt.getDay()]})`;
}

function table(cls, head, rows) {
  if (!rows.length) return '';
  return `<div class="scroll"><table class="${cls}"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td data-l="${esc(head[i])}"${i === 0 ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function render(b, open) {
  const el = document.createElement('details');
  el.className = 'brief';
  el.open = open;
  el.id = `d${b.date.replaceAll('-', '')}`;
  el.innerHTML = `
    <summary>
      <div class="date">${esc(dateLabel(b.date))}</div>
      <h2>${esc(b.title)}</h2>
      <ol class="sum">${b.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    </summary>
    ${b.ranking.length ? '<h3>중요도 순위</h3>' : ''}
    ${table('stack', ['순위', '제품', '이슈', '영향', 'S&C 액션'],
      b.ranking.map((r) => [esc(r.rank), esc(r.product), esc(r.issue) + src(r.source), esc(r.impact), esc(r.action)]))}
    ${b.actions.length ? '<h3>액션 아이템</h3>' : ''}
    ${table('stack', ['누구에게', '무엇을', '언제까지'],
      b.actions.map((a) => [esc(a.who), esc(a.what) + (a.isNew ? '<span class="new">신규</span>' : ''), esc(a.due)]))}
    ${b.prices.length ? '<h3>가격 지표</h3>' : ''}
    ${table('', ['지표', '수치', '변동'], b.prices.map((p) => [esc(p.name), esc(p.value), esc(p.change)]))}
    ${b.links.length ? `<h3>기사 링크</h3><ul class="links">${b.links.map((l) =>
      `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a>${src(l.source)}</li>`).join('')}</ul>` : ''}
    ${b.news.length ? `<h3>그 밖의 석유화학 뉴스</h3><ul class="news">${b.news.map((n) =>
      `<li>${n.product ? `<span class="prod">${esc(n.product)}</span>` : ''}<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>${src(n.source)}
        ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}</li>`).join('')}</ul>` : ''}`;
  // 브라우저 기본 details는 article 스타일을 안 받으므로 감싸기
  const wrap = document.createElement('article');
  wrap.append(el);
  return wrap;
}

async function more() {
  $('more').disabled = true;
  $('status').textContent = '브리핑을 찾는 중…';
  const keys = recentKeys(new Date(), searched, PAGE_DAYS);
  searched += PAGE_DAYS;
  const results = (await Promise.all(keys.map(load))).filter(Boolean); // keys가 최신순이라 결과도 최신순
  for (const r of results) {
    if (r.error) {
      const p = document.createElement('p');
      p.className = 'err';
      p.textContent = `${r.key}.json 파일을 읽지 못했습니다: ${r.error}`;
      $('list').append(p);
      continue;
    }
    $('list').append(render(r.data, found === 0));
    found++;
  }
  $('status').textContent = found
    ? `브리핑 ${found}건 (최근 ${searched}일)`
    : `최근 ${searched}일 동안 올라온 브리핑이 없습니다.`;
  $('more').hidden = false;
  $('more').disabled = false;
  if (location.hash) document.querySelector(location.hash.replace(/[^#\w]/g, ''))?.setAttribute('open', '');
}

$('more').addEventListener('click', more);
more();
