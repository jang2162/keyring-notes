import { readdir, readFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScopedVault } from "../src/scoped.js";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";

const log = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof fs>();
  return {
    ...real,
    rename: (...a: Parameters<typeof real.rename>) => (log.calls.push(`쓰기 ${String(a[1])}`), real.rename(...a)),
    rm: (...a: Parameters<typeof real.rm>) => (log.calls.push(`지우기 ${String(a[0])}`), real.rm(...a)),
  };
});

let t: Awaited<ReturnType<typeof tempDir>>;
let root: string;
let me: ScopedVault;
beforeEach(async () => {
  t = await tempDir("keyring-order-");
  root = path.join(t.dir, "vault");
  const v = await openVault(root);
  me = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
});
afterEach(() => t.cleanup());
const files = async () => (await readdir(root, { recursive: true })).filter((p) => p.endsWith(".md") && !p.startsWith(".")).sort();

describe("일괄 쓰기의 순서", () => {
  it("노트를 폴더째 옮길 때 모두 쓴 뒤에 옛 자리를 지운다", async () => {
    for (const p of ["W/a.md", "W/a/x.md", "W/a/y.md"]) await me.write(p, `${p}\n`, null);
    log.calls = [];
    await me.moveNode("W/a", "W/b");
    const mine = log.calls.filter((c) => c.includes(`${root}${path.sep}W`));
    const at = (what: string) => mine.flatMap((c, i) => (c.startsWith(what) ? [i] : []));
    expect([at("쓰기").length, at("지우기").length]).toEqual([3, 3]);
    expect(Math.min(...at("지우기"))).toBeGreaterThan(Math.max(...at("쓰기")));
    expect(await files()).toEqual(["W/b.md", "W/b/x.md", "W/b/y.md"]);
  });

  it("대소문자만 다른 자리로 함께 옮기면 디스크가 무엇이든 둘 다 제자리에 둔다", async () => {
    const [x, y] = [await me.write("W/x.md", "하나\n", null), await me.write("W/y.md", "둘\n", null)];
    const move = me.batch([
      { op: "move", from: "W/x.md", to: "V/A.md", baseHash: x.hash },
      { op: "move", from: "W/y.md", to: "V/a.md", baseHash: y.hash },
    ]);
    await expect(move).rejects.toMatchObject({ code: "file_exists" });
    expect(await files()).toEqual(["W/x.md", "W/y.md"]);
    expect(await readFile(path.join(root, "W/x.md"), "utf8")).toContain("하나");
    expect(await readFile(path.join(root, "W/y.md"), "utf8")).toContain("둘");
  });

  it("지운 파일의 자리에 같은 묶음에서 폴더를 만들 수 있다", async () => {
    const { hash } = await me.putAttachment("W/그림", new Uint8Array([1]));
    await me.batch([
      { op: "delete", path: "W/그림", baseHash: hash! },
      { op: "write", path: "W/그림/설명.md", content: "글\n", baseHash: null },
    ]);
    expect(await files()).toEqual(["W/그림/설명.md"]);
  });

  it("폴더에 하나뿐인 첨부를 그 폴더의 이름으로 옮기고, 다시 폴더 안으로 옮길 수 있다", async () => {
    const list = async () => (await readdir(path.join(root, "W"), { recursive: true })).sort();
    const { hash } = await me.putAttachment("W/자료/안/하나", new Uint8Array([49]));
    await me.batch([{ op: "move", from: "W/자료/안/하나", to: "W/자료", baseHash: hash! }]);
    expect(await list()).toEqual(["자료"]);
    expect(await readFile(path.join(root, "W/자료"), "utf8")).toBe("1");
    await me.batch([{ op: "move", from: "W/자료", to: "W/자료/하나", baseHash: hash! }]);
    expect(await list()).toEqual(["자료", "자료/하나"]);
  });

  it("폴더에 다른 파일이 남으면 그 이름으로 옮기지 못하고, 모두 제자리에 있다", async () => {
    const { hash } = await me.putAttachment("W/자료/하나", new Uint8Array([49]));
    await me.putAttachment("W/자료/둘", new Uint8Array([50]));
    await expect(me.batch([{ op: "move", from: "W/자료/하나", to: "W/자료", baseHash: hash! }])).rejects.toThrow();
    expect(await readFile(path.join(root, "W/자료/하나"), "utf8")).toBe("1");
    expect(await readFile(path.join(root, "W/자료/둘"), "utf8")).toBe("2");
  });
});
