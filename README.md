# Assembot

Discord 서버에서 파티 모집과 참가 신청을 간편하게 관리하는 봇입니다. 모집글 생성, 참가·취소, DM 알림, 유지기한 만료 후 자동 삭제를 지원하며 데이터는 SQLite에 저장합니다.

## 주요 명령

- `/모집 [메세지]`: 현재 채널에 파티 모집글을 만듭니다.
- `/파티모집설정 보기`: 서버의 현재 설정을 확인합니다.
- `/파티모집설정 허용채널추가|허용채널제거`: 모집 가능 채널을 관리합니다.
- `/파티모집설정 생성역할추가|생성역할제거`: 모집 생성 가능 역할을 관리합니다.
- `/파티모집설정 자동삭제`: 만료된 모집글의 자동 삭제 여부를 설정합니다.
- `/파티모집설정 dm알림`: 참가·취소 DM 알림 여부를 설정합니다.

## 로컬 실행

Node.js 22.5 이상이 필요합니다.

1. `.env.example`을 `.env`로 복사하고 Discord 봇 토큰과 Client ID를 입력합니다.
2. 의존성을 설치하고 슬래시 커맨드를 등록합니다.
3. 봇을 실행합니다.

```bash
npm install
npm run deploy:commands
npm start
```

기본 데이터베이스는 `./data/assembot.sqlite`에 생성됩니다. 위치를 바꾸려면 `DATABASE_PATH`를 설정하세요.

## Docker 실행

```bash
docker compose run --rm bot npm run deploy:commands
docker compose up -d
docker compose logs -f bot
```

공개 컨테이너 이미지를 직접 사용할 수도 있습니다.

```bash
docker pull ghcr.io/m00nlygreat/assembot:latest
```

`main` 브랜치와 `v*` 태그가 푸시되면 GitHub Actions가 이미지를 자동으로 빌드해 GHCR에 등록합니다.

## Discord 권한

봇에는 다음 권한이 필요합니다.

- Send Messages
- Embed Links
- Read Message History
- Manage Messages
- Create Public Threads
- Send Messages in Threads
