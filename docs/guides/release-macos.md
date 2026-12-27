# macOS 앱 릴리스하기

데스크톱 앱(`app/`)을 Developer ID 로 서명하고 Apple 공증을 받아 GitHub 릴리스로 내보내는 방법이다. **태그 하나를 올리면 나머지는 GitHub Actions(`.github/workflows/release-macos.yml`)가 한다.** 사람이 할 일은 처음 한 번의 준비(1~4)와 릴리스마다의 버전·태그(5)다.

| 한 번만 | 릴리스마다 |
| --- | --- |
| 1. Developer ID 인증서 → `.p12` | 5. 버전 올리기 → 커밋 → 태그 푸시 |
| 2. App Store Connect API 키(공증용) | 6. 결과 확인 |
| 3. 업데이트 서명 키 → 공개 키를 커밋 | |
| 4. GitHub 비밀 7개 등록 | |

서버와 앱은 **버전과 릴리스를 함께 쓴다.** `v0.8.0` 태그 하나가 앱 릴리스이자 서버의 새 버전이다(서버 관리 화면 「업데이트」 도 같은 `releases/latest` 를 본다).

> ⚠ 비밀 파일(`.p12`, `.p8`, 업데이트 키)과 비밀번호를 저장소 폴더 안에 두지 않는다. 아래 명령은 모두 `~/keyring-release/` 처럼 저장소 밖 폴더에서 한다.
>
> ```bash
> mkdir -p ~/keyring-release && chmod 700 ~/keyring-release && cd ~/keyring-release
> ```

## 1. Developer ID 인증서

Apple Developer Program 의 **Account Holder** 만 만들 수 있다.

1. **인증서 요청 파일(CSR) 만들기** — 키체인 접근(Keychain Access) → 메뉴 「키체인 접근 → 인증서 지원 → 인증 기관에서 인증서 요청」 → 이메일·이름을 넣고 「디스크에 저장됨」 → `CertificateSigningRequest.certSigningRequest` 저장.
2. **인증서 만들기** — <https://developer.apple.com/account/resources/certificates/add> → **Developer ID Application** 을 고른다(「Apple Development」·「Apple Distribution」 이 아니다) → 프로필 종류는 기본값(G2 Sub-CA) → 1의 CSR 올리기 → `.cer` 내려받기.
3. **설치** — 받은 `.cer` 를 두 번 눌러 로그인 키체인에 넣는다. 확인:
   ```bash
   security find-identity -v -p codesigning
   # 1) ABCDEF… "Developer ID Application: 이름 (TEAMID1234)"  ← 이 줄이 있어야 한다
   ```
4. **`.p12` 내보내기** — 키체인 접근 → 로그인 → 「내 인증서」 탭 → `Developer ID Application: …` 를 오른쪽 클릭 → 「내보내기」 → 형식 `.p12`, 이름 `DeveloperID.p12`, `~/keyring-release/` 에 저장 → **내보내기 비밀번호**를 정한다(이것이 `APPLE_CERTIFICATE_PASSWORD`). 「내 인증서」 탭에서 내보내야 개인 키가 함께 들어간다.
5. **한 줄 base64 로 바꾸기**:
   ```bash
   openssl base64 -A -in DeveloperID.p12 -out DeveloperID.p12.base64.txt
   ```
   이 파일 내용이 `APPLE_CERTIFICATE` 다.

## 2. App Store Connect API 키 (공증용)

Apple ID 비밀번호 대신 API 키로 공증한다(2단계 인증·앱 암호에 묶이지 않는다).

1. <https://appstoreconnect.apple.com/access/integrations/api> (사용자 및 액세스 → 통합 → App Store Connect API → **팀 키**). 처음이면 Account Holder 가 「액세스 요청」 을 한 번 한다.
2. 「API 키 생성」(+) → 이름 `keyring-notes-notary`, 액세스 **Developer** → 생성.
3. 표의 **키 ID** → `APPLE_API_KEY`. 표 위의 **Issuer ID** → `APPLE_API_ISSUER`.
4. **「API 키 다운로드」** → `AuthKey_<키ID>.p8`. **한 번만 받을 수 있다** — 바로 `~/keyring-release/` 로 옮긴다. 잃으면 그 키를 폐기하고 새로 만든다.
5. 한 줄 base64 로 바꾸기:
   ```bash
   openssl base64 -A -in AuthKey_<키ID>.p8 -out AuthKey.p8.base64.txt
   ```
   이 파일 내용이 `APPLE_API_PRIVATE_KEY_BASE64` 다.
