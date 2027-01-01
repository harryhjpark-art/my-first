# 커플 일기장
두 사람이 코드로 연결해 함께 쓰는 달력 일기. 빌드 없이 정적 파일만 올리면 됩니다 (GitHub Pages).

- `index.html` 앱 전체, `firebase-config.js` Firebase 설정(운동 캘린더와 같은 프로젝트), `sw.js` 오프라인 열기
- 데이터: `couples/{코드}`에 두 사람과 사귄 날, `couples/{코드}/entries`에 기록. 운동 캘린더와 코드가 다르므로 섞이지 않습니다.
- 보안 규칙은 운동 캘린더의 `firestore.rules`를 그대로 씁니다. 코드를 아는 사람은 읽고 쓸 수 있습니다.
