// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

import { DEFAULT_PREFS, setPrefs } from "./prefs";
import { Workspace } from "./Workspace";

/**
 * 저장·대기열·삭제·탭 열기가 Workspace 에서 이어지는 자리. 화면 전체를 그리고 서버(fetch)와 대기열(IndexedDB)만 흉내 낸다.
 * 시간은 가짜 시계로 흘린다
 */
const NOTE = "W/a.md";
const h = (s: string) => `h:${s}`;

/** offline.ts 가 쓰는 만큼만 흉내 낸 IndexedDB */
function memoryDb() {
  const stores: Record<string, Map<string, unknown>> = { docs: new Map(), outbox: new Map(), meta: new Map() };
  const later = <T,>(result: T) => {
    const req = { result, onsuccess: null as null | (() => void) };
    queueMicrotask(() => req.onsuccess?.());
    return req;
  };
  const store = (s: Map<string, unknown>) => ({
    get: (k: string) => later(structuredClone(s.get(k))),
    getAll: () => later(structuredClone([...s.values()])),
    getAllKeys: () => later([...s.keys()]),
    put: (v: unknown, k?: string) => later(void s.set(k ?? (v as { path: string }).path, structuredClone(v))),
    delete: (k: string) => later(void s.delete(k)),
  });
  const db = {
    transaction: () => {
      const t = { oncomplete: null as null | (() => void), objectStore: (name: string) => store(stores[name]) };
      setTimeout(() => t.oncomplete?.());
      return t;
    },
  };
  return { stores, open: () => later(db) };
}

function fakeServer(notes: Map<string, string>) {
  const s = {
    notes,
    moves: new Map<string, string>(),
    /** 볼트를 바꾸는 요청(거절한 것도) */
    changes: [] as string[],
    /** 노트(NOTE)에 온 쓰기(거절한 것도) */
    writes: [] as string[],
    /** 답하기 전에 기다리거나(붙잡기) 실패시킨다 */
    before: null as null | ((method: string, path: string, body: { path?: string; paths?: string[] }) => void | Promise<void>),
    async handle(url: string, init?: RequestInit): Promise<Response> {
      const { pathname, searchParams } = new URL(url, "http://x");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (init?.method && init.method !== "GET" && pathname !== "/api/file/state") s.changes.push(`${init.method} ${pathname} ${body?.path ?? body?.from}`);
      await s.before?.(init?.method ?? "GET", pathname, { path: searchParams.get("path") ?? undefined, ...body });
      if (pathname === "/api/node/delete") {
        const now = [...notes].filter(([p]) => p === `${body.path}.md` || p.startsWith(`${body.path}/`));
        const given = new Map(body.files.map((f: { path: string; baseHash: string }) => [f.path, f.baseHash]));
        if (given.size !== now.length || now.some(([p, c]) => given.get(p) !== h(c))) return json({ error: "conflict" }, 409);
        for (const [p] of now) notes.delete(p);
        return json({ deleted: now.map(([p]) => p) });
      }
      if (pathname === "/api/batch") {
        for (const o of body.operations) notes.set(o.path, o.content);
        return json({ files: [] });
      }
      if (pathname === "/api/tree") {
        const dir = (path: string): object => {
          const names = new Set([...notes.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split("/")[0]));
          const children = [...names].map((name) => {
            const p = `${path}/${name}`;
            return name.endsWith(".md") ? { name, path: p, type: "file" } : dir(p);
          });
          return { name: path.split("/").pop(), path, type: "dir", children };
        };
        return json({ tree: [...new Set([...notes.keys()].map((p) => p.split("/")[0]))].map(dir) });
      }
      if (pathname === "/api/properties") return json({ properties: [] });
      if (pathname === "/api/file" && (init?.method ?? "GET") === "GET") {
        const path = searchParams.get("path")!;
        const content = notes.get(path);
        return content === undefined ? json({ error: "not_found", code: "doc_missing" }, 404) : json({ path, content, hash: h(content) });
      }
      if (pathname === "/api/file" && init?.method === "PUT") {
        const { path, content, baseHash } = body;
        if (path === NOTE) s.writes.push(content);
        const cur = notes.get(path) ?? null;
        if ((cur === null ? null : h(cur)) !== baseHash) return json({ error: "conflict", currentHash: cur === null ? undefined : h(cur) }, 409);
        notes.set(path, content);
        return json({ path, hash: h(content) });
      }
      if (pathname === "/api/file/state")
        return json({
          files: body.paths.map((path: string) => ({
            path,
            hash: notes.has(path) ? h(notes.get(path)!) : null,
            ...(!notes.has(path) && s.moves.has(path) ? { movedTo: s.moves.get(path) } : {}),
          })),
        });
      return json({});
    },
  };
  return s;
}