6. (선택) 자격이 맞는지 맥에서 먼저 본다 — 오류 없이 목록(처음엔 비어 있음)이 나오면 된다:
   ```bash
   xcrun notarytool history --key AuthKey_<키ID>.p8 --key-id <키ID> --issuer <Issuer ID>
   ```

## 3. 업데이트 서명 키

설치된 앱은 새 버전 파일이 이 키로 서명됐는지 확인하고 나서야 설치한다(Tauri 업데이터).

> ⚠ **이 비밀 키(또는 그 비밀번호)를 잃으면, 이미 설치된 모든 앱이 다시는 업데이트를 받지 못한다.** 새 키로 서명한 업데이트는 옛 공개 키를 가진 앱이 거절한다. 그때는 사람들이 새 DMG 를 직접 받아 다시 설치하는 수밖에 없다. 한 번 릴리스한 뒤에는 **키를 새로 만들지 않는다.**

1. 키 만들기(비밀번호를 묻는다 — 반드시 정한다):
   ```bash
   cd /path/to/keyring-notes
   pnpm --filter @keyring-notes/app exec tauri signer generate -w ~/keyring-release/keyring-notes-updater.key
   ```
   `keyring-notes-updater.key`(비밀 키, 한 줄)와 `keyring-notes-updater.key.pub`(공개 키)가 생긴다.
2. **보관** — 아래 둘을 **모두** 한다. GitHub 비밀은 다시 읽을 수 없으므로 보관처가 아니다.
   - 비밀번호 관리자(1Password·Bitwarden 등)에 「keyring-notes 업데이트 서명 키」 항목을 만들고 `keyring-notes-updater.key` 파일 내용과 비밀번호를 함께 넣는다.
   - 오프라인 사본: 암호화한 USB·외장 디스크(디스크 유틸리티에서 「APFS(암호화)」)에 `.key`·`.key.pub` 파일을 둔다. 비밀번호는 같은 곳에 적지 않는다.
   - 저장소·클라우드 드라이브 일반 폴더·메신저·메일에 두지 않는다.
3. **공개 키를 앱에 넣고 커밋** — `app/src-tauri/tauri.conf.json` 의 `plugins.updater.pubkey` 가 `.pub` 파일 내용(한 줄)이다. 지금 쓰는 키의 공개 키는 이미 커밋돼 있으므로, 이 단계는 키를 처음 만들 때만 한다. 공개 키는 비밀이 아니다.
   ```bash
   cat ~/keyring-release/keyring-notes-updater.key.pub   # 이 한 줄을 pubkey 값으로
   git add app/src-tauri/tauri.conf.json && git commit -m "앱: 업데이트 서명 공개 키" && git push
   ```
   자리 표시 값이 남아 있거나 비밀 키와 짝이 안 맞으면 릴리스 워크플로가 실패한다(짝이 안 맞는 릴리스는 기존 사용자의 업데이트를 조용히 깨기 때문이다).

## 4. GitHub 비밀 등록

저장소 → Settings → Secrets and variables → Actions → **New repository secret**. 또는 `gh` 로 파일에서 바로 넣는다(값이 셸 기록에 남지 않는다). 값은 전부 **한 줄**이어야 한다 — 여러 줄 값은 로그 가림이 줄 단위로 어긋날 수 있다.

