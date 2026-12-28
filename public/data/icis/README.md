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
| `ranking` | | 중요도 순위. `{ rank, product, issue, impact, action, relevance, business }` 배열 (`action` = S&C 액션). 화면에서 **`relevance` 높은 순**으로, 같으면 `rank` 순으로 나옵니다 |
| `actions` | | 액션 아이템. `{ who, what, due, isNew }` 배열 (누구에게 / 무엇을 / 언제까지 / 신규 비즈니스면 `true`) |
| `prices` | | 가격 지표. `{ name, value, change }` 배열. 값은 단위까지 문자열로 (`"$93.90/bbl"`, `"+3.29"`) |
| `links` | | 기사 링크. `{ title, url, relevance, business }` 배열. `title`은 한글 요약 제목. `url`은 `https://`로 시작해야 표시됩니다. `relevance` 높은 순으로 나옵니다 |
| `news` | | (지금은 쓰지 않음) ICIS 밖의 기사용 칸. `{ title, source, url, product, summary, relevance, business, why }` |

### S&C 관련성 (`relevance`, `business`)
- `relevance`: S&C 수출 사업과 얼마나 가까운지 1~5 정수. 5·4 = **관련성 높음**(빨간 배지), 3 = 보통, 2·1 = 낮음. 없으면 배지 없이 맨 뒤로.
  - 5: 주력 수출 제품·주력 거래처에 직접 영향
  - 4: 주력 제품군·주요 시장의 공급 공백이나 무역 조치 → 바로 오퍼할 수 있는 것
  - 3: 신규 개발 기회, 전 거래처 공통 리스크(유가·제재·물류)
  - 2: 원료·인접 제품 동향
  - 1: 참고 (한국에서 공급하지 않는 제품 등)
- `business`: 연결되는 S&C 사업 이름. 예: `"폴리부텐"`, `"PIA"`, `"PET / PTA"`, `"EVA"`, `"유럽 거래처"`, `"신규 개발"`, `"전 거래처"`.
- 화면에 나오는 글은 모두 **한글**로 씁니다. 회사·제품 고유명사(LyondellBasell, LLDPE 등)와 숫자·단위만 원래대로 둡니다.

값은 모두 글자 그대로 표시됩니다(HTML·마크다운은 해석하지 않음).

## 브리핑 작업에 넣을 지시문 예시

```
- 브리핑을 harryhjpark-art/my-first 저장소의 public/data/icis/YYYYMMDD.json 으로 저장합니다.
  형식은 public/data/icis/README.md 와 _example.json 을 따릅니다
  (date, title, summary[3], ranking[{rank,product,issue,impact,action,relevance,business}],
   actions[{who,what,due,isNew}], prices[{name,value,change}], links[{title,url,relevance,business}]).
- 모든 글은 한글로 쓰고, relevance(1~5)와 business는 README의 "S&C 관련성" 기준을 따릅니다.
- 커밋 메시지: "ICIS 브리핑 YYYY-MM-DD"
```