let server: ReturnType<typeof fakeServer>;
/** offline.ts 는 한 번 연 DB 를 쥐고 있다 */
const db = memoryDb();
/** 서버의 변경 알림(/api/events) */
let announce: (type: string, data: unknown) => void;
let root: Root;
let box: HTMLElement;
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const view = () => EditorView.findFromDOM(box.querySelector<HTMLElement>(".cm-editor")!)!;
const type = (text: string) => act(async () => view().dispatch({ changes: { from: view().state.doc.length, insert: text } }));

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  proto.getClientRects = () => [];
  server = fakeServer(new Map([[NOTE, "본문\n"]]));
  for (const store of Object.values(db.stores)) store.clear();
  vi.stubGlobal(
    "EventSource",
    class {
      addEventListener(type: string, fn: (e: { data: string }) => void) {
        const before = announce;
        announce = (t, d) => (t === type ? fn({ data: JSON.stringify(d) }) : before(t, d));
      }
      close() {}
    },
  );
  announce = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("indexedDB", { open: db.open });
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    Promise.race([
      server.handle(url, init),
      new Promise<never>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    ]),
  );
  location.hash = `#/${encodeURIComponent(NOTE)}`;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => document.querySelectorAll<HTMLElement>(".toast-close").forEach((b) => b.click()));
  await act(async () => root.unmount());
  box.remove();
  proto.getClientRects = original;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "locks");
  setPrefs(DEFAULT_PREFS);
});

let revs = 0;
/** 다른 곳에서 바꾸고, 이 창이 그 알림을 듣는다 */
const elsewhere = async (path: string, content: string) => {
  server.notes.set(path, content);
  await act(async () => announce("change", { revs: [`r${++revs}`], paths: [path] }));
  await pass(1000);
};
const start = async () => {
  await act(async () => root.render(<Workspace onLogout={() => undefined} />));
  await pass(300);
};
const row = (name: string) => box.querySelector<HTMLElement>(`.tree [data-key="W/${name}"]`)!;
const openNote = async (name = "a") => {
  await act(async () => row(name).click());
  await pass(500);
};
const told = () => [...document.querySelectorAll(".toast-msg")].map((e) => e.textContent);
const files = () => [...server.notes.keys()].filter((p) => p.startsWith("W/")).sort();
const CHANGED = "The note or its children changed in the meantime. Try again.";

