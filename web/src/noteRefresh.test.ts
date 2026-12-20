import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "./api";
import { NoteRefresh, type RefreshDeps } from "./noteRefresh";
import { isDirty, patchDoc, renameDoc, setConflict, syncDoc, upsertDoc, type DocStore } from "./openDocs";

const h = (s: string) => `h:${s}`;

/** 서버의 노트(경로 → 내용)와 화면 하나 */
function world(files: Record<string, string>) {
  const server = new Map(Object.entries(files));
  const moves = new Map<string, string>();
  const w = {
    server,
    moves,
    docs: {} as DocStore,
    tabs: [] as string[],
    busy: new Set<string>(),
    renaming: new Set<string>(),
    queued: [] as string[],
    /** 읽는 사이에 일어날 일 */
    during: null as null | (() => void),
    fail: 0,
    states: vi.fn(),
    read: vi.fn(),
    type: (path: string, draft: string) => void (w.docs = patchDoc(w.docs, path, (d) => ({ ...d, draft }))),
    saved: (path: string, content: string) => {
      server.set(path, content);
      w.docs = patchDoc(w.docs, path, (d) => ({ ...d, saved: content, hash: h(content) }));
    },
    draft: (path: string) => w.docs[path]?.doc.draft,
    refresh: null as unknown as NoteRefresh,
  };
  for (const [path, content] of server) w.docs = upsertDoc(w.docs, { path, saved: content, draft: content, hash: h(content), generated: false });
  const deps: RefreshDeps = {
    docs: () => w.docs,
    open: () => [...Object.keys(w.docs), ...w.tabs],
    busy: (p) => w.busy.has(p),
    renaming: (p) => w.renaming.has(p),
    queued: async () => w.queued,
    states: async (paths) => {
      w.states(paths);
      if (w.fail-- > 0) throw new Error("연결 없음");
      return paths.map((path) => ({ path, hash: server.has(path) ? h(server.get(path)!) : null, ...(moves.has(path) ? { movedTo: moves.get(path)! } : {}) }));
    },
    read: async (path): Promise<Doc> => {
      w.read(path);
      const content = server.get(path)!;
      await Promise.resolve();
      w.during?.();
      return { path, content, hash: h(content) };
    },
    apply: (path, d) => void (w.docs = syncDoc(w.docs, path, { saved: d.content, hash: d.hash })),
    alive: (path) => void (w.docs = setConflict(w.docs, path, null)),
    gone: (path) => void (w.docs = setConflict(w.docs, path, { currentHash: null })),
    moved: async (from, to) => void (w.docs = renameDoc(setConflict(w.docs, from, null), from, to)),
  };
  w.refresh = new NoteRefresh(() => deps);
  return w;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const wait = (ms = 1500) => vi.advanceTimersByTimeAsync(ms);

describe("열린 노트를 다른 곳의 변경에 맞추기", () => {
  it("저장하지 않은 글이 없으면 새 내용으로 바꾸고 에디터는 다시 만들지 않는다", async () => {
    const w = world({ "a.md": "옛글", "b.md": "그대로" });
    w.server.set("a.md", "새글");
    await w.refresh.refresh(["a.md", "안 연 노트.md"]);
    expect(w.docs["a.md"].doc).toMatchObject({ draft: "새글", saved: "새글", hash: h("새글"), seq: 1 });
    expect(w.states).toHaveBeenCalledExactlyOnceWith(["a.md"]);
  });

  it("해시가 같으면 본문을 읽지 않는다", async () => {
    const w = world({ "a.md": "글" });
    await w.refresh.refresh(null);
    expect(w.read).not.toHaveBeenCalled();
  });

  it("저장하지 않은 글이 있으면 건드리지 않고, 저장이 합친 뒤에는 더 할 일이 없다", async () => {
    const w = world({ "a.md": "옛글" });
    w.type("a.md", "옛글 내글");
    w.server.set("a.md", "밖의 글");
    await w.refresh.refresh(["a.md"]);
    await wait();
    expect(w.docs["a.md"].doc).toMatchObject({ draft: "옛글 내글", saved: "옛글", hash: h("옛글") });
    expect(w.read).not.toHaveBeenCalled();
    const asked = w.states.mock.calls.length;
    await wait(20_000);
    expect(w.states).toHaveBeenCalledTimes(asked);
    w.saved("a.md", "옛글 내글");
    await wait();
    expect(w.draft("a.md")).toBe("옛글 내글");
    expect(w.read).not.toHaveBeenCalled();
  });

  it("저장하지 않고 되돌려 깨끗해지면 그때 새 내용이 온다", async () => {
    const w = world({ "a.md": "옛글" });
    w.type("a.md", "옛글 내글");
    w.server.set("a.md", "밖의 글");
    await w.refresh.refresh(["a.md"]);
    w.type("a.md", "옛글");
    await wait();
    expect(w.draft("a.md")).toBe("밖의 글");
  });

  it("읽어 오는 동안 글을 치기 시작하면 그 글을 지킨다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "밖의 글");
    w.during = () => w.type("a.md", "옛글ㄱ");
    await w.refresh.refresh(["a.md"]);
    expect(w.docs["a.md"].doc).toMatchObject({ draft: "옛글ㄱ", saved: "옛글", hash: h("옛글") });
    expect(isDirty(w.docs["a.md"])).toBe(true);
  });

  it("읽어 오는 동안 이 창이 저장했으면 읽은 것을 버린다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "밖의 글");
    w.during = () => {
      w.during = null;
      w.type("a.md", "내가 막 저장한 글");
      w.saved("a.md", "내가 막 저장한 글");
    };
    await w.refresh.refresh(["a.md"]);
    expect(w.docs["a.md"].doc).toMatchObject({ draft: "내가 막 저장한 글", hash: h("내가 막 저장한 글") });
  });

  it("조합 중·저장 중·과거 버전을 보는 중(busy)이면 미뤘다가 끝나면 바꾼다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "밖의 글");
    w.busy.add("a.md");
    await w.refresh.refresh(["a.md"]);
    await wait(10_000);
    expect(w.draft("a.md")).toBe("옛글");
    w.busy.clear();
    await wait();
    expect(w.draft("a.md")).toBe("밖의 글");
  });

  it("읽어 오는 동안 조합을 시작해도 미룬다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "밖의 글");
    w.during = () => void w.busy.add("a.md");
    await w.refresh.refresh(["a.md"]);
    expect(w.draft("a.md")).toBe("옛글");
  });

  it("오프라인 대기열에 쓰기가 남은 노트는 묻지도 않는다", async () => {
    const w = world({ "a.md": "오프라인에서 쓴 글", "b.md": "글" });
    w.queued = ["a.md"];
    w.server.set("a.md", "밖의 글");
    w.server.set("b.md", "새글");
    await w.refresh.refresh(null);
    expect(w.draft("a.md")).toBe("오프라인에서 쓴 글");
    expect(w.draft("b.md")).toBe("새글");
    expect(w.states).toHaveBeenCalledExactlyOnceWith(["b.md"]);
  });

  it("지워지면 닫지 않고 알리고, 돌아오면 걷는다", async () => {
    const w = world({ "a.md": "글" });
    w.server.delete("a.md");
    await w.refresh.refresh(["a.md"]);
    expect(w.docs["a.md"]).toMatchObject({ doc: { draft: "글" }, conflict: { currentHash: null } });
    w.server.set("a.md", "글");
    await w.refresh.refresh(["a.md"]);
    expect(w.docs["a.md"].conflict).toBeNull();
  });

  it("옮겨지면 따라가고, 옮긴 자리의 새 내용까지 받는다", async () => {
    const w = world({ "a.md": "글" });
    w.server.delete("a.md");
    w.server.set("b.md", "옮긴 뒤 고친 글");
    w.moves.set("a.md", "b.md");
    await w.refresh.refresh(["a.md"]);
    expect(Object.keys(w.docs)).toEqual(["b.md"]);
    expect(w.draft("b.md")).toBe("옮긴 뒤 고친 글");
  });

  it("저장하지 않은 글이 있어도 따라가되 그 글을 지킨다. 저장이 먼저 실패해 「지워졌다」가 됐어도 같다", async () => {
    const w = world({ "a.md": "글" });
    w.type("a.md", "글 내글");
    w.docs = setConflict(w.docs, "a.md", { currentHash: null });
    w.server.delete("a.md");
    w.server.set("b.md", "글");
    w.moves.set("a.md", "b.md");
    w.busy.add("a.md");
    await w.refresh.refresh(["a.md"]);
    expect(Object.keys(w.docs)).toEqual(["a.md"]);
    w.busy.clear();
    await wait();
    expect(w.docs["b.md"]).toMatchObject({ doc: { draft: "글 내글", hash: h("글") }, conflict: null });
  });

  it("확정하지 않은 제목이 있으면 경로를 바꾸지 않는다", async () => {
    const w = world({ "a.md": "글" });
    w.server.delete("a.md");
    w.server.set("b.md", "글");
    w.moves.set("a.md", "b.md");
    w.renaming.add("a.md");
    await w.refresh.refresh(["a.md"]);
    await wait();
    expect(Object.keys(w.docs)).toEqual(["a.md"]);
    w.renaming.clear();
    await wait();
    expect(Object.keys(w.docs)).toEqual(["b.md"]);
  });

  it("해시를 묻지 못하면 간격을 늘려 다시 묻고, 성공하면 맞춘다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "새글");
    w.fail = 2;
    await w.refresh.refresh(["a.md"]);
    await wait(4900);
    expect(w.states).toHaveBeenCalledTimes(1);
    await wait(200);
    expect(w.states).toHaveBeenCalledTimes(2);
    await wait(10_100);
    expect(w.draft("a.md")).toBe("새글");
  });

  it("멈추면 미뤄 둔 것도 하지 않는다", async () => {
    const w = world({ "a.md": "옛글" });
    w.server.set("a.md", "새글");
    w.busy.add("a.md");
    await w.refresh.refresh(["a.md"]);
    w.busy.clear();
    w.refresh.stop();
    await wait(5000);
    expect(w.draft("a.md")).toBe("옛글");
  });
});
