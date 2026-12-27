import { setLocked } from "../src/noteLock.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  conflictCopyPath,
  ConflictError,
  HttpRemote,
  LocalVault,
  MemoryStore,
  NotFoundError,
  parseFrontmatter,
  parseVaultSettings,
  REQUEST_TIMEOUT_MS,
  RequestTimeoutError,
  RESPONSE_IDLE_TIMEOUT_MS,
  requestTimeout,
  sha256Hex,
  SyncEngine,
  withoutEdited,
} from "../src/index.js";
import { FakeServer } from "./fakeServer.js";

async function device(name = "폰") {
  const store = new MemoryStore();
  const v = new LocalVault(store, { author: name });
  await v.open();
  return { store, v };
}

/** 노트 내용. 기기가 쓸 때 적은 수정 시각(edited)은 빼고 본다 — 시각을 보는 시험은 아래 「수정 시각」 묶음에 따로 있다 */
async function content(v: LocalVault, p: string) {
  return withoutEdited((await v.read(p)).content);
}

/** 서버의 노트 내용(수정 시각은 빼고) */
const body = (text: string | undefined) => (text === undefined ? undefined : withoutEdited(text));

describe("동기화", () => {
  it("처음 연결: 서버 문서는 받고 기기 문서는 보낸다", async () => {
    const server = new FakeServer();
    await server.put("서버.md", "서버에서 쓴 글");
    await server.put("그림.png", new Uint8Array([1, 2, 3]));
    const { v, store } = await device();
    await v.write("기기.md", "오프라인에서 쓴 글", null);
    const r = await new SyncEngine(v, server).run();
    expect(r.pulled.sort()).toEqual(["그림.png", "서버.md"]);
    expect(r.pushed).toEqual(["기기.md"]);
    expect(await content(v, "서버.md")).toBe("서버에서 쓴 글");
    expect([...(await store.read("그림.png"))!]).toEqual([1, 2, 3]);
    expect(body(server.text("기기.md"))).toBe("오프라인에서 쓴 글");
    // 다시 돌리면 할 일이 없다
    const again = await new SyncEngine(v, server).run();
    expect([again.pulled, again.pushed, again.conflicts, again.errors].flat()).toEqual([]);
  });

  it("한쪽만 바뀌면 그쪽을 반영하고, 삭제도 전한다", async () => {
    const server = new FakeServer();
    await server.put("a.md", "1");
    await server.put("b.md", "b");
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await server.put("a.md", "2 (서버)");
    const b = await v.read("b.md");
    await v.remove("b.md", b.hash);
    const r = await sync.run();
    expect(r.pulled).toEqual(["a.md"]);
    expect(r.deletedRemote).toEqual(["b.md"]);
    expect(await content(v, "a.md")).toBe("2 (서버)");
    expect(server.files.has("b.md")).toBe(false);
    server.files.delete("a.md");
    expect((await sync.run()).deletedLocal).toEqual(["a.md"]);
    await expect(v.read("a.md")).rejects.toBeInstanceOf(NotFoundError);
    // 동기화로 받은 변경도 이력에 남는다
    expect(v.history("a.md").map((h) => h.author)).toContain("sync");
  });

  it("양쪽이 다르게 바뀌면 덮어쓰지 않고 충돌 사본을 만든다", async () => {
    const server = new FakeServer();
    await server.put("메모.md", "원래");
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    const d = await v.read("메모.md");
    await v.write("메모.md", "기기에서 고침", d.hash);
    await server.put("메모.md", "서버에서 고침");
    const r = await sync.run();
    expect(r.conflicts).toHaveLength(1);
    const copy = r.conflicts[0].copy;
    expect(copy).toMatch(/^메모 \(sync conflict copy \d{8}-\d{4}\)\.md$/);
    expect(await content(v, "메모.md")).toBe("서버에서 고침");
    expect(await content(v, copy)).toBe("기기에서 고침");
    expect(body(server.text(copy))).toBe("기기에서 고침");
    expect(body(server.text("메모.md"))).toBe("서버에서 고침");
    const again = await sync.run();
    expect([again.pulled, again.pushed, again.conflicts].flat()).toEqual([]);
  });

  it("잠긴 노트의 충돌 사본은 잠그지 않는다", async () => {
    const server = new FakeServer();
    await server.put("메모.md", "원래");
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    const d = await v.write("메모.md", "기기에서 고침", (await v.read("메모.md")).hash);
    await v.write("메모.md", setLocked(d.content, true), d.hash);
    await server.put("메모.md", "서버에서 고침");
    const { copy } = (await sync.run()).conflicts[0];
    expect(await content(v, copy)).toBe("기기에서 고침");
    expect(body(server.text(copy))).toBe("기기에서 고침");
  });

  it("양쪽이 서로 다른 곳을 고쳤으면 자동으로 합친다", async () => {
    const doc = "# 메모\n\n## 아침\n운동\n\n## 저녁\n독서\n";
    const server = new FakeServer();
    await server.put("메모.md", doc);
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.write("메모.md", doc.replace("운동", "운동 30분"), (await v.read("메모.md")).hash);
    await server.put("메모.md", doc.replace("독서", "독서 1시간"));
    const r = await sync.run();
    expect(r.conflicts).toEqual([]);
    expect(r.merged).toEqual(["메모.md"]);
    const merged = doc.replace("운동", "운동 30분").replace("독서", "독서 1시간");
    expect(await content(v, "메모.md")).toBe(merged);
    expect(body(server.text("메모.md"))).toBe(merged);
    expect(v.history("메모.md")[0].message).toContain("merged automatically");
    // 그 뒤로는 같다
    const again = await sync.run();
    expect([again.pulled, again.pushed, again.merged, again.conflicts].flat()).toEqual([]);
  });

  it("서버에서 받은 적 없는(처음부터 양쪽에 있던) 문서도 다음부터는 합친다", async () => {
    const doc = "a\nb\nc\nd\ne\n";
    const server = new FakeServer();
    await server.put("x.md", doc);
    const { v, store } = await device();
    store.touch("x.md", doc); // 같은 내용이 기기에도 이미 있다(예: 폴더를 복사해 옴)
    await v.rescan();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.write("x.md", doc.replace("a", "A"), (await v.read("x.md")).hash);
    await server.put("x.md", doc.replace("e", "E"));
    expect((await sync.run()).merged).toEqual(["x.md"]);
    expect(await content(v, "x.md")).toBe("A\nb\nc\nd\nE\n");
  });

  it("처음 연결했는데 양쪽 내용이 다르면(기준점 없음) 합치지 않고 사본", async () => {
    const server = new FakeServer();
    await server.put("y.md", "서버\n");
    const { v } = await device();
    await v.write("y.md", "기기\n", null);
    const r = await new SyncEngine(v, server).run();
    expect(r.merged).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
  });

  it("지운 쪽과 고친 쪽이 갈리면 고친 쪽을 살린다", async () => {
    const server = new FakeServer();
    await server.put("x.md", "x");
    await server.put("y.md", "y");
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    // x: 기기에서 지우고 서버에서 고침 → 서버 것을 살림
    await v.remove("x.md", (await v.read("x.md")).hash);
    await server.put("x.md", "x 서버 수정");
    // y: 서버에서 지우고 기기에서 고침 → 기기 것을 다시 올림
    await v.write("y.md", "y 기기 수정", (await v.read("y.md")).hash);
    server.files.delete("y.md");
    const r = await sync.run();
    expect(await content(v, "x.md")).toBe("x 서버 수정");
    expect(body(server.text("y.md"))).toBe("y 기기 수정");
    expect(r.conflicts).toEqual([]);
  });

  it("보내는 순간 서버가 바뀌었으면(409) 충돌로 처리한다", async () => {
    const server = new FakeServer();
    await server.put("a.md", "1");
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.write("a.md", "기기", (await v.read("a.md")).hash);
    // 목록을 받은 뒤 쓰기 직전에 다른 기기가 고친다
    const orig = server.manifest.bind(server);
    server.manifest = async () => {
      const m = await orig();
      await server.put("a.md", "다른 기기");
      return m;
    };
    const r = await sync.run();
    expect(r.conflicts.map((c) => c.path)).toEqual(["a.md"]);
    expect(body(server.text("a.md"))).toBe("다른 기기");
    expect(await content(v, r.conflicts[0].copy)).toBe("기기");
  });

  it("오프라인이면 아무것도 잃지 않고 멈춘다", async () => {
    const server = new FakeServer();
    const { v } = await device();
    await v.write("a.md", "글", null);
    server.offline = true;
    await expect(new SyncEngine(v, server).run()).rejects.toBeInstanceOf(TypeError);
    server.offline = false;
    expect((await new SyncEngine(v, server).run()).pushed).toEqual(["a.md"]);
  });

  it("두 기기가 서버를 거쳐 같은 내용이 된다", async () => {
    const server = new FakeServer();
    const a = await device("노트북");
    const b = await device("폰");
    const sa = new SyncEngine(a.v, server);
    const sb = new SyncEngine(b.v, server);
    await a.v.write("공유.md", "노트북에서 시작", null);
    await sa.run();
    await sb.run();
    await b.v.write("공유.md", "폰에서 이어 씀", (await b.v.read("공유.md")).hash);
    await sb.run();
    await sa.run();
    expect(await content(a.v, "공유.md")).toBe("폰에서 이어 씀");
  });

  it("기기에서 새로 만든 첨부(붙여넣은 이미지)는 올린다", async () => {
    const server = new FakeServer();
    const { v } = await device();
    await v.putFile("노트/attachments/그림.png", new Uint8Array([5, 6]));
    await v.write("노트/글.md", "![[그림.png]]", null);
    const r = await new SyncEngine(v, server).run();
    expect(r.pushed.sort()).toEqual(["노트/attachments/그림.png", "노트/글.md"]);
    expect([...(server.files.get("노트/attachments/그림.png")!.content as Uint8Array)]).toEqual([5, 6]);
    const again = await new SyncEngine(v, server).run();
    expect([again.pushed, again.pulled, again.skipped].flat()).toEqual([]);
    await expect(v.putFile("노트/attachments/그림.png", new Uint8Array([1]))).rejects.toBeInstanceOf(ConflictError);
  });

  // 서버가 그대로면 기기에서 바꾼 첨부도 올린다(아래 「기기에서 바꾸거나 지운 첨부」).
  // 보내지 않는 것은 서버도 바뀐 때뿐이다
  it("기기와 서버가 둘 다 바꾼 첨부는 보내지 않고 알린다", async () => {
    const server = new FakeServer();
    await server.put("img.png", new Uint8Array([1]));
    const { v, store } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    store.files.set("img.png", { data: new Uint8Array([9]), mtime: Date.now() });
    await server.put("img.png", new Uint8Array([5]));
    const r = await sync.run();
    expect(r.skipped.map((s) => s.path)).toEqual(["img.png"]);
    expect([...(server.files.get("img.png")!.content as Uint8Array)]).toEqual([5]);
  });

  it("기기에서 첨부가 든 폴더를 옮기면 새 자리는 올리고 원래 자리는 서버에서도 지운다", async () => {
    const server = new FakeServer();
    await server.put("노트/글.md", "![[그림.png]] [링크](그림.png)");
    await server.put("노트/그림.png", new Uint8Array([7, 8]));
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    const r = await v.moveNode("노트", "보관/노트");
    expect(r.moved.map(([, t]) => t).sort()).toEqual(["보관/노트/그림.png", "보관/노트/글.md"]);
    // 한 기록(첨부는 기록에 남지 않는다)
    expect(v.entries().at(-1)!.message).toBe("Move: 노트 → 보관/노트");
    const s = await sync.run();
    expect(s.deletedRemote.sort()).toEqual(["노트/그림.png", "노트/글.md"]);
    expect([...server.files.keys()].sort()).toEqual(["보관/노트/그림.png", "보관/노트/글.md"]);
    expect(body(server.text("보관/노트/글.md"))).toBe("![[그림.png]] [링크](그림.png)");
    const again = await sync.run();
    expect([again.pushed, again.pulled, again.deletedLocal, again.deletedRemote, again.skipped].flat()).toEqual([]);
  });

  it("기기에서 지운 첨부라도 그 사이 서버에서 바뀌었으면 서버 것을 받는다", async () => {
    const server = new FakeServer();
    await server.put("img.png", new Uint8Array([1]));
    const { v, store } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await store.remove("img.png");
    await v.rescan();
    await server.put("img.png", new Uint8Array([2]));
    const r = await sync.run();
    expect(r.pulled).toEqual(["img.png"]);
    expect([...(await v.readBytes("img.png"))]).toEqual([2]);
  });

  it("공통 설정 파일은 충돌 사본 없이 키 단위로 합친다(양쪽이 다르게 바꾼 키는 서버 값, 기기 값은 알림)", async () => {
    const server = new FakeServer();
    const base = "---\nkeyring: settings\nvault:\n  language: ko\nui:\n  theme: light\n  editorSize: 16\n---\n# 설정\n";
    await server.put("keyring-settings.md", base);
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    // 기기: 테마·글꼴 크기, 서버: 테마·줄 번호
    const mine = await v.read("keyring-settings.md");
    await v.write("keyring-settings.md", mine.content.replace("theme: light", "theme: dark").replace("editorSize: 16", "editorSize: 18"), mine.hash);
    await server.put("keyring-settings.md", base.replace("theme: light", "theme: system").replace("editorSize: 16", "editorSize: 16\n  lineNumbers: true"));
    const r = await sync.run();
    expect(r.conflicts).toEqual([]);
    expect(r.merged).toEqual(["keyring-settings.md"]);
    expect(r.settingsConflicts).toEqual([{ key: ["ui", "theme"], local: "dark", server: "system" }]);
    const merged = server.text("keyring-settings.md")!;
    expect(merged).toContain("theme: system");
    expect(merged).toContain("editorSize: 18");
    expect(merged).toContain("lineNumbers: true");
    expect(merged).toContain("# 설정");
    expect(await content(v, "keyring-settings.md")).toBe(merged);
    expect([...server.files.keys()].filter((p) => p.includes("사본") || p.includes("copy"))).toEqual([]);
  });

  it("처음 연결해 기준점이 없어도 설정 파일은 키 단위로 합친다", async () => {
    const server = new FakeServer();
    await server.put("keyring-settings.md", "---\nkeyring: settings\nui:\n  theme: dark\n---\n");
    const { v } = await device();
    await v.write("keyring-settings.md", "---\nkeyring: settings\nui:\n  theme: light\n  live: false\n---\n", null);
    const r = await new SyncEngine(v, server).run();
    expect(r.conflicts).toEqual([]);
    expect(r.settingsConflicts).toEqual([{ key: ["ui", "theme"], local: "light", server: "dark" }]);
    expect(server.text("keyring-settings.md")).toBe("---\nkeyring: settings\nui:\n  theme: dark\n  live: false\n---\n");
  });
});

