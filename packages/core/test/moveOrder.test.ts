import { describe, expect, it } from "vitest";
import { LocalVault, MemoryStore, SyncEngine, withoutEdited } from "../src/index.js";
import { FakeServer } from "./fakeServer.js";
import { FoldingStore } from "./foldingStore.js";

const DISKS = { "가리는 디스크": MemoryStore, "가리지 않는 디스크": FoldingStore };
const bytes = (s: string) => new TextEncoder().encode(s);
const onDisk = (s: MemoryStore) => Object.fromEntries([...s.files].map(([p, f]) => [p, withoutEdited(new TextDecoder().decode(f.data)).trim()]).sort());

async function open(store: MemoryStore) {
  const v = new LocalVault(store, { author: "맥" });
  await v.open();
  return v;
}
/** 쓰기와 지우기를 차례로 적는다. dieAt 번째에서 꺼진다 */
function watch(store: MemoryStore, dieAt = Infinity) {
  const log: string[] = [];
  let n = 0;
  const wrap =
    <A extends unknown[], R>(name: string, f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      if (n++ >= dieAt) throw new Error("앱이 꺼졌다");
      log.push(`${name} ${String(a[0])}`);
      return f(...a);
    };
  store.write = wrap("쓰기", store.write.bind(store));
  store.remove = wrap("지우기", store.remove.bind(store));
  store.appendMeta = wrap("기록", store.appendMeta.bind(store));
  return log;
}
/** 폴더째 옮길 것: 노트 셋과 첨부 하나, 밖에서 가리키는 노트 하나 */
async function node(store: MemoryStore) {
  const v = await open(store);
  await v.write("W/모임.md", "모임 글", null);
  await v.write("W/모임/준비물.md", "돗자리", null);
  await v.write("W/모임/일정.md", "토요일", null);
  await v.putFile("W/모임/표.png", bytes("그림"));
  await v.write("W/목차.md", "[[모임]]", null);
  return v;
}

describe.each(Object.entries(DISKS))("옮기기: %s", (_, Disk) => {
  it("모두 쓰고 기록한 뒤에 지운다", async () => {
    const store = new Disk();
    const v = await node(store);
    const log = watch(store);
    await v.moveNode("W/모임", "W/봄 모임");
    const at = (what: string) => log.flatMap((l, i) => (l.startsWith(what) ? [i] : []));
    expect(at("지우기")).toHaveLength(4);
    expect(Math.min(...at("지우기"))).toBeGreaterThan(Math.max(...at("쓰기"), ...at("기록")));
    expect(onDisk(store)).toEqual({
      "W/목차.md": "[[봄 모임]]",
      "W/봄 모임.md": "모임 글",
      "W/봄 모임/일정.md": "토요일",
      "W/봄 모임/준비물.md": "돗자리",
      "W/봄 모임/표.png": "그림",
    });
  });

  it("어디에서 꺼져도 글과 첨부가 옛 자리나 새 자리에 남는다", async () => {
    for (let dieAt = 0; dieAt < 12; dieAt++) {
      const store = new Disk();
      const v = await node(store);
      const { files, meta } = store;
      watch(store, dieAt);
      await v.moveNode("W/모임", "W/봄 모임").catch(() => undefined);
      const again = new Disk();
      for (const [p, f] of files) again.files.set(p, f);
      for (const [p, t] of meta) again.meta.set(p, t);
      await (await open(again)).snapshot();
      const texts = Object.values(onDisk(again));
      for (const text of ["모임 글", "돗자리", "토요일", "그림"]) expect(texts, `${dieAt} 번째`).toContain(text);
    }
  });

  it("쓰다가 실패하면(디스크가 참) 아무것도 옮기지 않은 것으로 되돌린다", async () => {
    for (const bad of ["W/봄 모임/표.png", "W/봄 모임/준비물.md", "W/목차.md", "journal.jsonl"]) {
      const store = new Disk();
      const v = await node(store);
      const before = onDisk(store);
      const [write, append] = [store.write.bind(store), store.appendMeta.bind(store)];
      const full = async (p: string) => {
        if (p === bad) throw new Error("디스크가 찼다");
      };
      store.write = async (p, d) => (await full(p), write(p, d));
      store.appendMeta = async (p, t) => (await full(p), append(p, t));
      let once = false;
      const real = store.write;
      // 되돌릴 때 옛 글을 다시 쓰는 것은 된다(지운 만큼 자리가 났다)
      store.write = async (p, d) => (once && p === bad ? write(p, d) : ((once ||= p === bad), real(p, d)));
      await expect(v.moveNode("W/모임", "W/봄 모임"), bad).rejects.toThrow("디스크가 찼다");
      expect(onDisk(store), bad).toEqual(before);
      Object.assign(store, { write, appendMeta: append });
      expect([...(await v.snapshot()).keys()].sort(), bad).toEqual(Object.keys(before).sort());
      await v.moveNode("W/모임", "W/봄 모임");
      expect(Object.keys(onDisk(store)), bad).toContain("W/봄 모임/표.png");
    }
  });
});

