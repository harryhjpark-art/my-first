// ICIS 브리핑 화면: public/data/icis/YYYYMMDD.json(데일리), YYYYMMDD-weekly.json(주간)을 최근 날짜부터 찾아서 보여줌
import { DATA_DIR, recentKeys, normalizeBriefing, relevanceLabel } from './icis-data.js';

const PAGE_DAYS = 21; // 한 번에 찾는 날짜 수
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let searched = 0; // 지금까지 찾은 날짜 수
let found = 0;

async function load(name) {
  const res = await fetch(`${DATA_DIR}${name}.json`, { cache: 'no-cache' }).catch(() => null);
  if (!res || !res.ok) return null; // 그날 파일 없음
  try {
    return { key: name, data: normalizeBriefing(await res.json(), name.slice(0, 8)) };
  } catch (e) {
    return { key: name, error: e.message };
  }
}

// 원문 링크 묶음: ICIS ICIS …
const srcLinks = (links) => links.map((u) => ` <a class="icis" href="${esc(u)}" target="_blank" rel="noopener">ICIS</a>`).join('');
const star = (p) => (p ? '<span class="star" aria-label="파트너사">★</span>' : '');

// 시장 상세: 그룹(품목별 동향, 지역별 시장 …)마다 접을 수 있는 칸
function sectionsBlock(sections) {
  if (!sections.length) return '';
  const groups = [];
  for (const sec of sections) {
    let g = groups.find((x) => x.name === sec.group);
    if (!g) groups.push(g = { name: sec.group, secs: [] });
    g.secs.push(sec);
  }
  return groups.map((g) => {
    const n = g.secs.reduce((a, sec) => a + sec.items.length, 0);
    return `<details class="grp" open><summary><h3>${esc(g.name)} <span class="h3sub">${n}건</span></h3></summary>
      ${g.secs.map((sec) => `${sec.title ? `<h4>${esc(sec.title)}</h4>` : ''}
        <ul class="items">${sec.items.map((it) => `<li>${it.label ? `<b>${star(it.partner)}${esc(it.label)}</b>${it.text ? ': ' : ''}` : star(it.partner)}${esc(it.text)}${srcLinks(it.links)}</li>`).join('')}</ul>`).join('')}
    </details>`;
  }).join('');
}

// 제조사 현황표: 지역별
function makersBlock(makers) {
  if (!makers.length) return '';
  const regions = [...new Set(makers.map((m) => m.region))];
  return `<details class="grp" open><summary><h3>제조사 현황 <span class="h3sub">${makers.length}곳 · ★ 파트너사</span></h3></summary>
    ${regions.map((r) => `<h4>${esc(r)}</h4>${table('stack', ['회사', '내용', '출처'],
      makers.filter((m) => m.region === r).map((m) => [star(m.partner) + esc(m.company), esc(m.detail), srcLinks(m.links).trim()]))}`).join('')}
  </details>`;
}

