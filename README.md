# Assembot

Discord 서버에서 파티 모집과 참가 신청을 간편하게 관리하는 봇입니다. 모집글 생성, 참가·취소, DM 알림, 유지기한 만료 후 자동 삭제를 지원하며 데이터는 SQLite에 저장합니다.

메인 메시지가 남아 있는 마감 모집은 스레드 고정 댓글의 `살리기` 버튼으로 다시 활성화할 수 있습니다. 서버가 유지기한을 사용하면 1·3·7일 중 새 유지기한을 선택합니다.

## 주요 명령

- `/모집`: 현재 채널에 파티 모집글을 만듭니다.
- `/일정`: 모집 전용 스레드에서 자연어 일정 문장을 확정 일시로 변환합니다. `문장`을 입력해야 합니다. `/모집` 생성 시에도 입력한 일시를 자동으로 확정합니다.
- `/모집설정 보기`: 서버의 현재 설정을 확인합니다.
- `/모집설정 허용채널추가|허용채널제거`: 모집 가능 채널을 관리합니다.
- `/모집설정 생성역할추가|생성역할제거`: 모집 생성 가능 역할을 관리합니다.
- `/모집설정 자동삭제`: 만료된 모집글의 자동 삭제 여부를 설정합니다.
- `/모집설정 dm알림`: 참가·취소 DM 알림 여부를 설정합니다.

## 로컬 실행

Node.js 22.5 이상이 필요합니다.

1. `.env.example`을 `.env`로 복사하고 Discord 봇 토큰, Client ID, 모집 일정 확정에 사용할 `GEMINI_API_KEY`를 입력합니다. `MENTION_ROLE_ID`를 설정하면 해당 서버에 존재하는 역할을 새 모집글에서 멘션하고, 비워 두면 `@everyone`을 멘션합니다. `@everyone` 멘션에는 봇의 `Mention Everyone` 권한이 필요합니다. `GEMINI_MODEL`로 사용할 Gemini 모델을 지정할 수 있으며 기본값은 `gemini-3.8-flash`입니다. `DISCORD_WEBHOOK_URL`을 설정하면 Gemini 사용 로그도 해당 Discord 웹훅으로 전송합니다. `BOT_STATUS`로 봇의 Discord 활동 메시지를 바꿀 수 있으며, 기본값은 `파티 모집을 도와드려요`입니다.
2. 의존성을 설치하고 슬래시 커맨드를 등록합니다.
3. 봇을 실행합니다.

```bash
npm install
npm run deploy:commands
npm start
```

커맨드는 기본적으로 글로벌로 등록됩니다. 개발용 특정 서버에만 등록하려면 서버 ID를 배포 명령의 인자로 전달하세요.

```bash
npm run deploy:commands -- --guild-id 123456789012345678
```

운영 환경은 `.env.live`의 Discord 설정을 사용해 글로벌 커맨드를 등록하고, 해당 서버에 남아 있는 서버 전용 커맨드를 제거합니다.

```bash
npm run deploy:commands:live
```

기본 데이터베이스는 `./data/assembot.sqlite`에 생성됩니다. 위치를 바꾸려면 `DATABASE_PATH`를 설정하세요.

## 웹훅 로그

`DISCORD_WEBHOOK_URL`이 설정된 경우 Gemini 일정 변환마다 서버·유저·모집 제목·인풋·아웃풋을 Discord Embed로 기록합니다. API 오류와 응답 해석 오류도 기록하며, 웹훅 전송 실패는 모집 생성이나 일정 확정 결과에 영향을 주지 않습니다.

웹훅 로거는 로그 타입별 payload builder를 등록할 수 있는 확장 구조입니다. 새 로그는 `registerLogType()`과 `log()`를 사용해 같은 웹훅으로 보낼 수 있습니다.

## 캘린더 웹서버

봇 프로세스가 함께 실행하는 HTTP 서버에서 서버 또는 사용자의 확정 일정 캘린더를 제공합니다. 포트는 `HTTP_PORT`로 설정하며 기본값은 `3000`입니다.

- `/cal/{서버ID}.svg`: 해당 서버의 기본 범위(이전 1주·향후 3주) SVG 달력
- `/cal/{서버ID}.png`: 같은 달력의 2배 해상도 PNG 버전
- `/cal/{서버ID}.ics`: 같은 기본 범위의 ICS 피드
- `/cal/u{유저ID}.svg`: 해당 사용자가 작성했거나 현재 참가 중인 기본 범위 SVG 달력
- `/cal/u{유저ID}.png`: 같은 달력의 2배 해상도 PNG 버전
- `/cal/u{유저ID}.ics`: 같은 기본 범위의 ICS 피드

모든 형식은 다음 쿼리 파라미터로 범위와 상태를 바꿀 수 있습니다.

- `from=YYYY-MM-DD`: 서울 현지 기준 시작일(포함)
- `to=YYYY-MM-DD`: 서울 현지 기준 종료일(포함)
- `status=all|active|closed`: 상태 필터(기본값 `all`). `all`은 활성·마감 모집을 모두 포함하고 `deleted` 상태 모집은 항상 제외한다.