| 이름 | 값 | `gh` 로 넣기 |
| --- | --- | --- |
| `APPLE_CERTIFICATE` | `DeveloperID.p12.base64.txt` 내용 | `gh secret set APPLE_CERTIFICATE < DeveloperID.p12.base64.txt` |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` 내보내기 비밀번호 | `gh secret set APPLE_CERTIFICATE_PASSWORD` (입력을 묻는다) |
| `APPLE_API_ISSUER` | Issuer ID | `gh secret set APPLE_API_ISSUER` |
| `APPLE_API_KEY` | 키 ID | `gh secret set APPLE_API_KEY` |
| `APPLE_API_PRIVATE_KEY_BASE64` | `AuthKey.p8.base64.txt` 내용 | `gh secret set APPLE_API_PRIVATE_KEY_BASE64 < AuthKey.p8.base64.txt` |
| `TAURI_SIGNING_PRIVATE_KEY` | `keyring-notes-updater.key` 내용 | `gh secret set TAURI_SIGNING_PRIVATE_KEY < keyring-notes-updater.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 3의 비밀번호 | `gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD` |

`gh` 명령은 `~/keyring-release/` 에서 `-R jang2162/keyring-notes` 를 붙여 돌린다. 등록이 끝나면 `~/keyring-release/` 의 `*.base64.txt` 는 지워도 된다(원본 `.p12`·`.p8` 와 업데이트 키는 3의 보관처에 둔다).

## 5. 버전 올리고 릴리스하기

버전의 원천은 **루트 `package.json`** 이고, 아래 명령이 나머지 네 곳(`tauri.conf.json`, `Cargo.toml`, `Cargo.lock`, `packages/core/src/i18n.ts`)을 맞춘다. 손으로 고치지 않는다.

릴리스 커밋 전에 번역본 맨 위의 판(`<!-- source: … @ vX.Y.Z -->`)을 새 버전으로 올린다. 원본에 맞춘 번역만 올린다 — 지난 릴리스 뒤로 원본(`README.md`, `docs/manual/en/`, `examples/plugins/README.md`)이 바뀌었는데 번역이 따라가지 않았으면 그 문서는 판을 그대로 둔다. 어느 원본이 바뀌었는지는 `git diff --name-only v<지난 버전> -- README.md docs/manual/en examples/plugins/README.md` 로 본다. 바꾼 번역본은 CHANGELOG 커밋이나 릴리스 커밋에 함께 stage 한다 — 버전 다섯 파일과 같은 커밋일 필요는 없다. 판 규칙은 `docs/guides/development.md` 「문서」 절.

```bash
pnpm version:set <버전>       # 앞에 v 없이. 예: 0.8.6
pnpm version:check            # 다섯 곳이 같은지
git add package.json app/src-tauri/tauri.conf.json app/src-tauri/Cargo.toml app/src-tauri/Cargo.lock packages/core/src/i18n.ts
git commit -m "릴리스: <버전>"
git push
```

**여기서 그 커밋의 `ci` 가 통과할 때까지 기다린다.** push 하고 몇 초 뒤에 돌린다. 실패하면 0 이 아닌 코드로 끝나고, 실행이 아직 없으면 `gh run watch` 가 ID 를 묻거나 오류를 낸다 — 다시 돌린다.

```bash
gh run watch --exit-status "$(gh run list --workflow ci.yml --commit "$(git rev-parse HEAD)" --json databaseId --jq '.[0].databaseId')"
```

**태그를 만들기 전에 릴리스 워크플로를 같은 커밋에서 한 번 시험 실행한다.** 손으로 띄운 실행은 서명·공증·공개 없이 universal DMG 만 만든다. 릴리스는 PR 을 거치지 않으므로, 워크플로나 앱 빌드가 깨진 것을 태그 전에 볼 자리가 여기뿐이다.

```bash
gh workflow run release-macos.yml --ref main
gh run watch --exit-status "$(gh run list --workflow release-macos.yml --event workflow_dispatch --commit "$(git rev-parse HEAD)" --json databaseId --jq '.[0].databaseId')"
```

둘째 명령은 몇 초 뒤에 돌린다. 실행이 아직 없으면 위와 같이 다시 돌린다. 실패하면 태그를 만들지 않고, 고친 커밋을 push 해 `ci` 부터 다시 본다. 서명과 공증은 이 실행이 보지 않는다.

둘 다 통과를 본 뒤에 태그를 단다.

