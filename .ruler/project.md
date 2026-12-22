# keyring-notes 에이전트 지침

이 파일은 **keyring-notes 저장소만의 규칙**을 담는다. 모든 프로젝트에 공통인 규칙은 `guideline` 서버에서 받은 스택(`.guideline/rules/<스택>/`, 에이전트가 읽는 사본은 `docs/guideline/`)이 갖는다.

- 응답·커밋 메시지·문서는 **한국어**로 쓴다. 단 공개 문서는 영어가 원본이다: 영어 README(`README.md`)와 한국어 README(`README.ko.md`), 사용자 문서 `docs/manual/en/`(원본)과 `docs/manual/ko/`(번역), `examples/plugins/README.md`(원본)와 `README.ko.md`(번역)는 같은 커밋에서 함께 고친다. `CHANGELOG.md` 는 영어로만 쓴다. 화면 동작·설정·API 를 바꾸면 그 사용자 문서도 고친다.
- 화면 규칙의 정본은 `docs/guides/ui.md` 다. 화면 동작을 바꾸면 그 절도 고친다. `docs/ops/ux.md` 에는 아직 열린 일만 두고, 끝나면 줄을 지운 뒤 굳은 규칙을 `docs/guides/` 로 올린다. 코드 주석은 `docs/guides/` 의 절 제목을 가리키고 `docs/ops/`·`docs/superpowers/` 를 근거로 가리키지 않는다.
- 화면 글은 `packages/core/src/messages/{en,ko}.json`(들여쓰기는 한 단계·공백 2칸 — oxfmt 가 맞춘다. 키는 알파벳 순서로 두되 oxfmt 는 키 순서를 맞추지 않으므로 새 키는 정렬된 자리에 손으로 넣는다), 볼트에 남는 글은 `packages/core/src/vaultText.ts` 에 둔다. 영어가 기준이다.
- 같은 디렉터리에 대소문자만 다른 파일 이름(`bottomBar.ts` 와 `BottomBar.tsx`)을 두지 않는다. macOS 에서는 `./BottomBar` 가 `.ts` 쪽으로 풀려 Linux 와 결과가 갈린다.
- 코드나 설정을 바꿨으면 다 했다고 말하기 전에 루트에서 `pnpm test`, `pnpm typecheck`, `pnpm build` 를 돌린다. 화면을 바꿨으면 시험 서버(임시 `KEYRING_DATA`, 다른 포트)로 브라우저에서 확인한다.

## 마켓 저장소와의 경계

마켓 서버 구성(이미지·compose·Komodo Stack)은 별도 저장소 keyring-notes-marketplace 가 갖는다. 공식 패키지는 어느 저장소에도 두지 않고 마켓 서버의 폴더에서 관리한다. `keyring-market check|index|serve` CLI 도 그 저장소가 갖는다. 패키지 형식 코드는 앱 core 에 남고 그 저장소가 커밋 해시로 받는다 — core 의 형식을 바꾸면 그 저장소의 고정 해시를 올린다.
