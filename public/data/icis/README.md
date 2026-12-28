# ICIS 데일리 브리핑 데이터

브리핑 하루치를 `public/data/icis/YYYYMMDD.json` 파일 하나로 저장소에 추가하면 `public/icis.html` 화면에 나옵니다.
목록 파일을 따로 고칠 필요는 없습니다. 화면이 최근 날짜의 파일을 차례로 찾아 읽습니다(처음 21일, 더 보기를 누르면 21일씩 더).

- 파일 이름: 한국 날짜 기준 `YYYYMMDD.json` (예: `20261223.json`)
- 같은 날 파일이 이미 있으면 덮어씁니다.
- 형식 예시: [`_example.json`](_example.json). 이름이 `_`로 시작해서 화면에는 나오지 않습니다.
- 확인: `npm test`를 돌리면 이 폴더의 모든 JSON 파일이 형식에 맞는지 검사합니다.

> ⚠️ 이 저장소가 **공개(public)** 상태이면 여기에 올린 파일은 누구나 볼 수 있습니다. GitHub Pages로 배포 중이면 웹에서도 바로 열립니다.
> ICIS 기사 요약은 유료 구독 콘텐츠이고, 액션 아이템에는 거래처·영업 정보가 들어가므로, 실제 브리핑은 저장소를 비공개로 바꾼 뒤에 올리세요.

## 항목

| 키 | 필수 | 내용 |
|---|---|---|
| `version` | | 형식 버전. 지금은 `1` |
| `date` | ✅ | `"YYYY-MM-DD"`. 파일 이름과 같은 날짜여야 합니다 |
| `title` | | 신문 헤드라인 한 줄. 없으면 `summary` 첫 줄을 씁니다 |
| `summary` | ✅ | 핵심 3줄. 문자열 배열 |
| `ranking` | | 중요도 순위 표. `{ rank, product, issue, impact, action, source }` 배열 (`action` = S&C 액션, `source` = ICIS가 아닌 출처일 때만, 예: `"Reuters"`) |
| `actions` | | 액션 아이템. `{ who, what, due, isNew }` 배열 (누구에게 / 무엇을 / 언제까지 / 신규 비즈니스면 `true`) |
| `prices` | | 가격 지표. `{ name, value, change }` 배열. 값은 단위까지 문자열로 (`"$93.90/bbl"`, `"+3.29"`) |
| `links` | | 기사 링크. `{ title, url, source }` 배열. `url`은 `https://`로 시작해야 표시됩니다 |
| `news` | | ICIS 밖의 공개 석유화학 뉴스. `{ title, source, url, product, summary }` 배열. "그 밖의 석유화학 뉴스" 칸에 나옵니다. `title`과 `https://` `url`이 있어야 표시됩니다 |

값은 모두 글자 그대로 표시됩니다(HTML·마크다운은 해석하지 않음).

## 브리핑 작업에 넣을 지시문 예시

```
- 브리핑을 harryhjpark-art/my-first 저장소의 public/data/icis/YYYYMMDD.json 으로 저장합니다.
  형식은 public/data/icis/README.md 와 _example.json 을 따릅니다
  (date, title, summary[3], ranking[{rank,product,issue,impact,action}],
   actions[{who,what,due,isNew}], prices[{name,value,change}], links[{title,url,source}],
   news[{title,source,url,product,summary}]).
- 커밋 메시지: "ICIS 브리핑 YYYY-MM-DD"
```
