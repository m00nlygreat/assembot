# Assembot

Discord 서버 안에서 파티 모집글을 만들고 참가 신청, 취소, 알림, 유지기한 삭제를 관리하는 봇입니다.

## 실행 준비

1. Discord Developer Portal에서 봇 애플리케이션을 만들고 봇 토큰과 Client ID를 확인합니다.
2. `.env.example`을 참고해 `.env` 파일을 만듭니다.
3. 의존성을 설치합니다.

```bash
npm install
```

4. 슬래시 명령을 등록합니다.

```bash
npm run deploy:commands
```

5. 봇을 실행합니다.

```bash
npm start
```

## 주요 명령

- `/모집 [메세지]`: 메세지를 임베드 위 본문에 넣고, 유지기한 선택 후 현재 채널에 파티 모집글을 게시합니다. 메세지는 생략할 수 있습니다.
- `/파티모집설정 보기`: 현재 서버 설정을 확인합니다.
- `/파티모집설정 허용채널추가|허용채널제거`: 모집 가능 채널을 관리합니다.
- `/파티모집설정 생성역할추가|생성역할제거`: 모집 생성 가능 역할을 관리합니다.
- `/파티모집설정 자동삭제`: 유지기한 만료 삭제를 켜거나 끕니다.
- `/파티모집설정 dm알림`: DM 알림을 켜거나 끕니다.

`/모집`의 선택 항목인 `메세지`에는 유저, 역할, `@everyone` 같은 멘션을 포함할 수 있습니다. 멘션은 최초 게시 시에만 허용하고, 참가자 수 갱신 같은 메시지 수정 때는 다시 울리지 않게 처리합니다.

## Discord 권한

봇 초대 시 아래 권한이 필요합니다.

- Send Messages
- Embed Links
- Read Message History
- Manage Messages
- Create Public Threads
- Send Messages in Threads

스레드 생성 시스템 메시지는 Discord 설정으로 숨길 수 없어서, 봇이 `Manage Messages` 권한으로 생성 직후 삭제를 시도합니다. Discord가 해당 메시지 삭제를 허용하지 않는 경우에는 조용히 건너뜁니다.

## 데이터

기본 SQLite 파일은 `./data/assembot.sqlite`에 생성됩니다. 다른 위치를 쓰려면 `DATABASE_PATH` 환경 변수를 설정합니다.

## Docker 실행

SQLite 데이터는 호스트의 `./data` 폴더를 컨테이너의 `/app/data`에 bind mount해서 보관합니다.

```bash
docker compose run --rm bot npm run deploy:commands
docker compose up -d
```

로그 확인:

```bash
docker compose logs -f bot
```

## 컨테이너 이미지

`main` 브랜치와 `v*` 태그가 푸시되면 GitHub Actions가 이미지를 빌드해 GitHub Container Registry에 등록합니다.

```bash
docker pull ghcr.io/<github-owner>/assembot:latest
```

Pull Request에서는 이미지를 빌드해 검증만 하고 Registry에는 등록하지 않습니다.