```bash
git tag v<버전>               # 태그는 v + 버전과 정확히 같아야 한다
git push origin v<버전>
```

- **태그는 CI 가 통과한 `main` 커밋에만 단다.** 릴리스 워크플로는 시험을 돌리지 않고, 첫 잡이 그 커밋의 `ci` 결과만 본다(`scripts/wait-ci.mjs`). 도는 중이면 기다리고, 실패했거나 실행이 없으면 멈춘다. 이것은 안전망이다 — 실패한 커밋에 단 태그는 지우고 다시 달아야 하므로 기다렸다 다는 편이 빠르다.
- 태그 커밋이 `origin/main` 위에 없으면 첫 잡에서 멈추므로 `main` 을 먼저 push 한다.
- 버전 꼴은 `X.Y.Z` 와 `X.Y.Z-preview.N` 둘뿐이다(`scripts/version.mjs`). `-preview.N` 은 prerelease 로 공개되고 「Latest」 가 되지 않으므로, 업데이트 채널을 「시험」 으로 고른 앱에만 나온다(「시험 버전(preview) 내기」).

태그가 올라가면 Actions 의 **release-macos** 가 돈다(20~40분, 공증 대기 포함). 순서와 각 단계에서 멈추는 조건은 워크플로 파일 맨 위 주석에 있다. 성공하면 릴리스가 **바로 공개**되고 파일 다섯이 붙는다: `Keyring-Notes_<버전>_universal.dmg`, `….app.tar.gz`, `….app.tar.gz.sig`, `latest.json`, `SHA256SUMS`.

잡은 셋이다: `plan`(버전·태그·ci 검사) → `build`(빌드·서명·공증·검사) → `publish`(올리고 공개). 저장소 쓰기 권한은 `publish` 에만 있다. `publish` 만 실패했으면 「Re-run failed jobs」 로 그 잡만 다시 돌린다(빌드한 파일은 7일 동안 남는다).

### 시험 버전(preview) 내기

사람이 쓰던 앱에서 확인할 버전이다. 서명, 공증, 파일은 정식과 같고, 앱의 설정 → 정보 → 「업데이트 채널」 이 「시험」 인 사람에게만 간다. 따로 만든 시험용 앱은 식별자가 달라 macOS 권한을 다시 받아야 하므로 사람에게 넘기지 않는다.

1. 버전은 **다음에 낼** 정식 버전에 `-preview.N` 을 붙인다: 0.15.1 다음이 0.16.0 이면 `pnpm version:set 0.16.0-preview.1`. 번역본의 판은 올리지 않고, CHANGELOG 는 `Unreleased` 로 둔다.
2. 나머지는 위와 같다: 커밋을 `main` 에 push → `ci` 통과 → 시험 실행 → 태그 `v0.16.0-preview.1`. 태그 커밋은 `origin/main` 위에 있어야 하므로 **preview 를 내면 그때까지의 `main` 도 공개된다.** 서버를 `main` 에서 빌드하는 사람에게는 그 변경이 바로 간다.
3. 릴리스 글 맨 앞에 앱이 저장하는 자료의 꼴이 바뀌는지, 직전 정식 버전이 그 자료를 여는지 적는다.
4. 공개된 뒤 릴리스에 「Pre-release」 가 붙었고 「Latest」 는 직전 정식 버전에 남아 있는지 본다: `gh release list -L 3`
5. 고칠 것이 나오면 `preview.2` 로 다시 낸다. 확인이 끝나면 **그 커밋 위에 버전 커밋만 더해** 정식을 낸다. 그 사이 들어간 다른 변경이 있으면 무엇이 더 들어갔는지 먼저 알린다.

- **채널이 없는 버전(0.15.1 까지)은 preview 를 보지 못한다.** 채널이 든 첫 버전을 preview 로 내면 그 DMG 를 「응용 프로그램」 에 한 번 덮어 설치하고 채널을 고른다. 식별자와 서명이 같아 자료와 권한은 그대로다.
- 앱의 버전은 내려가지 않는다. 바로 돌아가려면 정식 버전의 DMG 로 덮어 설치한다.
- 앱이 이 기기에 저장한 값의 꼴을 바꾸는 단계는 바꾸기 전에 복사본을 남긴다(`web/src/appDataBackup.ts`). 한 번 나간 preview 가 바꾼 꼴은 배포한 것이다. 고치지 않고 새 단계를 더한다.