`from` 또는 `to`를 생략하면 생략한 쪽에 기본 4주 범위의 경계를 사용합니다. 커스텀 범위는 최대 62일이며, 초과하거나 형식이 잘못되면 `400`을 반환합니다. 응답의 `X-Assembot-Calendar-From`, `X-Assembot-Calendar-To`, `X-Assembot-Calendar-Status` 헤더로 실제 적용값을 확인할 수 있습니다.

마감된 모집도 캘린더에 남으며, 활성 모집은 `🤘` 아이콘과 색상 칩으로 표시합니다. 활성 칩은 모집 정원만큼 균등하게 분절하고 현재 참가 인원만큼 왼쪽부터 채우며, 아이콘·텍스트 길이는 분절 폭에 영향을 주지 않습니다. 참가 인원 숫자는 칩에 표시하지 않습니다. 마감 모집은 배경색·막대 없이 `✔` 아이콘과 텍스트만 표시합니다. 삭제된 모집은 모든 캘린더 형식에서 제외합니다.
날짜 칸 우측 상단에는 해당 날짜의 전체 일정 수를 표시하고, 일정 칩은 활성 모집을 먼저 최대 3개까지 표시합니다. 추가 일정용 `+n개 일정` 행은 표시하지 않습니다.
일정이 아직 확정되지 않은 활성 모집은 모집 게시 시각이 최신인 순서로 SVG·PNG 캘린더 하단에 한 줄 단위로 가로 배치합니다. 각 항목은 모집 제목과 자유 입력 일시를 2줄로 표시하며, 공간이 부족하면 다음 줄로 줄바꿈하고 모집을 요약하지 않습니다. ICS 피드에는 확정 일정이 없는 모집을 넣지 않습니다.
서버 캘린더의 SVG·PNG 상단 레이블과 ICS의 `X-WR-CALNAME`은 Discord 서버명, 사용자 캘린더는 글로벌 표시명(없으면 사용자명)을 사용하며, 조회에 실패하면 `Assembot Calendar`로 대체합니다.
SVG·PNG 텍스트는 한글 폰트를 사용하고, 이모지는 `@twemoji/svg`의 벡터 경로를 직접 삽입해 렌더링합니다.

예를 들어 서버 ID가 `1274743850191290542`이면 다음 경로를 사용합니다.

```text
<호스트>:<HTTP_PORT>/cal/1274743850191290542.svg
<호스트>:<HTTP_PORT>/cal/1274743850191290542.png
<호스트>:<HTTP_PORT>/cal/1274743850191290542.ics
```

유저 ID가 `123456789012345678`인 사용자 캘린더는 다음 경로를 사용합니다.

```text
<호스트>:<HTTP_PORT>/cal/u123456789012345678.svg
<호스트>:<HTTP_PORT>/cal/u123456789012345678.png
<호스트>:<HTTP_PORT>/cal/u123456789012345678.ics
```

예를 들어 2026년 8월의 마감 일정만 사용자 ICS로 받으려면 다음처럼 요청합니다.

```text
<호스트>:<HTTP_PORT>/cal/u123456789012345678.ics?from=2026-08-01&to=2026-08-31&status=closed
```

## Docker 실행

컨테이너는 시작할 때 글로벌 슬래시 커맨드를 먼저 등록하고, 등록에 성공하면 봇을 실행합니다.

```bash
docker compose up -d
docker compose logs -f bot
```

Dockerfile 또는 글꼴을 변경한 뒤에는 기존 이미지를 재사용하지 않도록 다음처럼 다시 빌드합니다.

```bash
docker compose up -d --build
```

특정 서버에만 커맨드를 등록할 때는 Docker에서도 같은 인자를 사용합니다.

```bash
docker compose run --rm bot npm run deploy:commands -- --guild-id 123456789012345678
```

## GitHub Actions 배포

`main` 브랜치에 푸시하면 컨테이너 이미지 빌드·게시가 성공한 뒤 SSH로 배포 서버에 접속해 다음 명령을 실행합니다.

```bash
cd ~
podman-compose down
podman-compose up -d --pull always
```

저장소의 GitHub Actions Secrets에 `SSH_HOST`, `SSH_USER`, `SSH_PRIVATE_KEY`를 등록해야 합니다. 서버의 `~`에는 `podman-compose` 파일과 실행에 필요한 `.env`가 있어야 합니다.

공개 컨테이너 이미지를 직접 사용할 수도 있습니다.

```bash
docker pull ghcr.io/m00nlygreat/assembot:latest
```

`main` 브랜치와 `v*` 태그가 푸시되면 GitHub Actions가 이미지를 자동으로 빌드해 GHCR에 등록합니다.

DB 스키마가 변경된 버전도 별도의 수동 마이그레이션 명령은 필요하지 않습니다. 봇이 시작되면서 기존 SQLite DB에 필요한 마이그레이션을 먼저 적용합니다. 운영 서버에서는 새 이미지를 받은 뒤 컨테이너를 재생성하면 됩니다.

## Discord 권한

봇에는 다음 권한이 필요합니다.

- Send Messages
- Embed Links
- Read Message History
- Manage Messages
- Manage Threads
- Create Public Threads
- Send Messages in Threads
- Pin Messages
