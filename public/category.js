// 음식 카테고리 분류 (서버와 브라우저가 같이 씀)
// 가게 이름 → 구글 type / OSM cuisine 순서로 판단
const TYPE_CAT = [
  [/korean_barbecue|barbecue|steak|meat/, '고기'],
  [/korean/, '한식'],
  [/chinese|dim_sum|hot_pot/, '중식'],
  [/japanese|sushi|ramen|izakaya/, '일식'],
  [/pizza/, '피자'],
  [/chicken/, '치킨'],
  [/thai|vietnamese|indian|indonesian|asian|malaysian|filipino|halal|middle_eastern|turkish/, '아시안'],
  [/italian|french|american|hamburger|spanish|mexican|greek|mediterranean|brunch|western|european|fine_dining|bistro|sandwich/, '양식'],
  [/cafe|coffee|bakery|dessert|tea|ice_cream|juice|donut|confectionery/, '카페'],
  [/bar|pub|wine|night_club|brewery|beer|cocktail/, '술집'],
  [/noodle|soup/, '한식'],
  [/burger|fast_food/, '양식'],
];
const NAME_CAT = [
  [/치킨|통닭|닭강정/, '치킨'],
  [/피자/, '피자'],
  [/떡볶이|김밥|분식|순대|튀김|라볶이/, '분식'],
  [/고기|갈비|삼겹|한우|정육|곱창|막창|양꼬치|족발|보쌈|숯불|불고기|소고기|돼지/, '고기'],
  [/카페|커피|베이커리|빵|디저트|케이크|coffee|cafe/i, '카페'],
  [/포차|주점|이자카야|호프|맥주|와인|바$|펍|술/, '술집'],
  [/스시|초밥|라멘|돈카츠|돈까스|우동|소바|오마카세|이자카야|덮밥|규동/, '일식'],
  [/짜장|짬뽕|중화|마라|반점|딤섬|양장피|훠궈/, '중식'],
  [/쌀국수|팟타이|커리|카레|인도|태국|베트남|타코/, '아시안'],
  [/파스타|스테이크|버거|브런치|레스토랑|비스트로|샐러드/, '양식'],
  [/국밥|찌개|백반|한정식|냉면|국수|칼국수|해장|설렁탕|곰탕|감자탕|비빔밥|순두부|한식|쌈밥|죽/, '한식'],
];
export function categoryOf(primaryType = '', types = [], name = '') {
  for (const [re, cat] of NAME_CAT) if (re.test(name)) return cat;
  for (const t of [primaryType, ...types]) for (const [re, cat] of TYPE_CAT) if (re.test(t)) return cat;
  return '기타';
}
