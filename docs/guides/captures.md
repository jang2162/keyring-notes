# 화면을 찍어 올리기

웹 화면과 공유 화면은 Capturebound(`.capturebound.json`)에 올려 피드백을 받는다. 로그인은 컴퓨터마다 한 번 사람이 터미널에서 `pnpm exec capturebound login` 으로 한다. 받은 피드백은 `capturebound` 스킬의 순서로 처리한다.

```bash
pnpm --filter @keyring-notes/server exec playwright-core install chromium   # 처음 한 번
pnpm captures                                         # 빌드하고 temp/captures/ 에 찍는다. Docker 가 필요하다
pnpm exec capturebound push temp/captures --dry-run   # 화면 키를 확인한다
pnpm exec capturebound push temp/captures
```

- 찍는 화면은 `server/test-db/captures.ts` 에 더하고, 보이는 이름은 `capturebound.yaml` 에 적는다. **키는 한 번 올리면 바꾸지 않는다.** 바꾸면 새 화면이 되고 지난 버전과 피드백은 옛 키에 남는다.
- **올린 캡처는 지울 수 없다.** 그 파일의 지어낸 노트로만 찍는다. 사람의 볼트나 운영 서버의 화면을 올리지 않는다.
- 이미지마다 웹 캡처(`.html`)도 함께 만든다. 같은 화면을 스크립트 없는 HTML 한 장으로 담은 것이고, 웹에서 너비를 바꿔 볼 수 있다. 바이트는 찍을 때마다 달라도 된다.
- **처음 올리는 화면은 `--dry-run` 이 내는 「이미지에 보이지 않는 글」 을 사람이 보고 정한 뒤에 올린다.**
- **해시만 보지 말고 그림을 열어 본다.** 창이 안 보이는 그림도 두 번 찍으면 같다. 새로 여는 창은 `shown` 으로 기다린다.
- **코드가 같으면 그림도 같아야 한다.** 화면이나 자료를 더했으면 두 번 찍어 이미지가 같은지 본다. 글꼴과 렌더링이 운영체제마다 달라 macOS 에서만 찍는다.
- 빌드, 훅, CI 는 이 서버를 부르지 않는다.
- `capturebound-mcp` 의 버전을 올리면 스킬을 다시 복사한다: `cp node_modules/capturebound-mcp/skill/SKILL.md .ruler/skills/capturebound/`