describe("동기화: 기기에서 옮기거나 이름을 바꾼 노트", () => {
  async function synced(notes: Record<string, string>) {
    const server = new FakeServer();
    for (const [p, text] of Object.entries(notes)) await server.put(p, text);
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    return { server, v, sync };
  }
  const settled = async (sync: SyncEngine) => {
    const r = await sync.run();
    expect([r.pulled, r.pushed, r.deletedLocal, r.deletedRemote, r.conflicts, r.skipped, r.errors].flat()).toEqual([]);
  };

  it("하위까지 한 번에 이동으로 보내고, 옮긴 뒤 고친 것과 다른 노트의 링크도 이어서 보낸다", async () => {
    const { server, v, sync } = await synced({ "W/모임.md": "글", "W/모임/준비물.md": "돗자리", "W/모임/표.png": "x", "W/목차.md": "[[모임]]" });
    await v.moveNode("W/모임", "W/봄 모임");
    await v.write("W/봄 모임.md", "고친 글", (await v.read("W/봄 모임.md")).hash);
    const r = await sync.run();
    expect(server.moved.sort()).toEqual([
      ["W/모임.md", "W/봄 모임.md"],
      ["W/모임/준비물.md", "W/봄 모임/준비물.md"],
    ]);
    expect(r.errors).toEqual([]);
    expect([...server.files.keys()].sort()).toEqual(["W/목차.md", "W/봄 모임.md", "W/봄 모임/준비물.md", "W/봄 모임/표.png"]);
    expect(body(server.text("W/봄 모임.md"))).toBe("고친 글");
    expect(body(server.text("W/목차.md"))).toBe("[[봄 모임]]");
    await settled(sync);
  });

  it("여러 번 옮긴 것은 마지막 자리로, 제자리로 돌아온 것은 보내지 않는다", async () => {
    const { server, v, sync } = await synced({ "a.md": "a", "b.md": "b" });
    await v.moveNode("a", "a2");
    await v.moveNode("a2", "폴더/a3");
    await v.moveNode("b", "b2");
    await v.moveNode("b2", "b");
    await sync.run();
    expect(server.moved).toEqual([["a.md", "폴더/a3.md"]]);
    await settled(sync);
  });

  it("옮긴 자리에 새로 만든 노트는 옮긴 노트와 섞이지 않는다", async () => {
    const { server, v, sync } = await synced({ "모임.md": "앞의 글" });
    await v.moveNode("모임", "지난 모임");
    await v.write("모임.md", "새 노트", null);
    const r = await sync.run();
    expect(server.moved).toEqual([["모임.md", "지난 모임.md"]]);
    expect(r.errors).toEqual([]);
    expect(body(server.text("지난 모임.md"))).toBe("앞의 글");
    expect(body(server.text("모임.md"))).toBe("새 노트");
    // 같은 자리에서 다시 옮겨도 앞의 이동으로 잘못 잇지 않는다
    await v.moveNode("모임", "이번 모임");
    await sync.run();
    expect(server.moved.at(-1)).toEqual(["모임.md", "이번 모임.md"]);
    await settled(sync);
  });

  it("지우고 같은 내용으로 새로 만든 것은 이동이 아니다", async () => {
    const { server, v, sync } = await synced({ "a.md": "같은 글" });
    const { hash, content } = await v.read("a.md");
    await v.write("b.md", content, null);
    await v.remove("a.md", hash);
    const r = await sync.run();
    expect(server.moved).toEqual([]);
    expect([r.pushed, r.deletedRemote]).toEqual([["b.md"], ["a.md"]]);
  });

  it("서버에서도 고쳤거나 옮길 자리가 찼으면 전처럼 어느 쪽도 잃지 않는다", async () => {
    const { server, v, sync } = await synced({ "a.md": "a", "b.md": "b", "c.md": "c" });
    await v.moveNode("a", "a2");
    await v.moveNode("b", "b2");
    await v.moveNode("c", "c2");
    await server.put("a.md", "서버가 고침");
    await server.put("b2.md", "서버의 b2");
    const r = await sync.run();
    expect(r.errors).toEqual([]);
    expect(server.moved).toEqual([["c.md", "c2.md"]]);
    const texts = [...server.files.values()].map((f) => body(f.content as string)).sort();
    expect(texts).toEqual(["a", "b", "c", "서버가 고침", "서버의 b2"].sort());
    await settled(sync);
  });

  it.each(["없음", "목록을 받은 뒤 바뀜"])("이동을 하지 못하면(%s) 지우기와 만들기로 보낸다", async (why) => {
    const { server, v, sync } = await synced({ "a.md": "a", "b.md": "b" });
    await v.moveNode("a", "a2");
    await v.moveNode("b", "b2");
    if (why === "없음") (server as { move?: unknown }).move = undefined;
    else {
      const { move } = server;
      let first = true;
      server.move = async (m) => {
        if (first) await server.put("a.md", "그 사이 고침");
        first = false;
        return move.call(server, m);
      };
    }
    const r = await sync.run();
    expect(r.errors).toEqual([]);
    expect(server.moved).toEqual(why === "없음" ? [] : [["b.md", "b2.md"]]);
    const all = [...server.files].map(([p, f]) => `${p}: ${body(f.content as string)}`).sort();
    expect(all).toEqual(why === "없음" ? ["a2.md: a", "b2.md: b"] : ["a.md: 그 사이 고침", "a2.md: a", "b2.md: b"]);
    await settled(sync);
  });

  it("옮긴 뒤 연결이 끊겨도 다음에 이어진다", async () => {
    const { server, v, sync } = await synced({ "a.md": "a", "b.md": "[[a]]" });
    await v.moveNode("a", "a2");
    const { write } = server;
    server.write = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(sync.run()).rejects.toThrow();
    server.write = write;
    const r = await sync.run();
    expect([r.errors, r.conflicts, r.deletedRemote, r.pulled].flat()).toEqual([]);
    expect(server.moved).toEqual([["a.md", "a2.md"]]);
    expect(body(server.text("b.md"))).toBe("[[a2]]");
    await settled(sync);
  });
});

