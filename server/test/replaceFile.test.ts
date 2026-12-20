import { chmod, lstat, mkdir, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import * as fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replaceFile, SIBLING_TMP } from "../src/replaceFile.js";
import { ScopedVault } from "../src/scoped.js";
import { hashContent } from "../src/vault.js";
import { openVault, ownerPrincipal, tempDir } from "./helpers.js";

const failing = vi.hoisted(() => ({ rename: [] as string[], write: null as string | null }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof fs>();
  const fail = (code: string) => Object.assign(new Error(code), { code });
  return {
    ...real,
    rename: (...a: Parameters<typeof real.rename>) => {
      const code = failing.rename.shift();
      return code ? Promise.reject(fail(code)) : real.rename(...a);
    },
    writeFile: (...a: Parameters<typeof real.writeFile>) => {
      const code = failing.write;
      failing.write = null;
      return code ? Promise.reject(fail(code)) : real.writeFile(...a);
    },
  };
});

let t: Awaited<ReturnType<typeof tempDir>>;
let root: string;
beforeEach(async () => {
  t = await tempDir("keyring-replace-");
  root = path.join(t.dir, "vault");
  await mkdir(root, { recursive: true });
});
afterEach(async () => {
  failing.rename = [];
  failing.write = null;
  await t.cleanup();
});
const leftovers = async () => (await readdir(root, { recursive: true })).filter((p) => /tmp/.test(p) && !p.endsWith("tmp"));

describe("노트를 쓰는 동안 읽기", () => {
  it("읽는 쪽은 쓰기 전의 글이나 쓴 뒤의 글만 받는다", async () => {
    const v = await openVault(root);
    const me = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
    const text = (n: number) => `${n} `.repeat(60_000);
    let hash = (await me.write("W/a.md", text(0), null)).hash;
    const known = new Set([hash]);
    const seen = new Set<string>();
    let writing = true;
    const read = async () => {
      while (writing) {
        const d = await me.read("W/a.md");
        expect(d.hash).toBe(hashContent(d.content));
        seen.add(d.hash);
        for (const s of await me.fileStates(["W/a.md"])) seen.add(s.hash!);
      }
    };
    const readers = [read(), read(), read(), read()];
    for (let i = 1; i <= 15; i++) known.add((hash = (await me.write("W/a.md", text(i), hash)).hash));
    writing = false;
    await Promise.all(readers);
    expect(seen.size).toBeGreaterThan(3);
    expect([...seen].filter((h) => !known.has(h))).toEqual([]);
    expect(await leftovers()).toEqual([]);
  }, 30_000);
});

describe("파일을 갈아 끼우기", () => {
  it("권한을 지키고, 심볼릭 링크는 가리키는 파일을 바꾼다", async () => {
    const real = path.join(root, "real.md");
    await writeFile(real, "옛글");
    await chmod(real, 0o640);
    await symlink(real, path.join(root, "link.md"));
    await replaceFile(root, path.join(root, "link.md"), "새글");
    expect(await readFile(real, "utf8")).toBe("새글");
    expect((await stat(real)).mode & 0o777).toBe(0o640);
    expect((await lstat(path.join(root, "link.md"))).isSymbolicLink()).toBe(true);
    expect(await leftovers()).toEqual([]);
  });

  it("다른 장치를 마운트한 폴더면 그 폴더 안에서 갈아 끼운다", async () => {
    const file = path.join(root, "a.md");
    await writeFile(file, "옛글");
    const before = (await stat(file)).ino;
    failing.rename = ["EXDEV"];
    await replaceFile(root, file, "새글");
    expect(await readFile(file, "utf8")).toBe("새글");
    expect((await stat(file)).ino).not.toBe(before);
    expect(await leftovers()).toEqual([]);
  });

  it("갈아 끼울 수 없으면(파일 하나만 마운트) 그 자리에 쓴다", async () => {
    const file = path.join(root, "a.md");
    await writeFile(file, "옛글");
    const before = (await stat(file)).ino;
    failing.rename = ["EBUSY"];
    await replaceFile(root, file, "새글");
    expect(await readFile(file, "utf8")).toBe("새글");
    expect((await stat(file)).ino).toBe(before);
    expect(await leftovers()).toEqual([]);
  });

  it("디스크가 차면 있던 글을 건드리지 않고 실패한다", async () => {
    const file = path.join(root, "a.md");
    await writeFile(file, "옛글");
    failing.write = "ENOSPC";
    await expect(replaceFile(root, file, "새글")).rejects.toMatchObject({ code: "ENOSPC" });
    expect(await readFile(file, "utf8")).toBe("옛글");
  });

  it("읽기 전용인 노트는 덮지 않고 실패한다. 묶음의 도중이면 앞서 쓴 것도 되돌아간다", async () => {
    const v = await openVault(root);
    const me = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
    const a = await me.write("W/a.md", "가", null);
    const b = await me.write("W/b.md", "나", null);
    const before = await Promise.all(["W/a.md", "W/b.md"].map(async (p) => (await me.read(p)).content));
    await chmod(path.join(root, "W/b.md"), 0o444);
    await symlink(path.join(root, "W/b.md"), path.join(root, "link.md"));
    await expect(replaceFile(root, path.join(root, "link.md"), "새글")).rejects.toMatchObject({ code: "EACCES" });
    await expect(me.write("W/b.md", "나2", b.hash)).rejects.toMatchObject({ code: "EACCES" });
    const ops = [
      { op: "write" as const, path: "W/a.md", content: "가2", baseHash: a.hash },
      { op: "write" as const, path: "W/b.md", content: "나2", baseHash: b.hash },
    ];
    await expect(me.batch(ops, "묶음")).rejects.toMatchObject({ code: "EACCES" });
    expect(await Promise.all(["W/a.md", "W/b.md"].map((p) => readFile(path.join(root, p), "utf8")))).toEqual(before);
    expect((await stat(path.join(root, "W/b.md"))).mode & 0o777).toBe(0o444);
    expect(await leftovers()).toEqual([]);
  });

  it("위키의 목차와 기록도 갈아 끼운다", async () => {
    const v = await openVault(root);
    const me = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
    await me.createTopic("W/주제");
    const files = ["index.md", "log.md"].map((f) => path.join(root, "W/주제/wiki", f));
    const inodes = () => Promise.all(files.map(async (f) => (await stat(f)).ino));
    const before = await inodes();
    await me.write("W/주제/wiki/새.md", "# 새", null);
    const after = await inodes();
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(await readFile(files[0], "utf8")).toContain("새");
  });

  it("쓰다 죽어 남은 임시 파일은 트리와 이력에 나오지 않고, 서버가 켜질 때 치운다", async () => {
    await mkdir(path.join(root, ".keyring", "tmp"), { recursive: true });
    await writeFile(path.join(root, ".keyring", "tmp", "abc"), "쓰다 만 글");
    const v = await openVault(root);
    const me = new ScopedVault(v.vault, ownerPrincipal, v.index, v.wiki);
    expect(await leftovers()).toEqual([]);
    const d = await me.write("W/a.md", "글", null);
    await writeFile(path.join(root, "W", `${SIBLING_TMP}abc`), "쓰다 만 글");
    // 커밋할 서버 밖 변경이 없다
    expect(await v.vault.absorbOutsideChanges()).toBeNull();
    expect(JSON.stringify(await me.tree())).not.toContain("tmp");
    expect(await v.vault.git.pathsOf(d.rev!)).toEqual(["W/a.md"]);
  });
});
