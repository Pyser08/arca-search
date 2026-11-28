# 아카 AI채팅 자료 검색기 (Tampermonkey)

arca.live/b/characterai 글 목록을 브라우저에서 직접 모아 분류·검색·정렬합니다.

## 설치
Tampermonkey 설치 후 아래 링크를 열면 설치 창이 뜹니다. 이후 새 버전은 자동으로 업데이트돼요.

https://raw.githubusercontent.com/Pyser08/arca-search/main/arca-search.user.js

## 기능
- 검색: 여러 단어, `-제외`, `"구절"`
- 정렬: 최신 / 추천 / 댓글 / 조회 / 관련도
- 필터: 종류, 플랫폼, 기간, 즐겨찾기 · 버전별 글 묶기
- 들어올 때마다 새 글·추천/댓글 수 자동 갱신 (기본 30분 간격)
- 본문 수집: 열어 본 글은 자동 저장, 자료성 탭·개념글은 백그라운드로 천천히 수집 → 본문 검색·미리보기·본문 기반 분류
- 📎 다운로드 있음 필터 (파일·GitHub·드라이브 등 링크 감지), 삭제된 글 표시
- 시리즈: 회차순 목록·읽음 표시, 글 페이지 하단 이전편/다음편 내비게이터
- 기본 탑재 데이터(seed.js): 설치하자마자 기존 자료 검색 가능. `data/*.csv`를 넣고 `python3 -I tools/build-seed.py`로 재생성 → 커밋 후 스크립트의 `@require` 주소를 그 커밋 해시로 바꾸고 `@version` 올리기
- 다운로드 감지: 리스릴름, GitHub, Proton Drive, 구글드라이브, MEGA, 첨부파일
- 단축키 Alt+S

수집 데이터는 내 브라우저(Tampermonkey 저장소)에만 저장됩니다.
