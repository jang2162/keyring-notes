import { describe, expect, it } from "vitest";
import { LocalVault, MemoryStore, setLocked, sha256Hex, utf8, withoutEdited, type TreeNode } from "../src/index.js";

const LOCKED = "---\nlocked: true\n---\n";
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string }) => e.code ?? String(e),
  );

async function vault() {
  const store = new MemoryStore();
  for (const [p, c] of Object.entries({
    "W/A.md": LOCKED + "# A\n- [ ] 일\n[[W/자유]]\n",
    "W/A/하위.md": "# 하위\n- [ ] 일\n",
    "W/자유.md": "# 자유\n",
    "W/B.md": "# B\n",
    "W/B/속.md": LOCKED,
  }))
    store.touch(p, c);
  await store.write("W/A/그림.png", new Uint8Array([1]));
  const v = new LocalVault(store);
  await v.open();
  const dump = async () =>
    Object.fromEntries(await Promise.all((await store.list()).map(async (f) => [f.path, await sha256Hex((await store.read(f.path))!)] as const)));
  return { store, v, dump, hash: async (p: string) => sha256Hex((await store.read(p))!) };
}

describe("기기 볼트의 잠금", () => {
  it("잠긴 노트와 그 아래를 바꾸는 모든 길을 거부하고 파일이 그대로다", async () => {
    const { v, dump, hash } = await vault();
    const before = await dump();
    const a = await hash("W/A.md");
    const sub = await hash("W/A/하위.md");
    const png = await hash("W/A/그림.png");
    const ways: Record<string, () => Promise<unknown>> = {
      write: () => v.write("W/A.md", "x", a),
      writeStale: () => v.write("W/A.md", "x", "0"),
      writeChild: () => v.write("W/A/하위.md", "x", sub),
      createChild: () => v.write("W/A/새.md", "x", null),
      createChildNfd: () => v.write("W/A/새.md".normalize("NFD"), "x", null),
      createChildCase: () => v.write("w/a/새.md", "x", null),
      writeMany: () =>
        v.writeMany(
          [
            { path: "W/새.md", content: "x", baseHash: null },
            { path: "W/A/하위.md", content: "x", baseHash: sub },
          ],
          "m",
        ),
      remove: () => v.remove("W/A.md", a),
      removeChild: () => v.remove("W/A/하위.md", sub),
      removeAttachment: () => v.remove("W/A/그림.png", png),
      removeParent: async () => v.remove("W/B.md", await hash("W/B.md")),
      move: () => v.move("W/A.md", "W/Z.md", a),
      moveOut: () => v.move("W/A/하위.md", "W/하위.md", sub),
      moveIn: async () => v.move("W/자유.md", "W/A/자유.md", await hash("W/자유.md")),
      moveNode: () => v.moveNode("W/A", "W/Z"),
      moveParent: () => v.moveNode("W/B", "W/C"),
      moveFiles: () => v.moveFiles([["W/A/하위.md", "W/하위.md"]], "m"),
      deleteNode: () => v.deleteNode("W/A"),
      deleteParent: () => v.deleteNode("W/B"),
      deleteRoot: () => v.deleteNode("W"),
      putFile: () => v.putFile("W/A/새.png", new Uint8Array([2])),
      replaceFile: () => v.replaceFile("W/A/그림.png", new Uint8Array([2]), png),
      restoreFiles: () => v.restoreFiles([{ path: "W/A/되.md", content: "x" }]),
      setTask: () => v.setTask("W/A.md", 5, true, a),
      unlockAndEdit: () => v.write("W/A.md", "# A 고침\n", a),
    };
    for (const [name, fn] of Object.entries(ways)) expect([name, await code(fn())]).toEqual([name, "locked"]);
    expect(await dump()).toEqual(before);
    expect(v.search("하위").length).toBeGreaterThan(0);
  });

  it("잠금만 푸는 쓰기는 되고, 그 뒤에는 고쳐진다. 되돌리기로 잠긴 판을 되살리면 다시 잠긴다", async () => {
    const { v } = await vault();
    const doc = await v.read("W/A.md");
    const off = await v.write("W/A.md", setLocked(doc.content, false), doc.hash);
    expect(await code(v.write("W/A/새.md", "x", null))).toBe("ok");
    const edited = await v.write("W/A.md", off.content + "더\n", off.hash);
    const first = v.history("W/A.md").at(-1)!;
    await v.rollback("W/A.md", first.rev, edited.hash);
    expect(await code(v.write("W/A/둘.md", "x", null))).toBe("locked");
    const cur = await v.read("W/A.md");
    expect(await code(v.rollback("W/A.md", first.rev, cur.hash))).toBe("ok"); // 잠금 말고 바뀌는 것이 없다
    expect(await code(v.rollback("W/A.md", v.history("W/A.md")[2].rev, cur.hash))).toBe("locked");
  });

  it("휴지통에서 잠긴 노드 안으로는 되살리지 못한다", async () => {
    const { v } = await vault();
    await v.write("W/자유/속.md", "글\n", null);
    await v.remove("W/자유/속.md", (await v.read("W/자유/속.md")).hash);
    const free = await v.read("W/자유.md");
    await v.write("W/자유.md", setLocked(free.content, true), free.hash);
    expect(await code(v.restoreTrash(v.trash().items[0].id))).toBe("locked");
  });

  it("다른 창이나 앱 밖에서 방금 잠근 것도 바로 막는다", async () => {
    const { v, store } = await vault();
    store.touch("W/자유.md", LOCKED);
    expect(await code(v.write("W/자유/새.md", "x", null))).toBe("locked");
    expect(await code(v.putFile("W/자유/새.png", new Uint8Array([1])))).toBe("locked");
  });

  it("동기화로 받은 것과 다른 노트를 옮기며 고치는 링크는 막지 않는다", async () => {
    const { v, hash } = await vault();
    const r = await v.move("W/자유.md", "W/옮김.md", await hash("W/자유.md"));
    expect(r.linksUpdated).toContain("W/A.md");
    const applied = await v.applySync(
      [
        { path: "W/A/하위.md", data: utf8("서버 글\n"), expect: await hash("W/A/하위.md") },
        { path: "W/A/그림.png", data: null, expect: await hash("W/A/그림.png") },
      ],
      "받음",
    );
    expect(applied).toHaveLength(2);
  });

  it("다른 노트의 이름으로 잠긴 노트에 글을 넣거나 잠금을 풀 수 없다", async () => {
    const note = (src: string, wiki: string, url: string) =>
      `---\nsources: ${src}\nlocked: !!bool true\n---\n앞 [[${wiki}]] 중요한 글 [글](<${url}>) %% 비밀 %%\n`;
    const cases: [string, string, string, string][] = [
      ["W/자유]]. 넣은 글 [[끝.md", "W/자유.md", "W/자유", "자유%5D%5D. 넣은 글 %5B%5B끝.md"],
      ["W/자유%%.md", "W/자유.md", "W/자유", "자유%25%25.md"],
      ["W/b: {x.md", "W/자유.md", "W/자유", "./b%3A %7Bx.md"],
      ["W/자유\u202E.md", "W/자유.md", "W/자유", "자유%E2%80%AE.md"],
      ["W/자유&lt;b.md", "W/자유.md", "W/자유", "자유%26lt%3Bb.md"],
    ];
    for (const [to, ...expected] of cases) {
      const { v, store, hash } = await vault();
      store.touch("W/A.md", note("W/자유.md", "W/자유", "자유.md"));
      expect((await v.move("W/자유.md", to, await hash("W/자유.md"))).linksLeft, to).toEqual(["W/A.md"]);
      expect(withoutEdited(new TextDecoder().decode((await store.read("W/A.md"))!)), to).toBe(note(...(expected as [string, string, string])));
      expect(await code(v.write("W/A/새.md", "x", null)), to).toBe("locked");
    }
  });

  it("상위가 잠근 노트에도 허용한 글자만 적고, 다른 창이 방금 잠근 것도 본다", async () => {
    const { v, store, hash } = await vault();
    const body = async (p: string) => withoutEdited(new TextDecoder().decode((await store.read(p))!));
    store.touch("W/A/하위.md", "[[W/자유]]\n");
    store.touch("W/열린.md", "[[W/자유]]\n");
    store.touch("W/열린/속.md", "[[W/자유]]\n");
    await v.rescan();
    store.touch("W/열린.md", LOCKED + "[[W/자유]]\n");
    const r = await v.move("W/자유.md", "W/R&D.md", await hash("W/자유.md"));
    expect(r.linksLeft.sort()).toEqual(["W/A/하위.md", "W/A.md", "W/열린.md", "W/열린/속.md"].sort());
    for (const p of ["W/A/하위.md", "W/열린/속.md"]) expect(await body(p), p).toBe("[[W/자유]]\n");
  });

  it("트리에 스스로 잠긴 노트를 표시한다", async () => {
    const { v } = await vault();
    const marked: string[] = [];
    const walk = (ns: TreeNode[]) => ns.forEach((n) => (n.locked && marked.push(n.path), walk(n.children ?? [])));
    walk(v.tree());
    expect(marked.sort()).toEqual(["W/A.md", "W/B/속.md"]);
  });
});
