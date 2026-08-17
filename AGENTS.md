# 에이전트 메모

## 작업 시작 전 동기화

- 작업을 시작하기 전에 원격 리포지토리의 최신 상태를 확인한다.
- 원격에 현재 로컬 브랜치보다 새로운 변경사항이 있으면 작업 전에 `git pull`로 반영한다.

## 위키 관리

- 이 저장소의 간단한 위키는 [wiki](wiki/)에 둔다.
- 위키 문서는 한국어로 짧고 명확하게 작성한다.
- 위키 문서나 프로젝트 문서를 참조할 때는 백틱 경로 대신 반드시 마크다운 링크와 프로젝트 기준 상대 경로를 사용한다. 예: [요구사항](wiki/REQUIREMENT.md).
- [wiki/REQUIREMENT.md](wiki/REQUIREMENT.md)는 현재 요구사항 요약의 유지본이다. 요구사항을 정리하거나 갱신할 때 이 파일을 함께 관리한다.
- [wiki/LOG.md](wiki/LOG.md)에는 프로젝트 관련 중대 결정사항, 새로 알아낸 사실, 방향 변경을 시간순으로 남긴다.
- 원본 자료 폴더는 사용자가 요청하지 않는 한 수정하지 않는다.

## Discord 커맨드 배포

- 슬래시 커맨드의 이름, 설명, 옵션 등 커맨드 정의를 변경하면 검증 후 반드시 `npm run deploy:commands`를 실행해 Discord에 반영한다.
- 배포에는 `.env`의 `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`가 필요하다. 특정 서버에만 등록하려면 `npm run deploy:commands -- --guild-id <서버 ID>`를 실행한다.

## 웹훅 로그

- 웹훅 주소는 `DISCORD_WEBHOOK_URL` 환경변수로만 관리하고 저장소에 실제 주소나 토큰을 기록하지 않는다.
- Gemini 사용 로그는 서버, 유저, 모집 제목, 인풋, 아웃풋과 오류 상태를 기록한다. 웹훅 전송 실패는 본래 기능을 중단시키지 않는다.
- 새 로그 종류는 `src/webhook-logger.js`의 `registerLogType()`과 payload builder를 사용해 확장한다.