## 6. 결과 확인

- 릴리스 페이지에 위 파일 다섯이 있고 「Latest」 표시가 붙었는지.
- 다른 맥(또는 다른 사용자 계정)에서 DMG 를 브라우저로 받아 열고 앱을 「응용 프로그램」 으로 끌어 실행 — **경고 없이** 열려야 한다. 터미널로도 본다:
  ```bash
  spctl --assess --type open --context context:primary-signature -v ~/Downloads/Keyring-Notes_<버전>_universal.dmg
  # … accepted  source=Notarized Developer ID
  ```
- 옛 버전이 설치된 맥에서 앱을 실행하면 몇 초 뒤 레일의 설정 단추와 설정 「정보」 에 주황 점이 찍힌다. 설정 → 정보 → 「설치…」(또는 「업데이트 확인」) → 「업데이트하고 다시 시작」 → 새 버전으로 다시 뜬다. Cmd+Q 를 누르면 「설치하고 종료」·「그냥 종료」·「취소」 를 묻는다 — 「설치하고 종료」 뒤 다시 열면 새 버전이다.

## 업데이트를 로컬에서 시험하기

업데이트 코드(`app/src-tauri/src/app_update.rs`, `web/src/update.tsx`)나 업데이터의 판을 바꿨으면, 공개하기 전에 낮은 버전 → preview → 정식을 실제로 설치해 본다. 공개한 버전의 업데이트 코드가 틀리면 그 설치본은 스스로 고칠 수 없다.

- 저장소의 사본에서 `node scripts/version.mjs set <버전>` 으로 버전마다 빌드한다.
- 덮어쓰기 설정(`tauri build --config <파일>`)에 다른 `identifier`, 일회용 키의 `pubkey`(`tauri signer generate --ci`), `http://127.0.0.1:<포트>/…` 인 `endpoints`, `dangerousInsecureTransportProtocol: true`, `bundle.createUpdaterArtifacts: true`, `bundle.macOS.signingIdentity: "-"` 를 넣는다. 이 설정을 저장소에 두지 않는다.
- 시험 채널이 읽는 릴리스 목록의 주소는 빌드할 때 `KEYRING_APP_RELEASES_API` 로 바꾼다. 실행 중에는 바꿀 수 없다.
- 식별자를 바꿔도 처음 여는 볼트는 사람의 `문서/Keyring Notes` 다. 시험 앱은 홈을 바꾼 채로만 띄운다(`docs/guides/development.md` 「개발 모드」).
- 한 바이트를 바꾼 묶음이 거절되고 앱이 그대로인지도 본다.
- **사람이 쓰는 맥에서는 창이 올라오지 않는 시험 앱으로 돌린다.** 설정의 `visible: false` 만으로는 모자란다. tao 는 뜰 때, wry 는 웹뷰를 만들 때마다 앱을 활성화한다. 사본에서 이렇게 한다.
  - `[patch.crates-io]` 로 tao 와 wry 의 사본을 쓰고, 거기서 활성화하고 창을 앞으로 내는 호출을 뺀다. tao 가 정하는 앱의 종류는 `Prohibited` 로 고정한다. `Info.plist` 에 `LSBackgroundOnly` 를 넣는다.
  - 창은 `visible: false`, `focus: false`, `backgroundThrottling: "disabled"` 로 둔다. 마지막 것이 없으면 숨은 화면의 타이머가 멈출 수 있다.
  - 업데이트로 받을 묶음도 모두 이렇게 빌드한다. 하나라도 빠지면 다시 켜진 앱이 보통 창으로 뜬다.
  - 조작은 Rust 쪽에서 `eval_with_callback` 으로 대화상자의 버튼을 눌러 한다. 띄우는 동안 앞에 있는 앱과 보이는 창을 재고, 바뀌면 시험 앱을 PID 로 끈다.

