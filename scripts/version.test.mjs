import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isReleaseVersion } from "./version.mjs";
import { updaterJson } from "./updater-json.mjs";

test("정식과 preview.N 만 낼 수 있다", () => {
  for (const v of ["0.16.0", "1.0.0", "0.16.0-preview.1", "0.16.0-preview.10"]) assert.equal(isReleaseVersion(v), true, v);
  for (const v of [
    "0.16.0-beta.1",
    "0.16.0-rc.1",
    "0.16.0-preview",
    "0.16.0-preview.01",
    "0.16.0-preview.1.2",
    "0.16.0-Preview.1",
    "0.16.0+1",
    "v0.16.0",
    "0.16",
    "",
  ])
    assert.equal(isReleaseVersion(v), false, v);
});

test("preview 도 정식과 같은 latest.json 을 갖는다", () => {
  const json = updaterJson({ version: "0.16.0-preview.1", url: "https://x/a.tar.gz", signature: "s", pubDate: "2026-12-26T00:00:00Z" });
  assert.equal(json.version, "0.16.0-preview.1");
  assert.deepEqual(Object.keys(json.platforms), ["darwin-aarch64", "darwin-x86_64"]);
});

// 정식 채널의 앱과 서버는 releases/latest 를 본다. preview 가 그 자리를 가져가면 고른 적 없는 사람에게 시험 버전이 간다
test("preview 는 prerelease 로 공개하고 Latest 를 가져가지 않는다", () => {
  const workflow = readFileSync(new URL("../.github/workflows/release-macos.yml", import.meta.url), "utf8");
  assert.match(workflow, /case "\$version" in \*-\*\) prerelease=true ;; \*\) prerelease=false/);
  assert.match(
    workflow,
    /if \[ "\$PRERELEASE" = true \]; then\s+gh release edit "\$TAG" --draft=false --prerelease --latest=false\s+else\s+gh release edit "\$TAG" --draft=false --latest\s+fi/,
  );
  // 서명, 공증, 업데이트 파일은 버전 꼴로 갈리지 않는다: build 잡은 prerelease 를 모른다
  const build = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  publish:"));
  assert.doesNotMatch(build, /prerelease/i);
});