describe("동기화와 마켓 잠금", () => {
  it("두 기기가 같은 패키지를 동시에 다른 판으로 올려도 세 곳의 항목이 같고 한쪽 항목 통째다", async () => {
    const H = (c: string) => c.repeat(64);
    const server = new FakeServer();
    const pkg = (version: string, sha: string) =>
      `    "@a/b": { version: ${version}, repo: https://a/, sha256: { keyring-package.json: ${H(sha)}, frame.js: ${H(sha)} } }`;
    const file = (line: string) => `---\nkeyring: settings\nmarketplace:\n  packages:\n${line}\n---\n`;
    await server.put("keyring-settings.md", file(pkg("1.2.0", "a")));
    const one = await device("폰");
    const two = await device("노트북");
    const s1 = new SyncEngine(one.v, server);
    const s2 = new SyncEngine(two.v, server);
    await s1.run();
    await s2.run();
    // 폰은 1.3.0(sha c), 노트북은 1.2.1(sha b) 로 동시에 올린다
    const m1 = await one.v.read("keyring-settings.md");
    await one.v.write("keyring-settings.md", file(pkg("1.3.0", "c")), m1.hash);
    const m2 = await two.v.read("keyring-settings.md");
    await two.v.write("keyring-settings.md", file(pkg("1.2.1", "b")), m2.hash);
    const r2 = await s2.run();
    const r1 = await s1.run();
    await s2.run();
    expect(r1.settingsConflicts ?? []).toEqual([]);
    expect(r2.settingsConflicts ?? []).toEqual([]);
    const lock = (text: string) => parseVaultSettings(text).marketplace.packages["@a/b"];
    const onServer = lock(server.text("keyring-settings.md")!);
    expect(onServer).toEqual({ version: "1.3.0", repo: "https://a/", sha256: { "keyring-package.json": H("c"), "frame.js": H("c") } });
    expect(lock((await one.v.read("keyring-settings.md")).content)).toEqual(onServer);
    expect(lock((await two.v.read("keyring-settings.md")).content)).toEqual(onServer);
  });
});