describe("디스크에서 같은 파일이 되는 이름", () => {
  const pairs = [
    ["a.md", "A.md"],
    ["a.png", "A.png"],
    ["가.md", "가.md".normalize("NFD")],
    ["folder/a.md", "Folder/a.md"],
  ] as const;

  it.each(pairs)("가리지 않는 디스크에서 %s → %s 는 옮기지 않고, 글이 그대로 있다", async (from, to) => {
    const store = new FoldingStore();
    const v = await open(store);
    if (from.endsWith(".md")) await v.write(from, "글", null);
    else await v.putFile(from, bytes("글"));
    const { hash } = (await v.snapshot()).get(from)!;
    await expect(v.move(from, to, hash)).rejects.toMatchObject({ code: "file_exists" });
    expect(onDisk(store)).toEqual({ [from]: "글" });
    expect([...(await v.snapshot()).keys()]).toEqual([from]);
  });

  it.each(pairs)("가리는 디스크에서는 %s → %s 로 옮긴다", async (from, to) => {
    const store = new MemoryStore();
    const v = await open(store);
    if (from.endsWith(".md")) await v.write(from, "글", null);
    else await v.putFile(from, bytes("글"));
    await v.move(from, to, (await v.snapshot()).get(from)!.hash);
    expect(onDisk(store)).toEqual({ [to]: "글" });
  });

  it.each([
    ["x.md", "y.md", "폴더/A.md", "폴더/a.md"],
    ["x.png", "y.png", "폴더/A.png", "폴더/a.png"],
  ])("한 번에 옮긴 %s 와 %s 가 같은 파일이 되면 둘 다 제자리에 둔다", async (x, y, a, b) => {
    for (const Disk of Object.values(DISKS)) {
      const store = new Disk();
      const v = await open(store);
      for (const [p, text] of [
        [x, "하나"],
        [y, "둘"],
      ] as const)
        await (p.endsWith(".md") ? v.write(p, text, null) : v.putFile(p, bytes(text)));
      const move = v.moveFiles(
        [
          [x, a],
          [y, b],
        ],
        "옮김",
      );
      if (Disk === MemoryStore) {
        await move;
        expect(onDisk(store)).toEqual({ [a]: "하나", [b]: "둘" });
      } else {
        await expect(move).rejects.toMatchObject({ code: "file_exists" });
        expect(onDisk(store)).toEqual({ [x]: "하나", [y]: "둘" });
        expect([...(await v.snapshot()).keys()].sort()).toEqual([x, y]);
      }
    }
  });

  it.each([".md", ".png"])("서버에 대소문자만 다른 두 %s 가 있으면 하나만 받고, 다른 하나를 서버에서 지우거나 덮지 않는다", async (ext) => {
    const server = new FakeServer();
    await server.put(`A${ext}`, "하나");
    await server.put(`a${ext}`, "둘");
    const store = new FoldingStore();
    const sync = new SyncEngine(await open(store), server);
    for (let i = 0; i < 3; i++) await sync.run();
    expect([server.text(`A${ext}`), server.text(`a${ext}`)]).toEqual(["하나", "둘"]);
    expect(Object.values(onDisk(store))).toEqual(["하나"]);
  });

  it.each([
    ["A.md", "a.md"],
    ["a.md", "A.md"],
    ["a.png", "A.png"],
  ])("서버에서 %s 를 %s 로 바꾸면 한 번에 따라 바뀌고, 받은 것을 지우지 않는다", async (from, to) => {
    const server = new FakeServer();
    await server.put(from, "글");
    const store = new FoldingStore();
    const v = await open(store);
    const sync = new SyncEngine(v, server);
    await sync.run();
    server.files.set(to, server.files.get(from)!);
    server.files.delete(from);
    const r = await sync.run();
    expect([r.pulled, r.deletedLocal, r.skipped]).toEqual([[to], [from], []]);
    expect(onDisk(store)).toEqual({ [to]: "글" });
    const again = await sync.run();
    expect([again.pushed, again.pulled, again.deletedRemote, [...server.files.keys()]]).toEqual([[], [], [], [to]]);
  });
});