// 누락 점검 줄
function coverageLine(c) {
  if (c.seen == null && c.included == null && !c.note) return '';
  const parts = [];
  if (c.seen != null) parts.push(`ICIS 기사 ${c.seen}건 확인`);
  if (c.included != null) parts.push(`브리핑 반영 ${c.included}건`);
  if (c.note) parts.push(c.note);
  return `<p class="cov">${esc(parts.join(' · '))}</p>`;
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

// 관련성 배지 + 사업 + 제품 태그 줄
function tagRow(x, extra = '') {
  const lab = relevanceLabel(x.relevance);
  return `<div class="tagrow">${extra}
    ${lab ? `<span class="rel ${lab.level}" aria-label="${esc(lab.text)} (${x.relevance}/5)">${esc(lab.text)}<span class="meter">${'<i></i>'.repeat(x.relevance)}${'<b></b>'.repeat(5 - x.relevance)}</span></span>` : ''}
    ${x.business ? `<span class="biz">${esc(x.business)}</span>` : ''}
    ${x.product ? `<span class="prod">${esc(x.product)}</span>` : ''}
  </div>`;
}

// 중요도 순위: S&C 관련성 높은 순 카드
function rankingSection(rows, id) {
  if (!rows.length) return '';
  const rated = rows.some((r) => r.relevance);
  const hi = rows.filter((r) => r.relevance >= 4).length;
  return `<h3>중요도 순위 ${rated ? `<span class="h3sub">S&C 관련성 높은 순${hi ? ` · 높음 ${hi}건` : ''}</span>` : ''}</h3>
    <ul class="news">${rows.map((r) => {
      const lab = relevanceLabel(r.relevance);
      return `<li class="${lab ? lab.level : ''}" data-biz="${esc(r.business)}" id="${id}-r${esc(r.rank)}">
        ${tagRow(r, `<span class="rk">${esc(r.rank)}위</span>`)}
        <div class="head">${esc(r.issue)}${src(r.source)}</div>
        ${r.impact ? `<p><span class="lbl">영향</span>${esc(r.impact)}</p>` : ''}
        ${r.action ? `<p class="why"><strong>S&C 액션</strong> ${esc(r.action)}</p>` : ''}
      </li>`;
    }).join('')}</ul>`;
}

// 그 밖의 석유화학 뉴스(선택 항목): S&C 관련성 높은 순 카드
function newsSection(news) {
  if (!news.length) return '';
  const hi = news.filter((n) => n.relevance >= 4).length;
  return `<h3>그 밖의 석유화학 뉴스 <span class="h3sub">S&C 관련성 높은 순${hi ? ` · 높음 ${hi}건` : ''}</span></h3>
    <ul class="news">${news.map((n) => {
      const lab = relevanceLabel(n.relevance);
      return `<li class="${lab ? lab.level : ''}">
        ${tagRow(n)}
        <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
        ${n.summary ? `<p>${esc(n.summary)}</p>` : ''}
        ${n.why ? `<p class="why"><strong>S&C 관련</strong> ${esc(n.why)}</p>` : ''}
        ${n.source ? `<div class="from">출처 ${esc(n.source)}</div>` : ''}
      </li>`;
    }).join('')}</ul>`;
}

// 접힌 브리핑 제목 아래: 관련성 높음 건수
const hiCount = (rows) => {
  const n = rows.filter((r) => r.relevance >= 4).length;
  return n ? `<div class="hicount">S&C 관련성 높음 ${n}건 · 눌러서 펼치기</div>` : '';
};

// 맨 위 'S&C 우선 확인': 관련성 높음(4~5) 항목만 한 줄씩
function priorityBox(rows, id) {
  const top = rows.filter((r) => r.relevance >= 4);
  if (!top.length) return '';
  return `<section class="prio"><div class="prio-h">S&C 우선 확인 <b>${top.length}건</b></div>
    <ul>${top.map((r) => `<li><a href="#${id}-r${esc(r.rank)}">${r.business ? `<span class="biz">${esc(r.business)}</span>` : ''}
      <span class="t"><b>${esc(r.product)}</b> · ${esc(r.issue)}</span></a></li>`).join('')}</ul></section>`;
}

// 사업별로 골라 보기 버튼 (사업이 2개 이상일 때만)
function bizFilter(b) {
  const names = [...new Set([...b.ranking, ...b.links].map((x) => x.business).filter(Boolean))];
  if (names.length < 2) return '';
  return `<div class="bizbar" role="group" aria-label="사업별로 보기">
    <button type="button" data-f="" aria-pressed="true">전체</button>
    ${names.map((n) => `<button type="button" data-f="${esc(n)}" aria-pressed="false">${esc(n)}</button>`).join('')}</div>`;
}

function render(b, open) {
  const el = document.createElement('details');
  el.className = 'brief';
  el.open = open;
  el.id = `${b.kind === 'weekly' ? 'w' : 'd'}${b.date.replaceAll('-', '')}`;
  el.innerHTML = `
    <summary>
      <div class="date">${b.kind === 'weekly' ? `<span class="wk">주간</span>${esc(b.period || dateLabel(b.date))}` : esc(dateLabel(b.date))}</div>
      <h2>${esc(b.title)}</h2>
      <ol class="sum">${b.summary.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
      ${open ? '' : hiCount(b.ranking)}
    </summary>
    ${priorityBox(b.ranking, el.id)}
    ${bizFilter(b)}
    ${rankingSection(b.ranking, el.id)}
    ${newsSection(b.news)}
    ${b.actions.length ? '<h3>액션 아이템</h3>' : ''}
    ${table('stack', ['누구에게', '무엇을', '언제까지'],
      b.actions.map((a) => [esc(a.who), esc(a.what) + (a.isNew ? '<span class="new">신규</span>' : ''), esc(a.due)]))}
    ${b.prices.length ? '<h3>가격 지표</h3>' : ''}
    ${table('', ['지표', '수치', '변동'], b.prices.map((p) => [esc(p.name), esc(p.value), esc(p.change)]))}
    ${sectionsBlock(b.sections)}
    ${makersBlock(b.makers)}
    ${b.links.length ? `<h3>기사 링크 ${b.links.some((l) => l.relevance) ? '<span class="h3sub">S&C 관련성 높은 순</span>' : ''}</h3><ul class="links">${b.links.map((l) =>
      `<li data-biz="${esc(l.business)}" class="${l.relevance >= 4 ? 'hi' : ''}"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a>${l.business || l.source ? `<div class="meta">${l.relevance >= 4 ? '<span class="dot" aria-label="관련성 높음"></span>' : ''}${l.business ? `<span class="biz sm">${esc(l.business)}</span>` : ''}${src(l.source)}</div>` : ''}</li>`).join('')}</ul>` : ''}
    ${coverageLine(b.coverage)}
`;
  // 사업 버튼: 고른 사업의 카드·링크만 보이기
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('.bizbar button');
    if (!btn) return;
    const f = btn.dataset.f;
    el.querySelectorAll('.bizbar button').forEach((x) => x.setAttribute('aria-pressed', String(x === btn)));
    el.querySelectorAll('li[data-biz]').forEach((li) => { li.hidden = !!f && li.dataset.biz !== f; });
  });
  const wrap = document.createElement('article');
  wrap.append(el);
  return wrap;
}

async function more() {
  $('more').disabled = true;
  $('status').textContent = '브리핑을 찾는 중…';
  const keys = recentKeys(new Date(), searched, PAGE_DAYS);
  searched += PAGE_DAYS;
  const names = keys.flatMap((k) => [`${k}-weekly`, k]); // 같은 날이면 주간을 먼저
  const results = (await Promise.all(names.map(load))).filter(Boolean); // keys가 최신순이라 결과도 최신순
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
