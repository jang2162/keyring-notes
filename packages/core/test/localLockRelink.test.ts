import { expect, it, vi } from "vitest";
import { LocalVault, MemoryStore, sha256Hex } from "../src/index.js";

/** 링크 갱신이 잘못돼 잠금을 지웠다고 친다 */
vi.mock("../src/links.js", async (original) => ({
  ...(await original<typeof import("../src/links.js")>()),
  rewriteLinks: (content: string) =>
    content.includes("[[W/b]]") ? { content: content.replace("locked: true\n", "").replace("W/b", "W/c"), count: 1, left: false } : null,
}));

it("기기 볼트: 링크 갱신의 결과가 잠금을 바꾸면 그 노트의 갱신만 버린다", async () => {
  const store = new MemoryStore();
  store.touch("W/a.md", "---\nlocked: true\n---\n[[W/b]]\n");
  store.touch("W/b.md", "# b\n");
  store.touch("W/열린.md", "[[W/b]]\n");
  const v = new LocalVault(store);
  await v.open();
  const text = async (p: string) => new TextDecoder().decode((await store.read(p))!);
  const r = await v.move("W/b.md", "W/c.md", await sha256Hex((await store.read("W/b.md"))!));
  expect([r.linksUpdated, r.linksLeft]).toEqual([["W/열린.md"], ["W/a.md"]]);
  expect(await text("W/a.md")).toBe("---\nlocked: true\n---\n[[W/b]]\n");
  expect(await text("W/열린.md")).toContain("[[W/c]]");
});
