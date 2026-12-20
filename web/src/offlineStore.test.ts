import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

/** offline.ts 가 쓰는 만큼만 흉내 낸 IndexedDB. 창마다 모듈을 새로 읽어도 이 저장소는 함께 쓴다 */
function memoryDb() {
  const stores = { docs: new Map<string, unknown>(), outbox: new Map<string, unknown>(), meta: new Map<string, unknown>() };
  const later = <T>(result: T) => {
    const req = { result, onsuccess: null as null | (() => void) };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const db = {
    transaction: () => {
      const t = {
        oncomplete: null as null | (() => void),
        objectStore: (name: keyof typeof stores) => {
          const s = stores[name];
          return {
            get: (k: string) => later(structuredClone(s.get(k))),
            getAll: () => later(structuredClone([...s.values()])),
            getAllKeys: () => later([...s.keys()]),
            put: (v: unknown, k?: string) => later(void s.set(k ?? (v as { path: string }).path, structuredClone(v))),
            delete: (k: string) => later(void s.delete(k)),
          };
        },
      };
      setTimeout(() => t.oncomplete?.());
      return t;
    },
  };
  return { stores, open: () => later(db) };
}

describe("창들이 함께 쓰는 대기열", () => {
  let db: ReturnType<typeof memoryDb>;
  const openWindow = async () => {
    vi.resetModules();
    return (await import("./offline")).offline;
  };
  const note = { path: "W/a.md", baseHash: "h0", baseContent: "기준" };
  const copy = (p: string) => p.replace(".md", " (사본).md");
  beforeEach(() => {
    db = memoryDb();
    vi.stubGlobal("indexedDB", { open: db.open });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("다른 창이 보낸 글을, 넣은 창은 서버가 받은 것으로 안다. 이어받은 앞의 글도 같다", async () => {
    const [mine, other] = [await openWindow(), await openWindow()];
    const first = await mine.queue({ ...note, content: "하나" }, copy);
    const second = await mine.queue({ ...note, content: "하나 둘", from: { id: first, content: "하나" } }, copy);
    expect([await mine.fate(note.path, first), await mine.fate(note.path, second)]).toEqual(["queued", "queued"]);
    await other.done((await other.pendingFor(note.path))!, { hash: "h1", content: "하나 둘" });
    expect(await mine.pending()).toEqual([]);
    expect([await mine.fate(note.path, first), await mine.fate(note.path, second)]).toEqual(["sent", "sent"]);
  });

  it("사본으로 남겼거나 버린 글은 받은 것으로 알리지 않는다", async () => {
    const [mine, other] = [await openWindow(), await openWindow()];
    const id = await mine.queue({ ...note, content: "하나" }, copy);
    await other.done((await other.pendingFor(note.path))!);
    expect(await mine.fate(note.path, id)).toBe("gone");
    const next = await mine.queue({ ...note, content: "둘" }, copy);
    await other.done((await other.pendingFor(note.path))!, "copied");
    expect(await mine.fate(note.path, next)).toBe("copied");
    expect(await mine.pending()).toEqual([]);
  });

  it("한 경로의 대기분은 한 창만 보낸다. 잠금이 없는 브라우저(http)에서는 그냥 보낸다", async () => {
    const held = new Set<string>();
    const locks = {
      request: async (name: string, _: object, run: (lock: object | null) => unknown) => {
        if (held.has(name)) return run(null);
        held.add(name);
        try {
          return await run({});
        } finally {
          held.delete(name);
        }
      },
    };
    vi.stubGlobal("navigator", { locks });
    const [mine, other] = [await openWindow(), await openWindow()];
    let finish = () => undefined as void;
    await mine.queue({ ...note, content: "하나" }, copy);
    await mine.queue({ ...note, path: "W/b.md", content: "둘" }, copy);
    const [a, b] = await mine.pending();
    const first = mine.alone(a, () => new Promise<string>((r) => void (finish = () => r("보냄"))));
    expect(await other.alone(a, async () => "또 보냄")).toBeNull();
    // 보내는 사이 글이 얹히고 노트가 옮겨져도 같은 대기분이다
    await other.queue({ ...note, content: "하나 더", from: { id: a.id, content: "하나" } }, copy);
    await other.rename(note.path, "W/옮김.md");
    expect(await other.alone((await other.pendingFor("W/옮김.md"))!, async () => "또 보냄")).toBeNull();
    expect(await other.alone(b, async () => "다른 노트")).toBe("다른 노트");
    finish();
    expect(await first).toBe("보냄");
    vi.stubGlobal("navigator", {});
    expect(await other.alone(a, async () => "보냄")).toBe("보냄");
  });

  it("겹쳐서 합칠 수 없으면 다른 창이 넣은 글을 사본으로 대기열에 남긴다", async () => {
    const [mine, other] = [await openWindow(), await openWindow()];
    await mine.queue({ ...note, content: "하나" }, copy);
    const id = await other.queue({ ...note, content: "둘" }, copy);
    expect((await mine.pending()).map((i) => [i.path, i.content])).toEqual([
      ["W/a.md", "둘"],
      ["W/a (사본).md", "하나"],
    ]);
    expect(await other.fate(note.path, id)).toBe("queued");
  });

  it("보내는 사이 다른 창이 노트를 따라 옮긴 대기분도 보낸 뒤 남지 않는다", async () => {
    const [mine, other] = [await openWindow(), await openWindow()];
    const id = await other.queue({ ...note, content: "하나" }, copy);
    const sending = (await mine.pendingFor(note.path))!;
    await other.rename(note.path, "W/옮김.md");
    expect(await other.fate(note.path, id)).toBe("queued");
    await mine.done(sending, "copied");
    expect(await other.pending()).toEqual([]);
    expect(await other.fate("W/옮김.md", id)).toBe("copied");
  });

  it("대기열에서 글이 빠지면 다른 창이 바로 듣는다. 뺀 창은 듣지 않는다", async () => {
    const [mine, other] = [await openWindow(), await openWindow()];
    const [inMine, inOther] = [vi.fn(), vi.fn()];
    mine.onSettled(inMine);
    const stop = other.onSettled(inOther);
    await mine.queue({ ...note, content: "하나" }, copy);
    await mine.done((await mine.pendingFor(note.path))!, "copied");
    await vi.waitFor(() => expect(inOther).toHaveBeenCalledTimes(1));
    expect(inMine).not.toHaveBeenCalled();
    stop();
    const after = vi.fn();
    other.onSettled(after);
    await mine.queue({ ...note, content: "둘" }, copy);
    await mine.done((await mine.pendingFor(note.path))!, "copied");
    await vi.waitFor(() => expect(after).toHaveBeenCalledTimes(1));
    expect(inOther).toHaveBeenCalledTimes(1);
  });

  it("옛 판의 창이 글만 바꿔 놓은 대기분은 넣은 창의 글로 치지 않는다", async () => {
    const mine = await openWindow();
    const id = await mine.queue({ ...note, content: "새글" }, copy);
    db.stores.outbox.set(note.path, { ...(db.stores.outbox.get(note.path) as object), content: "옛글" });
    expect(await mine.fate(note.path, id)).toBe("gone");
    await mine.done((await mine.pendingFor(note.path))!, { hash: "h1", content: "옛글" });
    expect(await mine.fate(note.path, id)).toBe("gone");
  });
});
