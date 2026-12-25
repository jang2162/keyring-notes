# Docker 배포 구성 바꾸기

`Dockerfile`·`docker-compose.yml`·`.env.example`·배포용 환경 변수를 바꾸는 사람이 지킬 규칙이다. 운영자가 따라 하는 배포 절차는 사용자 문서 `docs/manual/en/how-to/deploy-with-docker.md`(번역 `docs/manual/ko/how-to/deploy-with-docker.md`)에, 환경 변수와 `.env` 키 표는 `docs/manual/en/configuration.md`(번역 `docs/manual/ko/configuration.md`)에 있다.

## 저장소가 갖는 것과 갖지 않는 것

- `docker-compose.yml` 은 앱(`keyring`), PostgreSQL(`postgres`)과 그것을 준비하고 끝나는 `migrate`·`grant`, 꺼져 있는 `s3` 프로필의 SeaweedFS 를 갖는다. 이것만으로 로컬에서 돈다. 마켓 서버 구성은 이 저장소에 없고 별도 저장소 [keyring-notes-marketplace](https://github.com/jang2162/keyring-notes-marketplace)가 갖는다.
- **웹 서버(리버스 프록시)는 넣지 않는다.** 운영자마다 쓰는 프록시가 다르다. 그 서버에서만 필요한 설정(호스트 포트 닫기, 프록시 네트워크)은 운영자가 서버에서 `compose.override.yaml` 로 쓰고, 저장소는 그 파일을 ignore 한다. 기본 compose 파일에 특정 서버의 설정을 넣지 않는다.
- **프록시에 바라는 것은 사용자 문서의 「Setup A」 에 적는다.** `GET /api/events` 는 끝나지 않는 응답이라 프록시가 모으거나 압축하면 화면에 닿지 않고, 조용한 연결을 끊는 시간이 신호 간격(25초, `server/src/events.ts` 의 `pingMs`)보다 짧으면 끊긴다. 이 간격을 바꾸면 그 문서와 `troubleshooting.md` 도 고친다.
- **이미지는 게시하지 않는다.** `up` 할 때마다 `migrate` 가 저장소 코드로 빌드하고(`pull_policy: build`), `grant` 와 `keyring` 은 그 이미지를 쓴다(`never`). 서비스마다 `build` 를 두면 같은 이름을 동시에 내보내다 실패한다. 레지스트리 이미지를 들이면 업데이트 절차(`git pull && docker compose up -d --build`)와 사용자 문서가 함께 바뀌어야 한다.
- `Dockerfile` 은 BuildKit 기능(`RUN --mount=type=secret,id=extra_ca`)을 쓴다. 그래서 사용자 문서의 요구 사항에 BuildKit(buildx)이 있고, buildx 가 없을 때의 증상은 `troubleshooting.md` 에 있다. 이 기능을 빼거나 더하면 그 두 자리도 고친다.

## 이미 도는 서버가 손대지 않고 올라가게 한다

운영자는 서버에 `compose.override.yaml` 과 프록시 설정을 따로 갖고 있다. 저장소의 변경이 그것을 고치게 만들지 않는다.

- 서비스 이름 `keyring` 과 컨테이너 포트 8787 을 바꾸지 않는다. 프록시가 `keyring:8787` 로 보낸다.
- DB 에 붙는 서비스에는 `networks: [default]` 를 적는다. 없으면 override 가 프록시 네트워크만 적었을 때 default 가 빠져 DB 에 닿지 못한다.
- `postgres` 는 별칭 `keyring-db` 로 부른다. 서버는 프록시 네트워크에도 붙으므로, 거기에 있는 다른 프로젝트의 `postgres` 로 이어질 수 있다.
- `${A:-${B:?…}}` 처럼 기본값 안에 필수 검사를 겹치지 않는다. Compose 2.38.2 는 A 가 있어도 멈춘다.
- 헬스체크는 `/health` 다. `/ready` 로 하면 DB 만 끊겨도 프록시가 노트까지 내린다.
- 운영자가 꼭 해야 하는 일이 생기면 사용자 문서의 「Upgrade from …」 절과 `CHANGELOG.md` 맨 위에 그것만 모아 적는다.

## 환경 변수의 이름은 하나만 쓴다

- 별칭을 두지 않는다. 이름을 바꾸면 옛 이름을 `server/src/env.ts` 의 `RENAMED` 에 적어, 남아 있으면 서버가 알리고 멈추게 한다.
- 앱은 compose 가 넘기지 않은 이름을 볼 수 없다. `.env` 에 적던 이름이면 `environment:` 에 값 없이 옛 이름도 적어 넘긴다. 넘기지 않으면 옛 값이 말없이 버려진다.
- DB 비밀번호 변수는 `POSTGRES_PASSWORD` 하나다. 로그인은 둘(`postgres`, `keyring_app`)이고 `grant` 가 뒤의 것을 만들며 같은 비밀번호로 맞춘다.

## 컨테이너에 넘기는 환경 변수를 바꿀 때

compose 의 `environment:` 에 적힌 키만 컨테이너에 들어간다. 키를 더하거나 빼면 **같은 커밋에서** 다음을 함께 고친다.

- `docker-compose.yml` 의 `environment:`
- `.env.example`
- `docs/manual/en/configuration.md` 와 `docs/manual/ko/configuration.md` 의 표와 「Which variables reach the container」·「컨테이너에 넘어가는 변수」 절

하나라도 빠지면 운영자가 `.env` 에 적은 값이 경고 없이 컨테이너에 닿지 않는다.

### 빈 값을 넘기는 두 방식

- `${X:-}` 는 `.env` 에 없는 키도 빈 문자열로 넘긴다. 서버가 빈 값을 「없음」과 같게 읽는 키에 쓴다.
- 서버가 빈 값을 「없음」과 다르게 읽는 키(`KEYRING_UPDATE_URL` 은 빈 값이면 업데이트 확인을 끈다, `KEYRING_LANG` 은 빈 값이면 `LANG` 으로 넘어가지 않는다)는 값 없이(`KEYRING_LANG:`) 적어 `.env` 에 없으면 넘기지 않는다.

키를 더할 때는 서버 코드가 빈 값을 어떻게 읽는지 보고 둘 중 하나를 고른다.

### 컨테이너에 넘기지 않는 서버 변수

- `KEYRING_DATA`·`HOST`·`KEYRING_WEB_DIST` 는 Dockerfile 이 정한다.
- `KEYRING_VAULT`·`KEYRING_CONFIG`·`KEYRING_BACKUP_DIR`·`KEYRING_PLUGINS_DIR`·`KEYRING_INDEX`·`KEYRING_PACKAGES_DIR` 는 `/data` 아래로 정해진다.
- `KEYRING_PASSWORD` 는 CLI 전용이다.
- `.env` 의 `KEYRING_PORT` 는 호스트 쪽 포트일 뿐이다.

## 함께 든 SeaweedFS

`s3` 프로필을 켰는데 키·비밀번호·버킷 이름이 하나라도 비어 있으면 `seaweedfs` 컨테이너가 이유를 로그에 남기고 종료한다. 이 검사가 없으면 SeaweedFS 는 인증 없이 모두 허용하는 모드로 뜬다. compose 의 `:?` 는 꺼진 프로필에서도 평가되므로 쓰지 않고 entrypoint 에서 직접 검사한다. 이 검사를 걷지 않는다.