describe("동기화와 수정 시각(edited)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = (iso: string) => vi.setSystemTime(new Date(iso));
  const doc = (first: string, second: string) => `# 메모\n\n${first}\n\n가운데 문단\n\n${second}\n`;

  it("두 기기가 같은 노트의 다른 문단을 각자 다른 시각에 고쳐도 충돌 사본 없이 합치고, 더 늦은 시각이 남는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-10-30T09:00:00Z");
    const server = new FakeServer();
    await server.put("메모.md", doc("첫 문단", "둘째 문단"));
    const a = await device("노트북");
    const b = await device("폰");
    const syncA = new SyncEngine(a.v, server);
    const syncB = new SyncEngine(b.v, server);
    await syncA.run();
    await syncB.run();

    at("2026-10-30T09:20:00Z");
    await b.v.write("메모.md", doc("첫 문단", "둘째 문단 폰에서"), (await b.v.read("메모.md")).hash);
    at("2026-10-30T09:10:00Z");
    await a.v.write("메모.md", doc("첫 문단 노트북에서", "둘째 문단"), (await a.v.read("메모.md")).hash);
    at("2026-10-30T09:30:00Z");
    expect((await syncA.run()).pushed).toEqual(["메모.md"]);
    const r = await syncB.run();
    expect(r.conflicts).toEqual([]);
    expect(r.merged).toEqual(["메모.md"]);
    const merged = server.text("메모.md")!;
    expect(withoutEdited(merged)).toBe(doc("첫 문단 노트북에서", "둘째 문단 폰에서"));
    expect(parseFrontmatter(merged).data).toEqual({ edited: "2026-10-30T09:20:00Z" });
    expect(await b.v.read("메모.md").then((d) => d.content)).toBe(merged);
    // 노트북이 받아 오면 세 쪽이 같다
    await syncA.run();
    expect((await a.v.read("메모.md")).content).toBe(merged);
  });

  it("서버 쪽 시각이 더 늦어도 그 시각이 남는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    at("2026-10-30T09:00:00Z");
    const server = new FakeServer();
    await server.put("메모.md", doc("첫 문단", "둘째 문단"));
    const a = await device("노트북");
    const b = await device("폰");
    const syncA = new SyncEngine(a.v, server);
    const syncB = new SyncEngine(b.v, server);
    await syncA.run();
    await syncB.run();
    at("2026-10-30T09:10:00Z");
    await b.v.write("메모.md", doc("첫 문단", "둘째 문단 폰에서"), (await b.v.read("메모.md")).hash);
    at("2026-10-30T09:40:00Z");
    await a.v.write("메모.md", doc("첫 문단 노트북에서", "둘째 문단"), (await a.v.read("메모.md")).hash);
    await syncA.run();
    const r = await syncB.run();
    expect(r.conflicts).toEqual([]);
    expect(parseFrontmatter(server.text("메모.md")!).data).toEqual({ edited: "2026-10-30T09:40:00Z" });
  });

  it("고친 노트를 올린 뒤 다시 동기화하면 아무것도 다시 올리지 않는다", async () => {
    const server = new FakeServer();
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await v.write("a.md", "글", null);
    expect((await sync.run()).pushed).toEqual(["a.md"]);
    await v.write("a.md", "고친 글", (await v.read("a.md")).hash);
    expect((await sync.run()).pushed).toEqual(["a.md"]);
    // 서버는 기기의 쓰기에 시각을 다시 적지 않으므로 서버 내용 = 기기 내용
    expect(server.text("a.md")).toBe((await v.read("a.md")).content);
    const again = await sync.run();
    expect([again.pushed, again.pulled, again.merged, again.conflicts].flat()).toEqual([]);
  });
});

