import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Doc } from "./api";
import { NoteRefresh, type RefreshDeps } from "./noteRefresh";
import { isDirty, patchDoc, renameDoc, replaceDoc, setConflict, syncDoc, unqueued, upsertDoc, type DocStore } from "./openDocs";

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
    replaced: new Set<string>(),
    busy: new Set<string>(),
    renaming: new Set<string>(),
    fate: "queued" as "queued" | "sent" | "gone",
    /** 본문 읽기만 실패해 이 기기의 사본이 온다 */
    stale: new Map<string, string>(),
    broken: new Set<string>(),
    /** 저장이 대기열로 갔다 */
    queue: (path: string, content: string) =>
      void (w.docs = patchDoc(w.docs, path, (d) => ({ ...d, saved: content, draft: content, unsent: { id: "1", base: d.saved } }))),
    /** 읽는 사이에 일어날 일 */
    during: null as null | (() => void),
    fail: 0,
    states: vi.fn(),
    locks: vi.fn(),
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
    fate: async () => w.fate,
    states: async (paths) => {
      w.states(paths);
      if (w.fail-- > 0) throw new Error("연결 없음");
      return paths.map((path) => ({
        path,
        hash: server.has(path) ? h(server.get(path)!) : null,
        ...(moves.has(path) ? { movedTo: moves.get(path)! } : {}),
        replaced: w.replaced.has(path),
      }));
    },
    locks: w.locks,
    read: async (path): Promise<Doc> => {
      w.read(path);
      if (w.broken.has(path)) throw new Error("500");
      if (w.stale.has(path)) return { path, content: w.stale.get(path)!, hash: h(w.stale.get(path)!), cachedOffline: true };
      const content = server.get(path)!;
      await Promise.resolve();
      w.during?.();
      return { path, content, hash: h(content) };
    },
    apply: (path, d, replaced) =>
      void (w.docs = replaced
        ? replaceDoc(w.docs, { path, saved: d.content, draft: d.content, hash: d.hash, generated: false })
        : syncDoc(w.docs, path, { saved: d.content, hash: d.hash })),
    alive: (path) => void (w.docs = setConflict(w.docs, path, null)),
    gone: (path) => void (w.docs = setConflict(w.docs, path, { currentHash: null })),
    moved: async (from, to) => void (w.docs = renameDoc(setConflict(setConflict(w.docs, from, null), to, null), from, to)),
    blocked: (from, to) => void (w.docs = setConflict(w.docs, from, { currentHash: null, movedTo: to })),
    sent: (path) => void (w.docs = patchDoc(w.docs, path, (d) => ({ ...d, unsent: undefined }))),
    unqueue: (path) => void (w.docs = patchDoc(w.docs, path, (d) => unqueued(d)!)),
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

  it("그 자리에 다른 노트가 왔으면 에디터를 이어 쓰지 않는다", async () => {
    const w = world({ "a.md": "옛글" });
    const { id } = w.docs["a.md"].doc;
    w.server.set("a.md", "다른 노트");
    w.replaced.add("a.md");
    await w.refresh.refresh(["a.md"]);
    expect(w.draft("a.md")).toBe("다른 노트");
    expect(w.docs["a.md"].doc.id).not.toBe(id);
  });

  it("상위 노드의 노트가 바뀌면 하위도 묻고, 답한 잠금을 건넨다. 해시가 그대로라 본문은 읽지 않는다", async () => {
    const w = world({ "W/상위/하위.md": "글", "W/상위 옆.md": "글" });
    await w.refresh.refresh(["w/상위.md".normalize("NFD")]);
    expect(w.states).toHaveBeenCalledExactlyOnceWith(["W/상위/하위.md"]);
    expect(w.locks).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ path: "W/상위/하위.md" })]);
    expect(w.read).not.toHaveBeenCalled();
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

  describe("오프라인 대기열에 든 글", () => {
    const waiting = () => {
      const w = world({ "a.md": "옛글", "b.md": "글" });
      w.queue("a.md", "오프라인에서 쓴 글");
      w.server.set("a.md", "밖의 글");
      return w;
    };

    it("아직 대기열에 있으면 그 글을 지키고 본문을 읽지 않는다. 다른 노트는 맞춘다", async () => {
      const w = waiting();
      w.server.set("b.md", "새글");
      await w.refresh.refresh(null);
      expect(w.draft("a.md")).toBe("오프라인에서 쓴 글");
      expect(w.draft("b.md")).toBe("새글");
      expect(w.read).toHaveBeenCalledExactlyOnceWith("b.md");
    });

    it("본문을 읽는 사이 대기열에 들어간 글도 지킨다", async () => {
      const w = world({ "a.md": "옛글" });
      w.server.set("a.md", "밖의 글");
      w.during = () => w.queue("a.md", "옛글 사람글하나");
      await w.refresh.refresh(["a.md"]);
      expect(w.docs["a.md"].doc).toMatchObject({ draft: "옛글 사람글하나", unsent: { base: "옛글" }, hash: h("옛글") });
    });

    it("본문을 읽는 사이 대기열에 들어갔다가 벌써 보내진 글도, 먼저 읽은 글로 되돌리지 않는다", async () => {
      const w = world({ "a.md": "옛글" });
      w.server.set("a.md", "밖의 글");
      w.during = () => {
        w.during = null;
        w.queue("a.md", "옛글 사람글하나");
        w.docs = patchDoc(w.docs, "a.md", (d) => ({ ...d, unsent: undefined }));
      };
      await w.refresh.refresh(["a.md"]);
      expect(w.draft("a.md")).toBe("옛글 사람글하나");
    });

    it("다른 창이 보냈으면 서버의 글로 맞춘다 — 해시가 그대로여도", async () => {
      const w = waiting();
      w.fate = "sent";
      await w.refresh.refresh(["a.md"]);
      expect(w.docs["a.md"].doc).toMatchObject({ draft: "밖의 글", saved: "밖의 글" });
      const same = waiting();
      same.fate = "sent";
      same.server.set("a.md", "옛글");
      await same.refresh.refresh(["a.md"]);
      expect(same.draft("a.md")).toBe("옛글");
    });

    it("대기열에서 사라졌는데 서버에 없으면 저장 안 한 글로 되돌린다", async () => {
      const w = waiting();
      w.fate = "gone";
      await w.refresh.refresh(["a.md"]);
      expect(w.docs["a.md"].doc).toMatchObject({ draft: "오프라인에서 쓴 글", saved: "옛글", unsent: undefined });
    });

    it("대기열에서 사라졌고 서버의 글이 그 글이면 저장된 것이다", async () => {
      const w = waiting();
      w.fate = "gone";
      w.server.set("a.md", "오프라인에서 쓴 글");
      await w.refresh.refresh(["a.md"]);
      expect(w.docs["a.md"].doc).toMatchObject({ saved: "오프라인에서 쓴 글", hash: h("오프라인에서 쓴 글"), unsent: undefined });
    });
  });

  it("본문 읽기만 실패해 이 기기의 사본이 오면 넣지 않고 다시 시도한다", async () => {
    const w = world({ "a.md": "방금 저장한 글" });
    w.server.set("a.md", "밖의 글");
    w.stale.set("a.md", "처음 열었을 때의 글");
    await w.refresh.refresh(["a.md"]);
    expect(w.draft("a.md")).toBe("방금 저장한 글");
    w.stale.clear();
    await wait(6000);
    expect(w.draft("a.md")).toBe("밖의 글");
  });

  it("한 노트를 읽지 못해도 나머지는 맞춘다", async () => {
    const w = world({ "a.md": "가", "b.md": "나" });
    w.server.set("a.md", "가2");
    w.server.set("b.md", "나2");
    w.broken.add("a.md");
    await w.refresh.refresh(null);
    expect([w.draft("a.md"), w.draft("b.md")]).toEqual(["가", "나2"]);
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

  describe("옮겨 간 자리에 열린 노트가 있을 때", () => {
    const pq = (p: string, q: string) => {
      const w = world({ "p.md": "P", "q.md": "Q" });
      if (p !== "P") w.type("p.md", p);
      if (q !== "Q") w.type("q.md", q);
      w.server.delete("p.md");
      w.server.set("q.md", "P");
      w.moves.set("p.md", "q.md");
      return w;
    };

    it("그 자리의 쓰던 글을 덮지 않는다. 먼저 지워졌다고 알렸으면 걷는다", async () => {
      const w = pq("P", "Q 쓰던 글");
      w.docs = setConflict(w.docs, "q.md", { currentHash: null });
      await w.refresh.refresh(["p.md", "q.md"]);
      expect(Object.keys(w.docs)).toEqual(["q.md"]);
      expect(w.docs["q.md"]).toMatchObject({ doc: { draft: "Q 쓰던 글", saved: "Q", hash: h("Q") }, conflict: null });
    });

    it("양쪽에 다 있으면 따라가지 않고 알리고, 그 자리가 정리되면 따라간다. 그동안 서버에 묻지 않는다", async () => {
      const w = pq("P 쓰던 글", "Q 쓰던 글");
      await w.refresh.refresh(["p.md", "q.md"]);
      await wait();
      expect([w.draft("p.md"), w.draft("q.md")]).toEqual(["P 쓰던 글", "Q 쓰던 글"]);
      expect(w.docs["p.md"].conflict).toEqual({ currentHash: null, movedTo: "q.md" });
      const asked = w.states.mock.calls.length;
      await wait(20_000);
      expect(w.states).toHaveBeenCalledTimes(asked);
      w.type("q.md", "Q");
      await wait(3000);
      expect(Object.keys(w.docs)).toEqual(["q.md"]);
      expect(w.docs["q.md"]).toMatchObject({ doc: { draft: "P 쓰던 글" }, conflict: null });
    });

    it("그 자리에서 조합 중이면 끝날 때까지 미룬다", async () => {
      const w = pq("P", "Q");
      w.busy.add("q.md");
      await w.refresh.refresh(["p.md"]);
      await wait();
      expect(Object.keys(w.docs).sort()).toEqual(["p.md", "q.md"]);
      w.busy.clear();
      await wait();
      expect(Object.keys(w.docs)).toEqual(["q.md"]);
    });

    it("두 노트의 자리를 서로 바꿨으면 쓰던 글을 둔 채 깨끗한 쪽만 맞춘다", async () => {
      const w = world({ "p.md": "P", "q.md": "Q" });
      w.type("p.md", "P 쓰던 글");
      w.server.set("p.md", "Q");
      w.server.set("q.md", "P");
      await w.refresh.refresh(null);
      expect([w.draft("p.md"), w.draft("q.md")]).toEqual(["P 쓰던 글", "P"]);
      expect(w.docs["p.md"].doc.hash).toBe(h("P"));
    });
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