describe("노드 삭제(Workspace.tsx)", () => {
  const meeting = (day: string, what: string) => `# 회의\n\n## 안건\n\n- ${what}\n\n## 결정\n\n- ${day}까지 정리해서 공유한다\n`;
  const [MINE, OTHER] = [meeting("1일", "배포 일정"), meeting("8일", "예산")];
  const ok = () => document.querySelector<HTMLButtonElement>(".ask-dialog button.on")!;
  /** open: 메뉴가 떠 있는 동안 할 일 */
  const ask = async (open?: () => void) => {
    await act(async () => void row("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await pass(50);
    open?.();
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith("Delete"))!;
    await act(async () => item.click());
    await pass(300);
  };
  const confirm = async () => {
    await act(async () => ok().click());
    await pass(1000);
  };
  beforeEach(() => {
    server.notes.set(NOTE, MINE);
    server.notes.set("W/a/b.md", "하위\n");
    server.notes.set("W/c.md", "옆 노트\n");
  });

  it.each([true, false])("묻는 동안 다른 노트가 그 자리에 오면 지우지 않고 알린다(열린 노트: %s). 알림을 들었어도 같다", async (opened) => {
    for (const heard of [false, true]) {
      server.notes.set(NOTE, MINE);
      if (!heard) await start();
      else await elsewhere(NOTE, MINE);
      if (opened) await openNote();
      await ask();
      if (heard) await elsewhere(NOTE, OTHER);
      else server.notes.set(NOTE, OTHER);
      await confirm();
      expect(server.notes.get(NOTE)).toBe(OTHER);
      expect(server.notes.has("W/a/b.md")).toBe(true);
      expect(told()).toContain(CHANGED);
    }
  });

  it("묻는 동안 하위가 늘거나 바뀌어도 지우지 않는다", async () => {
    await start();
    await ask();
    server.notes.set("W/a/새.md", "새 하위\n");
    await confirm();
    await ask();
    server.notes.set("W/a/b.md", "고친 하위\n");
    await confirm();
    expect(files()).toEqual(["W/a.md", "W/a/b.md", "W/a/새.md", "W/c.md"]);
  });

  it("지울 것을 확인하지 못했으면 지우지 않는다", async () => {
    await start();
    server.before = (_, path) => {
      if (path === "/api/file/state") throw new TypeError("Failed to fetch");
    };
    await ask();
    server.before = null;
    await confirm();
    expect(files()).toHaveLength(3);
    expect(told()).toEqual(["Could not check which notes would be deleted, so nothing was deleted. Try again."]);
  });

  it("답이 늦으면 창은 바로 뜨고, 온 뒤에야 누를 수 있다", async () => {
    await start();
    // 메뉴가 묻는 것(노트 하나)은 바로 답한다
    server.before = (_, path, body) => (path === "/api/file/state" && body.paths!.length > 1 ? new Promise((r) => setTimeout(r, 4000)) : undefined);
    await ask();
    await confirm();
    expect([files().length, !!ok()]).toEqual([3, true]);
    await pass(4000);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });

  it("답이 모두 늦어도 삭제를 누른 때의 것을 쥔다. 창이 뜨기를 기다리는 사이 온 노트를 지우지 않는다", async () => {
    await start();
    server.before = async (_, path) => {
      if (path === "/api/file/state") await new Promise((r) => setTimeout(r, 4000));
    };
    await ask();
    await pass(4200);
    server.notes.set("W/a/b.md", OTHER);
    await pass(8000);
    server.before = null;
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe(OTHER);
    expect(told()).toContain(CHANGED);
  });

  it("저장을 기다리는 사이 온 노트도 지우지 않는다", async () => {
    await start();
    await openNote("c");
    await openNote();
    server.before = async (method) => {
      if (method === "PUT") await new Promise((r) => setTimeout(r, 3000));
    };
    await act(async () => view().dispatch({ changes: { from: 0, insert: "친 글 " } }));
    await ask();
    server.notes.set("W/a/b.md", "그 자리에 온 글\n");
    await pass(4000);
    await confirm();
    expect(server.notes.get("W/a/b.md")).toBe("그 자리에 온 글\n");
    expect(told()).toContain(CHANGED);
  });

  it("워크스페이스도 지우기를 누른 때의 것만 지운다", async () => {
    server.notes.set("X/a.md", "첫 글\n");
    await start();
    server.before = async (_, path) => {
      if (path === "/api/file/state") await new Promise((r) => setTimeout(r, 2000));
    };
    const remove = async () => {
      await act(async () => {
        location.hash = "#/:settings/workspaces";
        window.dispatchEvent(new Event("hashchange"));
      });
      await pass(500);
      await act(async () => document.querySelector<HTMLElement>('[aria-label="Delete workspace X"]')!.click());
      await pass(2500);
    };
    await remove();
    server.notes.set("X/a.md", "그 자리에 온 글\n");
    await confirm();
    expect(server.notes.get("X/a.md")).toBe("그 자리에 온 글\n");
    expect(told()).toContain(CHANGED);
    await remove();
    await confirm();
    expect(files()).toHaveLength(3);
    expect(server.notes.has("X/a.md")).toBe(false);
  });

  it("메뉴를 띄운 사이나 묻는 사이 옮겨졌으면 지우지 않고 알린다", async () => {
    const go = (from: string, to: string) => {
      for (const [p, c] of server.notes)
        if (p === `${from}.md` || p.startsWith(`${from}/`)) {
          server.notes.delete(p);
          server.notes.set(to + p.slice(from.length), c);
          server.moves.set(p, to + p.slice(from.length));
        }
    };
    await start();
    await ask(() => go("W/a", "W/z"));
    expect(ok()).toBeNull();
    expect(told()).toEqual([CHANGED]);
    go("W/z", "W/a");
    await act(async () => announce("change", { revs: ["back"], paths: ["W/z.md", "W/a.md"] }));
    await pass(9000);
    expect(told()).toEqual([]);
    await ask();
    go("W/a", "W/y");
    await confirm();
    expect(files()).toEqual(["W/c.md", "W/y.md", "W/y/b.md"]);
    expect(told()).toEqual([CHANGED]);
  });

  it("치던 글을 저장한 뒤에 묻고, 아무 일이 없으면 지운다. 되돌리기는 모두 되살린다", async () => {
    await start();
    await openNote();
    await type("친 글");
    await ask();
    expect(server.notes.get(NOTE)).toBe(`${MINE}친 글`);
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
    await act(async () => [...document.querySelectorAll<HTMLElement>(".toast button")].find((b) => b.textContent === "Undo")!.click());
    await pass(1000);
    expect(server.notes.get(NOTE)).toBe(`${MINE}친 글`);
    expect(server.notes.get("W/a/b.md")).toBe("하위\n");
  });

  it("묻는 동안 이 창이 저장한 것은 따라간다", async () => {
    await start();
    await openNote();
    await ask();
    await type("묻는 동안 들어온 글");
    await pass(5000);
    expect(server.notes.get(NOTE)).toContain("묻는 동안 들어온 글");
    await confirm();
    expect(files()).toEqual(["W/c.md"]);
  });
});

describe("탭 열기(Workspace.tsx)", () => {
  it("먼저 누른 노트의 응답이 늦게 와도 나중에 누른 노트를 밀어내지 않는다", async () => {
    for (const n of ["b", "c"]) server.notes.set(`W/${n}.md`, `${n} 의 글\n`);
    await start();
    await openNote();
    server.before = (_, path, body) => (path === "/api/file" && body.path === "W/b.md" ? new Promise((r) => setTimeout(r, 3000)) : undefined);
    // 주소로 열면 지금 탭을 갈아 끼운다
    const go = async (name: string) => {
      location.hash = `#/${encodeURIComponent(`W/${name}.md`)}`;
      await act(async () => void window.dispatchEvent(new Event("hashchange")));
      await pass(500);
    };
    await go("b");
    await go("c");
    expect(view().state.doc.toString()).toBe("c 의 글\n");
    await pass(5000);
    expect(view().state.doc.toString()).toBe("c 의 글\n");
  });
});

describe("대기열 보내기(Workspace.tsx)", () => {
  const queued = (id: string, content: string, after: string[] = []) =>
    db.stores.outbox.set(NOTE, { id, after, path: NOTE, content, baseHash: h("본문\n"), baseContent: "본문\n", queuedAt: "2026-01-01T00:00:00Z" });

  it("보내는 동안 다른 창이 얹은 글을 다음 차례(30초)를 기다리지 않고 이어서 보낸다", async () => {
    queued("q1", "본문\n하나\n");
    server.before = (method, path) => {
      if (method !== "PUT" || path !== "/api/file") return;
      server.before = null;
      queued("q2", "본문\n하나\n둘\n", ["q1"]);
    };
    await start();
    await pass(1000);
    expect(server.writes).toEqual(["본문\n하나\n", "본문\n하나\n둘\n"]);
    expect(db.stores.outbox.size).toBe(0);
  });

  it("끝나지 않는 요청은 끊고 대기분을 남긴다. 다음 차례에 보낸다", async () => {
    queued("q1", "본문\n하나\n");
    server.before = (method, path) => (method === "PUT" && path === "/api/file" ? new Promise(() => undefined) : undefined);
    await start();
    await pass(25_000);
    expect(db.stores.outbox.size).toBe(1);
    // 서버가 거절한 것이 아니다
    expect(told()).toEqual([]);
    server.before = null;
    await pass(10_000);
    expect(server.notes.get(NOTE)).toBe("본문\n하나\n");
    expect(db.stores.outbox.size).toBe(0);
  });

  it("다른 창이 보내는 중이라 건너뛴 대기분은 곧 다시 본다", async () => {
    let busy = true;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: (_: string, __: object, run: (lock: object | null) => unknown) => run(busy ? null : {}) },
    });
    queued("q1", "본문\n하나\n");
    await start();
    expect(server.writes).toEqual([]);
    busy = false;
    await pass(6000);
    expect(db.stores.outbox.size).toBe(0);
  });
});

describe("속성 칸과 그 자리에 온 다른 노트(Workspace.tsx)", () => {
  const CAME = "---\nowner: old\n---\nzxcv qwer asdf tyui ghjk\n";
  beforeEach(async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
  });

  it("치던 값은 온 노트에 들어가지 않고, 앞 노트의 글과 함께 충돌로 남는다", async () => {
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    await elsewhere(NOTE, CAME);
    await pass(3000);
    await act(async () => field().blur());
    await pass(25_000);
    expect(server.notes.get(NOTE)).toBe(CAME);
    expect(view().state.doc.toString()).toBe("---\nowner: new\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    expect(box.querySelector(".banner.conflict")).not.toBeNull();
  });

  it("치다 만 이름은 온 노트로 이어지지 않는다", async () => {
    const name = box.querySelector<HTMLInputElement>(".properties .prop-add input")!;
    await act(async () => {
      name.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "치다 만");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => name.blur());
    await elsewhere(NOTE, CAME);
    expect(view().state.doc.toString()).toContain("zxcv");
    expect(name.isConnected).toBe(false);
  });
});