describe("동기화: 기기에서 바꾸거나 지운 첨부", () => {
  const b = (...x: number[]) => new Uint8Array(x);

  it("서버가 기준점 그대로(S===B)면 기기에서 교체한 첨부를 같은 경로에 교체해 올린다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1, 2));
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.replaceFile("W/그림.png", b(3), await sha256Hex(b(1, 2)));
    const r = await sync.run();
    expect(r.pushed).toEqual(["W/그림.png"]);
    expect(r.skipped).toEqual([]);
    expect([...(server.files.get("W/그림.png")!.content as Uint8Array)]).toEqual([3]);
    const again = await sync.run();
    expect([again.pushed, again.pulled, again.skipped]).toEqual([[], [], []]);
  });

  it("앱 밖에서 고친 첨부도 같은 규칙으로 올린다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1));
    const { v, store } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await store.write("W/그림.png", b(9, 9));
    await v.rescan();
    expect((await sync.run()).pushed).toEqual(["W/그림.png"]);
    expect([...(server.files.get("W/그림.png")!.content as Uint8Array)]).toEqual([9, 9]);
  });

  it("서버도 바뀌었으면(S!==B) 보내지도 받지도 않고 attachment-local 로 알린다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1));
    const { v, store } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.replaceFile("W/그림.png", b(2), await sha256Hex(b(1)));
    await server.put("W/그림.png", b(3));
    const r = await sync.run();
    expect(r.pushed).toEqual([]);
    expect(r.skipped).toEqual([{ path: "W/그림.png", reason: "attachment-local" }]);
    expect([...(server.files.get("W/그림.png")!.content as Uint8Array)]).toEqual([3]);
    expect([...(await store.read("W/그림.png"))!]).toEqual([2]);
  });

  it("목록을 받은 뒤 교체 직전에 서버가 바뀌면(409) attachment-changed 로 건너뛴다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1));
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.replaceFile("W/그림.png", b(2), await sha256Hex(b(1)));
    const real = server.replaceRaw.bind(server);
    server.replaceRaw = async (p, d, base) => {
      await server.put(p, b(7));
      return real(p, d, base);
    };
    const r = await sync.run();
    expect(r.skipped).toEqual([{ path: "W/그림.png", reason: "attachment-changed" }]);
    expect([...(server.files.get("W/그림.png")!.content as Uint8Array)]).toEqual([7]);
  });

  it("교체를 못 하는 상대(replaceRaw 없음)에는 예전처럼 보내지 않는다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1));
    const { v } = await device();
    const remote = Object.assign(Object.create(FakeServer.prototype) as FakeServer, server, { replaceRaw: undefined });
    const sync = new SyncEngine(v, remote);
    await sync.run();
    await v.replaceFile("W/그림.png", b(2), await sha256Hex(b(1)));
    expect((await sync.run()).skipped).toEqual([{ path: "W/그림.png", reason: "attachment-local" }]);
  });

  it("기기에서 지운 첨부는 서버가 그대로일 때 서버에서도 지운다", async () => {
    const server = new FakeServer();
    await server.put("W/그림.png", b(1));
    const { v } = await device();
    const sync = new SyncEngine(v, server);
    await sync.run();
    await v.remove("W/그림.png", await sha256Hex(b(1)));
    expect((await sync.run()).deletedRemote).toEqual(["W/그림.png"]);
    expect(server.files.has("W/그림.png")).toBe(false);
  });
});