/** 진짜 폴더처럼 파일이 든 폴더의 이름으로 쓰거나 파일의 아래에 쓰지 못한다. 비게 된 폴더는 없어진다 */
class DirStore extends MemoryStore {
  override write = async (p: string, d: Uint8Array) => {
    if ([...this.files.keys()].some((k) => k.startsWith(`${p}/`) || p.startsWith(`${k}/`))) throw new Error("폴더와 겹친다");
    return super.write(p, d);
  };
}

describe("파일과 폴더의 이름이 겹칠 때", () => {
  it.each([
    ["W/자료/하나", "W/자료"],
    ["W/자료", "W/자료/하나"],
  ])("%s 를 %s 로 옮기지 못하고, 첨부는 그대로 있다", async (from, to) => {
    const store = new DirStore();
    const v = await open(store);
    const { hash } = await v.putFile(from, bytes("그림"));
    await expect(v.move(from, to, hash)).rejects.toThrow("폴더와 겹친다");
    expect(onDisk(store)).toEqual({ [from]: "그림" });
    expect([...(await v.snapshot()).keys()]).toEqual([from]);
  });

  it.each([
    ["W/자료/하나", "W/자료"],
    ["W/자료", "W/자료/하나"],
  ])("서버에서 %s 를 %s 로 옮긴 것은 받는다", async (from, to) => {
    const server = new FakeServer();
    await server.put(from, bytes("그림"));
    const store = new DirStore();
    const sync = new SyncEngine(await open(store), server);
    await sync.run();
    server.files.set(to, server.files.get(from)!);
    server.files.delete(from);
    const r = await sync.run();
    expect([r.pulled, r.deletedLocal, r.skipped, r.errors]).toEqual([[to], [from], [], []]);
    expect(onDisk(store)).toEqual({ [to]: "그림" });
  });
});

it("옛 자리를 지우지 못하면 알리고, 새 자리의 것은 그대로 둔다", async () => {
  const store = new MemoryStore();
  const v = await node(store);
  const remove = store.remove.bind(store);
  store.remove = async (p) => {
    if (p === "W/모임/일정.md") throw new Error("지울 수 없다");
    return remove(p);
  };
  await expect(v.moveNode("W/모임", "W/봄 모임")).rejects.toThrow("지울 수 없다");
  store.remove = remove;
  const expected = ["W/목차.md", "W/모임/일정.md", "W/봄 모임.md", "W/봄 모임/일정.md", "W/봄 모임/준비물.md", "W/봄 모임/표.png"];
  expect(Object.keys(onDisk(store)).sort()).toEqual(expected.sort());
  expect([...(await v.snapshot()).keys()].sort()).toEqual(expected);
});