## 비밀 없이 흐름만 시험하기

Actions → release-macos → **Run workflow**(수동 실행). 릴리스 워크플로·버전·앱 빌드 설정을 바꾼 pull request 에서는 저절로 돈다(목록은 워크플로의 `pull_request.paths`). 서명·공증·릴리스 없이 universal DMG 를 만들어 실행 결과의 Artifacts 에 올린다. 서명이 없으므로 받은 DMG 는 Gatekeeper 가 경고한다 — 빌드가 되는지만 보는 용도다.

로컬에서도 같은 빌드를 할 수 있다(서명 없음):

```bash
pnpm --filter @keyring-notes/app build:mac
# app/src-tauri/target/universal-apple-darwin/release/bundle/dmg/Keyring Notes_<버전>_universal.dmg
```

`build:mac` 은 `CI=true` 로 돌아 DMG 창 꾸미기(Finder AppleScript)를 건너뛴다. `pnpm app:build` 는 그 단계를 돌리므로, Finder 자동화가 막힌 셸(에이전트 샌드박스 등)에서는 `bundle_dmg.sh` 가 `Failed running AppleScript`(exit 64)로 실패하고 `bundle/macos/rw.*.dmg` 중간 파일이 남는다. 그 단계가 돌면 Finder 창이 잠깐 열린다.

## 실패했을 때

먼저 Actions 의 실패한 실행 → 빨간 단계를 연다. 단계 이름으로 찾는다.