describe("conflictCopyPath 확장자", () => {
  const at = new Date(2026, 10, 9, 9, 5);
  it("이름의 시각은 사람이 있는 시간대다", () => {
    try {
      vi.stubEnv("TZ", "Asia/Seoul");
      expect(conflictCopyPath("a/n.md", "c", () => false, new Date("2026-12-25T15:59:00Z"))).toBe("a/n (c 20261226-0059).md");
      vi.stubEnv("TZ", "America/New_York");
      expect(conflictCopyPath("a/n.md", "c", () => false, new Date("2026-12-25T01:02:00Z"))).toBe("a/n (c 20261224-2002).md");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("ext 를 주면 그 앞에 넣는다", () => {
    expect(conflictCopyPath("a/스케치-3f9a.excalidraw.json", "충돌 사본", () => false, at, ".excalidraw.json")).toBe(
      "a/스케치-3f9a (충돌 사본 20261109-0905).excalidraw.json",
    );
  });
  it("ext 는 대소문자를 가리지 않고 원래 글자를 지킨다", () => {
    expect(conflictCopyPath("a/X.EXCALIDRAW.JSON", "c", () => false, at, ".excalidraw.json")).toBe("a/X (c 20261109-0905).EXCALIDRAW.JSON");
  });
  it("첫 후보가 있으면 번호", () => {
    const first = "a/스케치-3f9a (충돌 사본 20261109-0905).excalidraw.json";
    expect(conflictCopyPath("a/스케치-3f9a.excalidraw.json", "충돌 사본", (p) => p === first, at, ".excalidraw.json")).toBe(
      "a/스케치-3f9a (충돌 사본 20261109-0905 2).excalidraw.json",
    );
  });
  it("ext 없으면 .md", () => {
    expect(conflictCopyPath("a/n.md", "c", () => false, at)).toBe("a/n (c 20261109-0905).md");
  });
});

describe("HttpRemote 요청 시간 제한", () => {
  afterEach(() => vi.useRealTimers());

  /** 새 주소가 있는지 묻는 첫 요청에는 바로 답한다. 시간은 그 뒤의 요청으로 잰다 */
  const current = (fetchFn: unknown) =>
    (async (url: string, init?: RequestInit) =>
      url.endsWith("/principals/current") ? Response.json({}) : (fetchFn as typeof fetch)(url, init)) as unknown as typeof fetch;

  /** 끝나지 않는 요청. signal 로 끊으면 tauri-plugin-http 처럼 글자로 거절한다(follow=false 면 signal 도 무시) */
  function hanging(follow = true) {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          if (follow) init?.signal?.addEventListener("abort", () => reject("Request cancelled"));
        }),
    );
  }

  it("응답이 없으면 60초 뒤 끊고 RequestTimeoutError 로 끝난다", async () => {
    vi.useFakeTimers();
    const fetchFn = hanging();
    const remote = new HttpRemote("https://notes.example", "t", current(fetchFn));
    const p = remote.manifest();
    const done = vi.fn();
    p.then(done, done);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
    expect(fetchFn.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("signal 을 따르지 않는 fetch 도 시간이 되면 끝난다", async () => {
    vi.useFakeTimers();
    const remote = new HttpRemote("https://notes.example", "t", current(hanging(false)));
    const p = remote.read("a.md");
    p.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("본문 읽기가 끝나지 않아도 시간이 되면 끝난다", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn(async () => new Response(new ReadableStream({ start: () => undefined }), { status: 200 }));
    const remote = new HttpRemote("https://notes.example", "t", current(fetchFn));
    const p = remote.readRaw("a.png");
    p.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  /** 머리(content-length) 없이 1초마다 chunk 바이트씩 count 번 오는 본문. stallAt 번째 앞에서 stallMs 동안 멈춘다 */
  function trickle(chunk: number, count: number, stall?: { at: number; ms: number }) {
    let sent = 0;
    return new ReadableStream<Uint8Array>({
      pull: async (c) => {
        if (sent === count) return c.close();
        await new Promise((r) => setTimeout(r, stall && sent === stall.at ? stall.ms : 1_000));
        sent++;
        c.enqueue(new Uint8Array(chunk).fill(sent % 256));
      },
    });
  }

  it("받는 본문은 총 시간이 아니라 진행 없음으로 끊는다 — 머리 없이 32KiB/s 로 오는 4MiB 를 끝까지 받는다", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn(async () => new Response(trickle(32 * 1024, 128), { status: 200 }));
    const remote = new HttpRemote("https://notes.example", "t", current(fetchFn));
    const p = remote.readRaw("big.png");
    p.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(130_000);
    const data = await p;
    expect(data.byteLength).toBe(4 * 1024 * 1024);
    expect(data[0]).toBe(1);
    expect(data[data.byteLength - 1]).toBe(128);
  });

  it("받는 도중 60초 넘게 바이트가 오지 않으면 끊고, 60초 안에 다시 오면 이어 받는다", async () => {
    vi.useFakeTimers();
    const slow = new HttpRemote(
      "https://notes.example",
      "t",
      current(async () => new Response(trickle(1024, 4, { at: 2, ms: RESPONSE_IDLE_TIMEOUT_MS - 1_000 }), { status: 200 })),
    );
    const ok = slow.readRaw("a.png");
    ok.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(RESPONSE_IDLE_TIMEOUT_MS + 5_000);
    expect((await ok).byteLength).toBe(4 * 1024);

    const stalled = new HttpRemote(
      "https://notes.example",
      "t",
      current(async () => new Response(trickle(1024, 4, { at: 2, ms: 10 * 60_000 }), { status: 200 })),
    );
    const p = stalled.readRaw("b.png");
    const done = vi.fn();
    p.then(done, done);
    await vi.advanceTimersByTimeAsync(2_000 + RESPONSE_IDLE_TIMEOUT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("본문을 스트림으로 읽지 못하면 첨부 최대 크기를 받을 만큼 총 시간으로 기다린다", async () => {
    vi.useFakeTimers();
    const res = { ok: true, status: 200, headers: new Headers(), body: null, arrayBuffer: () => new Promise<ArrayBuffer>(() => undefined) };
    const remote = new HttpRemote(
      "https://notes.example",
      "t",
      current(async () => res),
    );
    const p = remote.readRaw("big.png");
    const done = vi.fn();
    p.then(done, done);
    await vi.advanceTimersByTimeAsync(RESPONSE_IDLE_TIMEOUT_MS * 2);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(requestTimeout(50 * 1024 * 1024));
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("끝난 요청은 타이머를 남기지 않는다", async () => {
    vi.useFakeTimers();
    const remote = new HttpRemote("https://notes.example", "t", (async () => Response.json({ data: [] })) as unknown as typeof fetch);
    expect(await remote.manifest()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("큰 첨부를 올릴 때는 크기만큼 더 기다린다 — 60초에 끊지 않는다", async () => {
    vi.useFakeTimers();
    const data = new Uint8Array(8 * 1024 * 1024);
    const remote = new HttpRemote("https://notes.example", "t", current(hanging()));
    const p = remote.putRaw("big.bin", data);
    const done = vi.fn();
    p.then(done, done);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(requestTimeout(data.byteLength) - REQUEST_TIMEOUT_MS);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });

  it("시간 초과는 네트워크 실패로 보고 동기화 전체를 멈춘다 — 남은 파일마다 다시 기다리지 않는다", async () => {
    const { v } = await device();
    await v.write("a.md", "A", null);
    await v.write("b.md", "B", null);
    vi.useFakeTimers();
    const wait = hanging();
    const fetchFn = vi.fn((url: string, init?: RequestInit) =>
      url.endsWith("/sync-manifests/current") ? Promise.resolve(Response.json({ data: [] })) : wait(url, init),
    );
    const p = new SyncEngine(v, new HttpRemote("https://notes.example", "t", current(fetchFn))).run();
    const done = vi.fn();
    p.then(done, done);
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 3);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await expect(p).rejects.toBeInstanceOf(RequestTimeoutError);
  });
});

describe("서버의 버전이 다를 때", () => {
  /** 서버의 API 를 흉내 낸다. 0.15.1 까지는 새 주소가 없어 본문이 JSON 이 아닌 404 를 준다 */
  async function http(old: boolean) {
    const server = new FakeServer();
    const state = { old, asked: [] as string[] };
    const files = async () => (await server.manifest()).map((f) => ({ ...f }));
    const fetchFn = async (url: string, init: RequestInit = {}) => {
      const { pathname, searchParams } = new URL(url);
      const method = init.method ?? "GET";
      state.asked.push(`${method} ${pathname}`);
      const fresh = pathname.startsWith("/api/v1/orgs/default/");
      if (fresh === state.old) return new Response("404 Not Found", { status: 404 });
      const route = pathname.replace(fresh ? "/api/v1/orgs/default/" : "/api/", "");
      const names = fresh
        ? { manifest: "sync-manifests/current", file: "files/content", raw: "files/raw", attachment: "attachments" }
        : { manifest: "sync/manifest", file: "file", raw: "raw", attachment: "attachment" };
      const path = searchParams.get("path") ?? "";
      const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
      try {
        if (route === "principals/current") return Response.json({});
        if (route === names.manifest) return Response.json(fresh ? { data: await files(), nextCursor: null } : { files: await files() });
        if (route === names.raw) return new Response((await server.readRaw(path)) as Uint8Array<ArrayBuffer>);
        if (route === names.attachment)
          return Response.json(
            await (method === "POST"
              ? server.putRaw(path, init.body as Uint8Array)
              : server.replaceRaw!(path, init.body as Uint8Array, searchParams.get("baseHash")!)),
          );
        if (route === (fresh ? "files/batch" : "batch")) {
          expect(body.updateLinks).toBe(false);
          await server.move(body.operations);
          return Response.json({});
        }
        if (method === "GET") return Response.json(await server.read(path));
        if (method === "PUT") return Response.json(await server.write(body.path, body.content, body.baseHash));
        await server.remove(body.path, body.baseHash);
        return Response.json({});
      } catch (e) {
        if (e instanceof ConflictError)
          return Response.json(
            fresh
              ? { status: 409, code: "conflict", reason: e.code, currentHash: e.currentHash }
              : { error: "conflict", code: e.code, currentHash: e.currentHash },
            { status: 409 },
          );
        if (e instanceof NotFoundError)
          return Response.json(
            fresh ? { status: 404, code: "not_found", reason: e.code, params: {} } : { error: "not_found", code: e.code, params: {}, message: "없다" },
            { status: 404 },
          );
        throw e;
      }
    };
    return { server, state, remote: new HttpRemote("https://notes.example/", "t", fetchFn as unknown as typeof fetch) };
  }

  it.each([true, false])("옛 서버인가 %s: 받고, 보내고, 지우고, 양쪽이 바꾼 것은 충돌로 남긴다", async (old) => {
    const { server, state, remote } = await http(old);
    await server.put("서버.md", "1");
    await server.put("그림.png", new Uint8Array([1, 2, 3]));
    await server.put("지울 것.md", "x");
    const { v, store } = await device();
    await v.write("기기.md", "기기", null);
    const sync = new SyncEngine(v, remote);
    expect((await sync.run()).errors).toEqual([]);
    expect([...(await store.read("그림.png"))!]).toEqual([1, 2, 3]);
    expect(body(server.text("기기.md"))).toBe("기기");
    const gone = await v.read("지울 것.md");
    await v.remove("지울 것.md", gone.hash);
    await server.put("서버.md", "서버가 고침");
    const mine = await v.read("서버.md");
    await v.write("서버.md", "기기가 고침", mine.hash);
    const r = await sync.run();
    expect(r.deletedRemote).toEqual(["지울 것.md"]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.errors).toEqual([]);
    await v.moveNode("기기", "옮긴 기기");
    const { asked } = state;
    state.asked = [];
    expect((await sync.run()).errors).toEqual([]);
    expect(server.moved).toEqual([["기기.md", "옮긴 기기.md"]]);
    state.asked = asked;
    const wrong = state.asked.filter((a) => a.includes("/api/v1/") === old);
    // 옛 서버에는 동기화마다 한 번만 새 주소를 물어본다
    expect(wrong).toEqual(old ? Array(2).fill("GET /api/v1/orgs/default/sync-manifests/current") : []);
    expect(remote.id).toBe("https://notes.example");
  });

  it("서버를 올리거나 내린 뒤에도 전체를 다시 받지 않고 이어진다", async () => {
    const { server, state, remote } = await http(true);
    await server.put("a.md", "1");
    const { v } = await device();
    const sync = new SyncEngine(v, remote);
    await sync.run();
    for (const old of [false, true]) {
      state.old = old;
      const again = await sync.run();
      expect([again.pulled, again.pushed, again.conflicts, again.errors].flat()).toEqual([]);
    }
  });

  it("동기화 도중 서버가 옛 버전으로 바뀌어도 「파일 없음」 으로 읽지 않는다", async () => {
    const { server, state, remote } = await http(false);
    await server.put("a.md", "1");
    await remote.manifest();
    state.old = true;
    await expect(remote.read("a.md")).rejects.not.toBeInstanceOf(NotFoundError);
    await expect(remote.read("a.md")).rejects.toThrow();
  });
});
