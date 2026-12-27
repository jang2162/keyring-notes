## `@sillplate/telemetry` 를 쓰지 않는다

바꾸는 절: `sillplate/02-packages-config.md` 「모든 명령을 `--import ./dist/instrument.js` 로 띄운다」

이 앱의 로그는 운영자가 읽는 짧은 글이고 트레이스를 보낼 곳이 없다. `instrument.ts` 를 만들지 않는다. 그 패키지의 `safeError` 가 하는 일은 `server/src/logText.ts` 가 한다. 콘솔에 오류를 남길 때는 그것을 지난다.

- **Why:** 자동 계측이 OpenTelemetry 패키지를 여럿 끌어온다. 클라우드에서 띄울 때 넣는다.
- **How to apply:** 오류를 콘솔에 남기는 자리를 더하면 `server/test-db/logValues.test.ts` 로 행의 값이 남지 않는지 본다.

## 환경 변수의 문서는 손으로 쓰고 시험으로 맞춘다

바꾸는 절: `sillplate/02-packages-config.md` 「환경 변수는 스키마에 선언하고 `env()` 를 맨 마지막에 씌운다」

`env()` 를 씌우는 순서, `secret`, `public`, 이름을 하나만 받는 규칙은 그대로 따른다. `.env.example` 과 설정 문서만 스키마에서 만들지 않는다. 두 언어(영어, 한국어)로 손으로 쓰고, `server/test/env.test.ts` 가 빠진 이름을 찾는다. 고칠 자리는 `docs/guides/deploy-docker.md` 「컨테이너에 넘기는 환경 변수를 바꿀 때」 에 있다.

- **Why:** sillplate 의 생성기는 한국어 글만 내는데 이 저장소의 공개 문서는 영어가 원본이다.
- **How to apply:** 변수를 더하면 스키마, compose, `.env.example`, 두 언어의 설정 문서를 같은 커밋에서 고친다.
