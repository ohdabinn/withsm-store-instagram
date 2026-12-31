# 위드에스엠 인스타그램 성과관리 시스템

매장 인스타그램의 조회수, 팔로워, 게시물, 릴스, 스토리를 3시간마다 자동 집계하는 홈페이지

## 준비 사항

- 매장 인스타그램: 비즈니스 또는 크리에이터 계정, 공개 상태
- 매장 인스타그램이 모두 추가된 메타 비즈니스 포트폴리오. 매장별 페이스북 페이지는 필요 없음

메타 화면의 메뉴 이름은 조금씩 다를 수 있음

## 1. GitHub에 올리기

1. GitHub에서 새 저장소 `withsm-store-instagram` 만들기 (Public)
2. `index.html`, `collect.mjs`, `accounts.json`, `README.md` 파일과 `data` 폴더를 끌어다 올리기
3. **Add file > Create new file**을 누르고 파일 이름에 `.github/workflows/collect.yml` 입력
4. 압축 파일에 있는 `2 붙여넣을 내용.txt`를 전부 복사해 붙여넣고 저장
5. **Settings > Pages**에서 Branch를 `main`으로 선택하고 저장

몇 분 뒤 `https://ohdabinn.github.io/withsm-store-instagram/`에서 예시 화면 표시

## 2. 메타에서 토큰 만들기

1. https://developers.facebook.com 에서 개발자 등록
2. 앱 만들기. 용도는 Instagram, 비즈니스 포트폴리오는 매장 인스타그램이 들어 있는 것 선택
3. 앱의 Instagram 설정에서 권한에 `instagram_basic`, `instagram_manage_insights` 포함
4. 토큰 생성에서 매장 인스타그램을 **모두** 선택하고 토큰 복사 (한 번만 표시됨)

토큰은 비밀번호와 같음. 파일, 채팅, 메신저에 붙여넣지 말고 아래 3번 위치에만 입력

## 3. 토큰 넣고 시작하기

1. 저장소 **Settings > Secrets and variables > Actions > New repository secret**
2. Name은 `IG_TOKEN`, Secret은 복사한 토큰
3. **Actions > 인스타그램 자동 집계 > Run workflow**

초록색 체크가 나오면 완료. 이후 3시간마다 자동 실행

포트폴리오에 넣을 수 없는 매장은 그 매장만 Instagram 로그인용 토큰을 만들어 `IG_TOKEN_1`부터 `IG_TOKEN_12`까지 따로 추가 가능.
이 토큰은 일주일마다 자동 연장되며 암호화해 `data/tokens.json`에 저장

## 매장 이름 바꾸기

`accounts.json`의 `매장이름`에 인스타그램 아이디와 매장 이름 입력. 적지 않은 계정은 인스타그램 프로필 이름으로 표시.
`제외`에 적은 계정은 집계하지 않음

## 숫자 기준

- 월 조회수: 그 달 1일부터 말일까지 발생한 조회수. 이전에 올린 콘텐츠의 조회수도 포함
- 인스타그램 통계는 최대 48시간 늦게 반영되므로 월말 순위는 다음 달 3일 이후 확정
- 첫 실행 때 최근 약 3개월 조회수를 불러옴. 팔로워와 스토리 개수는 첫 실행일부터 기록
- 게시물, 릴스 조회수는 올린 뒤 60일까지 갱신
- 조회가 5명 미만인 스토리는 개별 조회수가 제공되지 않음

## 안 될 때

**Actions**에서 빨간색 X를 누르면 원인 표시

| 표시 | 해결 |
|---|---|
| (190) | 토큰을 다시 만들어 교체 |
| (10) 또는 (200) | 2번의 권한 두 가지가 포함됐는지 확인하고 토큰 다시 만들기 |
| 토큰 연장 실패 | 표시된 날짜 안에 토큰을 다시 만들어 교체 |
