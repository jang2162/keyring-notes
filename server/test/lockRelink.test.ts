import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";
import { ScopedVault } from "../src/scoped.js";
import { hashContent } from "../src/vault.js";

/** 링크 갱신이 잘못돼 잠금을 지웠다고 친다 */
vi.mock("@keyring-notes/core", async (original) => ({
  ...(await original<typeof import("@keyring-notes/core")>()),
  rewriteLinks: (content: string) =>
    content.includes("[[W/b]]") ? { content: content.replace("locked: true\n", "").replace("W/b", "W/c"), count: 1, left: false } : null,
}));

let cleanup: () => Promise<void>;
let opened: Awaited<ReturnType<typeof openVault>>;
beforeEach(async () => {
  const t = await tempDir("keyring-relink-");
  cleanup = t.cleanup;
  opened = await openVault(path.join(t.dir, "vault"));
});
afterEach(async () => {
  opened.index.close();
  await cleanup();
});

it("링크 갱신의 결과가 잠금을 바꾸면 그 노트의 갱신만 버린다", async () => {
  const owner = new ScopedVault(opened.vault, ownerPrincipal, opened.index, opened.wiki);
  const locked = "---\nlocked: true\n---\n[[W/b]]\n";
  await owner.batch([
    { op: "write", path: "W/b.md", content: "# b\n", baseHash: null },
    { op: "write", path: "W/a.md", content: locked, baseHash: null },
    { op: "write", path: "W/열린.md", content: "[[W/b]]\n", baseHash: null },
  ]);
  const b = await opened.vault.read("W/b.md");
  const r = await owner.batch([{ op: "move", from: "W/b.md", to: "W/c.md", baseHash: hashContent(b.content) }]);
  expect([r.linksUpdated, r.linksLeft]).toEqual([["W/열린.md"], ["W/a.md"]]);
  expect((await opened.vault.read("W/a.md")).content).toMatch(/locked: true\n[^]*\[\[W\/b\]\]/);
  expect((await opened.vault.read("W/열린.md")).content).toContain("[[W/c]]");
});
