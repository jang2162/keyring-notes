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
