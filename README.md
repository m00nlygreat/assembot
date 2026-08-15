# Assembot

Discord 서버에서 파티 모집과 참가 신청을 간편하게 관리하는 봇입니다. 모집글 생성, 참가·취소, DM 알림, 유지기한 만료 후 자동 삭제를 지원하며 데이터는 SQLite에 저장합니다.

## 주요 명령

- `/모집`: 현재 채널에 파티 모집글을 만듭니다.
- `/일정`: 모집 전용 스레드에서 자연어 일정 문장을 확정 일시로 변환합니다. `문장`을 입력해야 합니다. `/모집` 생성 시에도 입력한 일시를 자동으로 확정합니다.
- `/모집설정 보기`: 서버의 현재 설정을 확인합니다.
- `/모집설정 허용채널추가|허용채널제거`: 모집 가능 채널을 관리합니다.
- `/모집설정 생성역할추가|생성역할제거`: 모집 생성 가능 역할을 관리합니다.
- `/모집설정 멘션역할추가|멘션역할제거`: 모집글에서 멘션 가능한 역할을 관리합니다.
- `/모집설정 자동삭제`: 만료된 모집글의 자동 삭제 여부를 설정합니다.
- `/모집설정 dm알림`: 참가·취소 DM 알림 여부를 설정합니다.

## 로컬 실행

Node.js 22.5 이상이 필요합니다.

1. `.env.example`을 `.env`로 복사하고 Discord 봇 토큰, Client ID, 모집 일정 확정에 사용할 `GEMINI_API_KEY`를 입력합니다.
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

## Docker 실행

컨테이너는 시작할 때 글로벌 슬래시 커맨드를 먼저 등록하고, 등록에 성공하면 봇을 실행합니다.

```bash
docker compose up -d
docker compose logs -f bot
```

특정 서버에만 커맨드를 등록할 때는 Docker에서도 같은 인자를 사용합니다.

```bash
docker compose run --rm bot npm run deploy:commands -- --guild-id 123456789012345678
```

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
- Create Public Threads
- Send Messages in Threads
- Pin Messages