| 단계 / 메시지 | 원인과 할 일 |
| --- | --- |
| 태그 커밋이 main 위인지 / `태그 커밋이 main 위에 없다` | `main` 을 push 하지 않았거나 다른 브랜치의 커밋에 태그를 달았다. `main` 에 병합·push 한 뒤 태그를 지우고 그 커밋에 다시 단다. |
| 버전·태그 확인 / `버전이 맞지 않는다` | 태그와 `package.json` 이 다르거나 다섯 곳이 어긋났다. `pnpm version:set <버전>` → 커밋·푸시 → 태그를 지우고 다시 붙인다: `git tag -d v<버전> && git push origin :refs/tags/v<버전> && git tag v<버전> && git push origin v<버전>` |
| 태그 커밋의 ci 가 통과했는지 / `ci 가 통과하지 못했다` | 그 실행을 열어 본다. 코드 문제면 고쳐 `main` 에 push 하고 ci 통과를 본 뒤 태그를 지우고 새 커밋에 다시 단다. 러너·네트워크 탓이면 ci 를 다시 돌려 통과시킨 뒤 릴리스 실행에서 「Re-run failed jobs」. |
| 태그 커밋의 ci 가 통과했는지 / `ci 실행이 없다` | 여러 커밋을 한 번에 push 하면 ci 는 맨 끝 커밋에서만 돈다. 태그를 지우고 ci 가 돈 커밋에 다시 단다. |
| 비밀·공개 키 확인 / `GitHub 비밀이 없다: …` | 적힌 이름의 비밀을 4대로 등록하고 실행 화면에서 「Re-run all jobs」. |
| 비밀·공개 키 확인 / `pubkey 가 자리 표시 값이다` | 3의 3을 한다(공개 키 커밋). 코드가 바뀌었으므로 태그를 다시 붙인다. |
| Apple 중간 인증서(Developer ID G2) / 내려받기·`shasum` 실패 | Apple 서버에서 받지 못했거나 Apple 이 인증서를 바꿨다. 「Re-run all jobs」 로 다시 해 보고, 해시가 계속 다르면 <https://www.apple.com/certificateauthority/> 의 G2 인증서 SHA-256 을 확인해 워크플로의 값을 고친다. |
| Rust 판 확인 / `mise.toml 의 … 이 아니다` | 러너에서 `mise.toml` 의 Rust 판이 깔리지 않았거나 다른 판이 잡혔다. 바로 위 `rustup` 출력을 보고 `scripts/ci-rust.sh` 를 고친다. |
| 빌드·서명·앱 공증 / `failed to import keychain certificate` 류 | `.p12` base64 나 비밀번호가 틀렸다. 1의 4~5를 다시 하고 두 비밀을 다시 넣는다. |
| 아키텍처·Info.plist 검사 / `universal 이 아니다` · `Info.plist 의 … 다르다` | 한 타깃의 툴체인이 빠졌거나 `tauri.conf.json` 의 버전·식별자·실행 파일 이름이 바뀌었다. 고쳐 커밋하고 태그를 다시 붙인다. |
| 서명·공증 검사(앱) / `Developer ID 로 서명되지 않았다` | 인증서가 Developer ID Application 이 아니다(Apple Development 등). 1을 다시 한다. |
| 서명·공증 검사(앱) / `공증되지 않았다` | 빌드 로그에서 `skipping app notarization` 을 찾는다 — 공증 자격(`APPLE_API_*`)이 빠졌거나 틀렸다. 2의 6으로 맥에서 자격을 확인한다. |
| 빌드·서명·앱 공증, DMG 공증·스테이플 / `HTTP status code: 403 … A required agreement is missing or has expired` | 코드 문제가 아니다. Apple 이 새 계약을 냈다. Account Holder 가 <https://developer.apple.com/account> 와 App Store Connect 「비즈니스」 에서 대기 중인 계약에 동의하고, 몇 분 뒤 「Re-run all jobs」. 태그는 그대로 둔다. |
| 업데이트 묶음 검사 / `키 ID 가 다르다` | `TAURI_SIGNING_PRIVATE_KEY` 와 `tauri.conf.json` 의 `pubkey` 가 짝이 아니다. 보관해 둔 짝을 쓴다. **이미 릴리스한 적이 있으면 공개 키를 바꾸지 않는다**(3의 경고). |
| DMG 공증·스테이플 / `DMG 공증 결과: Invalid` · `unknown` | 바로 위에 Apple 의 공증 로그(JSON)가 찍힌다. `issues` 의 `message` 를 본다. 맥에서 `xcrun notarytool history …`(2의 6)로 기록도 볼 수 있다. `unknown` 은 Apple 이 제출을 받지 못한 것이다 — 바로 위 `notarytool` 의 오류를 본다. |
| publish / `올라간 파일이 다르다` · 업로드 오류 | 릴리스는 **드래프트로 남는다**(공개되지 않음). 「Re-run failed jobs」 를 누르면 그 드래프트에 이어 올린다. 그래도 파일이 다르면 드래프트에 모르는 파일이 섞인 것이니 릴리스 페이지에서 드래프트를 지우고 다시 돌린다. |
| publish / `이미 공개됐다` | 그 태그의 릴리스가 이미 나갔다. 공개한 파일은 바꾸지 않는다 — 버전을 올려 새로 낸다. |

공개되기 전에 실패한 실행은 사용자에게 아무 영향이 없다 — 드래프트는 `releases/latest` 가 아니라서 앱과 서버가 보지 않는다.

## 바꾸면 안 되는 것

- **앱 식별자 `com.develma.keyringnotes`**(`tauri.conf.json` 의 `identifier`). 바꾸면 업데이트가 다른 앱으로 보이고 앱 데이터 위치가 갈린다.
- **업데이트 서명 키**(3).
- **릴리스 파일 이름 모양과 `latest.json` 위치**. 설치된 앱은 `https://github.com/jang2162/keyring-notes/releases/latest/download/latest.json` 을 본다(`tauri.conf.json` 의 `plugins.updater.endpoints`). 시험 채널은 GitHub API 의 릴리스 목록에서 같은 이름의 파일을 찾는다(`app_update.rs`). 저장소 이름·소유자를 바꾸면 이 주소도 함께 바뀌어야 하고, 옛 앱은 옛 주소를 계속 본다.

## 참고

- Tauri: [macOS 코드 서명](https://v2.tauri.app/distribute/sign/macos/), [업데이터](https://v2.tauri.app/plugin/updater/)
- Apple: [Developer ID](https://developer.apple.com/developer-id/), [공증](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)
