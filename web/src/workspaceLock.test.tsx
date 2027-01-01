// @vitest-environment jsdom
import { clearToasts, Toasts } from "./toast";
import { askOk, conflictBanner, toastButton, toastTexts } from "./ui.testkit";
import { assertUnlocked, lockedBy, setLocked } from "@keyring-notes/core";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

import { DEFAULT_PREFS, setPrefs } from "./prefs";
import { Workspace } from "./Workspace";

/**
 * 잠금이 Workspace 의 저장·대기열·트리와 이어지는 자리. 화면 전체를 그리고 서버(fetch)와 대기열(IndexedDB)만 흉내 낸다.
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
    /** 볼트를 바꾸는 요청(거절한 것도). 앱이 저 혼자 적는 공통 설정은 뺀다 */
    changes: [] as string[],
    /** 노트(NOTE)에 온 쓰기(거절한 것도) */
    writes: [] as string[],
    /** 트리 요청을 붙잡을 때: 답하는 함수를 여기에 쌓는다 */
    heldTrees: null as null | (() => void)[],
    /** 답하기 전에 기다리거나 실패시킨다 */
    before: null as null | ((path: string, method: string) => void | Promise<void>),
    async handle(url: string, init?: RequestInit): Promise<Response> {
      const { pathname, searchParams } = new URL(url, "http://x");
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
      if (init?.method && init.method !== "GET" && pathname !== "/api/v1/orgs/default/files/states" && body?.path !== "keyring-settings.md")
        s.changes.push(`${init.method} ${pathname} ${body?.path ?? body?.from}`);
      await s.before?.(pathname, init?.method ?? "GET");
      const locked = [...notes].filter(([p, c]) => setLocked(c, true) === c && p).map(([p]) => p);
      if (pathname === "/api/v1/orgs/default/shares") return json({ data: [], nextCursor: null });
      if (pathname === "/api/v1/orgs/default/nodes/tree") {
        const dir = (path: string): object => {
          const names = new Set([...notes.keys()].filter((p) => p.startsWith(`${path}/`)).map((p) => p.slice(path.length + 1).split("/")[0]));
          const children = [...names].map((name) => {
            const p = `${path}/${name}`;
            return name.endsWith(".md") ? { name, path: p, type: "file", ...(locked.includes(p) ? { locked: true } : {}) } : dir(p);
          });
          return { name: path.split("/").pop(), path, type: "dir", children };
        };
        // 워크스페이스의 노트는 그 폴더 옆에 있다
        const tree = [
          dir("W"),
          ...(notes.has("W.md") ? [{ name: "W.md", path: "W.md", type: "file", ...(locked.includes("W.md") ? { locked: true } : {}) }] : []),
        ];
        if (s.heldTrees) await new Promise<void>((r) => s.heldTrees!.push(r));
        return json({ data: tree, nextCursor: null });
      }
      if (pathname === "/api/v1/orgs/default/documents/properties") return json({ data: [], nextCursor: null });
      if (pathname === "/api/v1/orgs/default/files/content" && (init?.method ?? "GET") === "GET") {
        const path = searchParams.get("path")!;
        const content = notes.get(path);
        return content === undefined ? json({ error: "not_found", code: "doc_missing" }, 404) : json({ path, content, hash: h(content) });
      }
      if (pathname === "/api/v1/orgs/default/files/content" && init?.method === "PUT") {
        const { path, content, baseHash } = body;
        if (path === NOTE) s.writes.push(content);
        const cur = notes.get(path) ?? null;
        if ((cur === null ? null : h(cur)) !== baseHash) return json({ error: "conflict", currentHash: cur === null ? undefined : h(cur) }, 409);
        try {
          assertUnlocked({ path, text: { original: cur, before: cur, after: content } }, locked, "person");
        } catch {
          return json({ error: "forbidden", code: "locked", params: { path } }, 403);
        }
        notes.set(path, content);
        return json({ path, hash: h(content) });
      }
      if (pathname === "/api/v1/orgs/default/nodes/delete") {
        const { path, files } = body as { path: string; files: { path: string; baseHash: string }[] };
        if (lockedBy(`${path}.md`, locked)) return json({ error: "forbidden", code: "locked", params: { path: `${path}.md` } }, 403);
        if (files.some((f) => h(notes.get(f.path) ?? "") !== f.baseHash)) return json({ error: "conflict" }, 409);
        for (const f of files) notes.delete(f.path);
        return json({ deleted: files.map((f) => f.path) });
      }
      if (pathname === "/api/v1/orgs/default/files/move") {
        const { from, to } = body as { from: string; to: string };
        const content = notes.get(from)!;
        notes.delete(from);
        notes.set(to, content);
        return json({ path: to, content, hash: h(content), linksUpdated: [], linkCount: 0 });
      }
      if (pathname === "/api/v1/orgs/default/files/states")
        return json({
          data: body.paths.map((path: string) => ({
            path,
            hash: notes.has(path) ? h(notes.get(path)!) : null,
            ...(!notes.has(path) && s.moves.has(path) ? { movedTo: s.moves.get(path) } : {}),
            ...(lockedBy(path, locked) ? { locked: lockedBy(path, locked) } : {}),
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
  // 앞 시험의 탭이 되살아나지 않게
  localStorage.clear();
  sessionStorage.clear();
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
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => server.handle(url, init));
  location.hash = `#/${encodeURIComponent(NOTE)}`;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => clearToasts());
  await act(async () => root.unmount());
  box.remove();
  proto.getClientRects = original;
  // 공통 설정은 0.7초 뒤에 파일에 쓴다. 진짜 시계로 예약하면 다음 시험의 서버에 쓰므로, 가짜 시계에서 되돌리고 예약을 버린다
  setPrefs(DEFAULT_PREFS);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

let revs = 0;
/** 다른 곳에서 잠그거나 풀었다 */
const lockElsewhere = async (on: boolean) => {
  server.notes.set(NOTE, setLocked(server.notes.get(NOTE)!, on));
  await act(async () => announce("change", { revs: [`r${++revs}`], paths: [NOTE] }));
  await pass(1000);
};
const banner = () => [...box.querySelectorAll("button")].some((b) => b.textContent === "Unlock");
const start = async () => {
  await act(async () =>
    root.render(
      <>
        <Workspace onLogout={() => undefined} />
        <Toasts />
      </>,
    ),
  );
  await pass(300);
};
/** 주소로 NOTE 를 열지 않고 시작한다 */
const startClosed = async () => {
  location.hash = "";
  await start();
  expect(box.querySelector(".cm-editor")).toBeNull();
};
const openNote = async (name = "a") => {
  await act(async () => box.querySelector<HTMLElement>(`.tree [data-key="W/${name}"]`)!.click());
  await pass(500);
};

describe("잠금과 저장(Workspace.tsx)", () => {
  it("잠긴 노트에 남은 글은 자동 저장이 보내지 않고, 풀리면 이어서 저장한다", async () => {
    await start();
    await openNote();
    await type("쓰던 글");
    await lockElsewhere(true);
    expect(banner()).toBe(true);
    await pass(20_000);
    expect(server.writes).toEqual([]);
    expect(view().state.doc.toString()).toContain("쓰던 글");
    await lockElsewhere(false);
    await pass(3000);
    expect(server.notes.get(NOTE)).toBe("본문\n쓰던 글");
  });

  it("잠겨서 거절된 대기분은 풀리면 다음 차례(30초)를 기다리지 않고 보낸다", async () => {
    server.notes.set(NOTE, setLocked("본문\n", true));
    const base = server.notes.get(NOTE)!;
    db.stores.outbox.set(NOTE, { id: "q1", path: NOTE, content: `${base}대기`, baseHash: h(base), baseContent: base, queuedAt: "2026-01-01T00:00:00Z" });
    await start();
    expect(server.writes).toHaveLength(1);
    expect(db.stores.outbox.size).toBe(1);
    await lockElsewhere(false);
    await pass(2000);
    expect(server.writes.length).toBeGreaterThan(1);
    expect(db.stores.outbox.size).toBe(0);
    expect(server.notes.get(NOTE)).toContain("대기");
  });

  it("잠긴 노드 안의 쓰던 글은 사본을 잠근 노드 옆에 둔다", async () => {
    server.notes.set("W/a/하위.md", "하위\n");
    location.hash = `#/${encodeURIComponent("W/a/하위.md")}`;
    await start();
    await type("쓰던 글");
    await lockElsewhere(true);
    await act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent === "Save my changes as a copy")!.click());
    await pass(1000);
    const copies = [...server.notes].filter(([p]) => p.includes("conflict copy"));
    expect(copies).toEqual([[expect.stringMatching(/^W\/하위 \(conflict copy [\d-]+\)\.md$/), "하위\n쓰던 글"]]);
  });

  it("보내지 못한 글의 사본은 쓴 때를 이름에 적는다. 다시 보내도 같은 이름이다", async () => {
    db.stores.outbox.set(NOTE, {
      id: "q1",
      after: [],
      path: NOTE,
      content: "내 글\n",
      baseHash: h("옛글\n"),
      baseContent: "옛글\n",
      queuedAt: "2026-01-02T03:04:00Z",
    });
    await start();
    await pass(3000);
    expect([...server.notes.keys()]).toContain("W/a (offline conflict copy 20260102-0304).md");
  });

  it("늦게 온 옛 트리는 풀린 노트를 다시 잠긴 것으로 보이지 않는다", async () => {
    await start();
    await openNote();
    server.heldTrees = [];
    await lockElsewhere(true);
    await lockElsewhere(false);
    // 목록은 모아서 다시 받는다. 풀린 뒤의 요청까지 나가게 한다
    await pass(10_000);
    const held = server.heldTrees;
    expect(held.length).toBeGreaterThan(1);
    for (const answer of held.reverse()) {
      await act(async () => answer());
      await pass(50);
      expect(banner()).toBe(false);
    }
  });

  it("오른쪽 패널의 속성 칸에 치던 값은 잠긴 뒤에도 초안에 들어가고, 풀리면 저장된다", async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n본문\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    await lockElsewhere(true);
    // 띠는 먼저 보이고, 칸은 값을 넘긴 뒤에 막힌다
    expect([banner(), field().disabled]).toEqual([true, false]);
    await act(async () => field().blur());
    expect(field().disabled).toBe(true);
    expect(view().state.doc.toString()).toContain("owner: new");
    await pass(20_000);
    expect(server.writes).toEqual([]);
    await lockElsewhere(false);
    await pass(3000);
    expect(server.notes.get(NOTE)).toBe("---\nowner: new\n---\n본문\n");
  });

  it("개요의 링크는 글자를 더하지 않고 요소로 방향을 격리한다", async () => {
    server.notes.set(NOTE, "# 앞 [[W/שלום]] 100 200\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "outline" });
    await start();
    await openNote();
    const row = box.querySelector(".outline-list li")!;
    expect(row.textContent).toContain("앞 [[W/שלום]] 100 200");
    expect(row.querySelector('bdi[dir="ltr"]')?.textContent).toBe("[[W/שלום]]");
  });

  it.each([false, true])("속성 칸에 값을 치던 중 그 자리에 다른 노트가 오면 값은 온 노트에 들어가지 않는다(온 노트의 잠금 %s)", async (locked) => {
    server.notes.set(NOTE, "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    const came = "---\nowner: old\n---\nzxcv qwer asdf tyui ghjk\n";
    server.notes.set(NOTE, came);
    await lockElsewhere(locked);
    await pass(3000);
    await act(async () => field().blur());
    await pass(5000);
    if (locked) await lockElsewhere(false);
    await pass(20_000);
    // 치던 값은 앞 노트의 글과 함께 남고, 사람이 고른다
    expect(server.notes.get(NOTE)).toBe(came);
    expect(view().state.doc.toString()).toBe("---\nowner: new\n---\n앞 노트의 본문은 이렇게 생겼다\n둘째 줄도 있다\n");
    expect(conflictBanner(box)).not.toBeNull();
  });

  it("속성 칸에 치다 만 이름은 그 자리에 온 다른 노트로 이어지지 않는다", async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote();
    const name = box.querySelector<HTMLInputElement>(".properties .prop-add input")!;
    await act(async () => {
      name.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "치다 만");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => name.blur());
    expect(name.isConnected).toBe(true);
    server.notes.set(NOTE, "---\nowner: old\n---\nzxcv qwer asdf tyui ghjk\n");
    await lockElsewhere(false);
    expect(view().state.doc.toString()).toContain("zxcv");
    expect(name.isConnected).toBe(false);
  });

  it("속성 칸에 값을 치던 채 단축키로 다른 노트로 가면 값은 치던 노트에 들어간다", async () => {
    server.notes.set(NOTE, "---\nowner: old\n---\n본문\n");
    server.notes.set("W/b.md", "---\nowner: old\n---\n다른 본문\n");
    setPrefs({ ...DEFAULT_PREFS, rightOpen: true, rightTab: "props" });
    await start();
    await openNote("b");
    await openNote();
    const field = () => box.querySelector<HTMLInputElement>('.properties input[aria-label="owner"]')!;
    await act(async () => {
      field().focus();
      field().value = "new";
    });
    await act(
      async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "]", code: "BracketRight", altKey: true, bubbles: true, cancelable: true })),
    );
    await pass(500);
    expect(view().state.doc.toString()).toContain("다른 본문");
    expect(field().value).toBe("old");
    await act(async () => field().blur());
    await pass(5000);
    expect([server.notes.get(NOTE), server.notes.get("W/b.md")]).toEqual(["---\nowner: new\n---\n본문\n", "---\nowner: old\n---\n다른 본문\n"]);
  });
});

describe("메뉴나 창을 연 사이에 잠기거나 옮겨진 노트", () => {
  const item = (label: string) => [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.startsWith(label))!;
  const click = async (el: HTMLElement) => {
    await act(async () => el.click());
    await pass(500);
  };
  const row = (path: string) => box.querySelector<HTMLElement>(`[data-key="${path}"]`)!;
  const menu = async (path = "W/a") => {
    await act(async () => void row(path).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await pass(50);
  };
  const noteMenu = async () => {
    await act(async () => box.querySelector<HTMLElement>('[aria-label="Note menu"]')!.click());
    await pass(50);
  };
  const told = toastTexts;
  const CHANGED = "The note changed in the meantime, so its lock was left as it was. Try again.";
  /** 이 창이 알림을 듣기 전에 서버에서 바뀐다 */
  const unheard = (change: (notes: Map<string, string>) => void) => change(server.notes);
  const lock = (path: string) => (notes: Map<string, string>) => void notes.set(path, setLocked(notes.get(path) ?? "", true));
  const move = (from: string, to: string) => (notes: Map<string, string>) => {
    notes.set(to, notes.get(from)!);
    notes.delete(from);
    server.moves.set(from, to);
  };
  beforeEach(() => {
    server.notes.set("W/b.md", "다른 노트\n");
  });

  for (const opened of [true, false])
    for (const [how, change, at] of [
      ["노트가 잠겼다", lock(NOTE), "W/a.md"],
      ["상위가 잠겼다", lock("W.md"), "W/a.md"],
      ["잠긴 상위 아래로 옮겨졌다", (n: Map<string, string>) => (move(NOTE, "W/b/c.md")(n), lock("W/b.md")(n)), "W/b/c.md"],
    ] as const)
      it.each(["New child note", "Change icon", "Move to another note", "Delete", "Use as folder"])(
        `${opened ? "열린" : "닫힌"} 노트, ${how}: 트리 메뉴의 「%s」 는 아무것도 바꾸지 않고 잠겼다고 알린다`,
        async (label) => {
          await (opened ? start() : startClosed());
          if (opened) await openNote();
          await menu();
          unheard(change);
          await click(item(label));
          if (label === "Change icon") {
            // 고르는 창은 묻지 않고 바로 뜨고, 고를 때 알린다
            await act(() => vi.dynamicImportSettled());
            await pass(0);
            await click(
              [...document.querySelectorAll<HTMLElement>(".icon-picker button[aria-label]:not([data-tip])")].find((b) =>
                /\p{Extended_Pictographic}/u.test(b.textContent!),
              )!,
            );
          }
          expect(server.changes).toEqual([]);
          expect(told()).toEqual([`Locked, so it cannot be changed: ${at}`]);
        },
      );

  it.each([
    [NOTE, NOTE],
    ["W.md", NOTE],
    ["W/a/하위.md", "W/a/하위.md"],
  ])("지울지 묻는 사이 %s 가 잠기면 지우지 않고 잠겼다고 알린다", async (path, at) => {
    server.notes.set("W/a/하위.md", "하위\n");
    await start();
    await menu();
    await click(item("Delete"));
    unheard(lock(path));
    await click(askOk()!);
    expect([server.notes.has(NOTE), server.notes.has("W/a/하위.md")]).toEqual([true, true]);
    expect(told()).toEqual([`Locked, so it cannot be changed: ${at}`]);
  });

  it("아이콘 고르는 창을 연 사이 잠기면 아이콘을 바꾸지 않는다", async () => {
    const text = "---\nicon: 🌱\n---\n본문\n";
    server.notes.set(NOTE, text);
    await start();
    await openNote();
    await menu();
    await click(item("Change icon"));
    unheard(lock(NOTE));
    // 아이콘 빼기
    await click(document.querySelector<HTMLElement>(".icon-picker-head > button")!);
    expect(told()).toEqual(["Locked, so it cannot be changed: W/a.md"]);
    await pass(5000);
    expect(server.changes).toEqual([]);
    expect(view().state.doc.toString()).toContain("icon: 🌱");
  });

  it("잠긴 것을 들었는데 서버가 답하지 않으면, 아이콘을 바꾸지 않고 잠겼다고 알린다", async () => {
    const text = "---\nicon: 🌱\n---\n본문\n";
    server.notes.set(NOTE, text);
    await start();
    await openNote();
    await menu();
    await click(item("Change icon"));
    unheard(lock(NOTE));
    await act(async () => announce("change", { revs: ["r"], paths: [NOTE] }));
    await pass(1000);
    server.before = (path) => (path === "/api/v1/orgs/default/files/states" ? new Promise(() => undefined) : undefined);
    await click(document.querySelector<HTMLElement>(".icon-picker-head > button")!);
    await pass(3000);
    expect(told()).toEqual(["Locked, so it cannot be changed: W/a.md"]);
    expect(view().state.doc.toString()).toContain("icon: 🌱");
  });

  it.each([NOTE, "W.md"])("옮길 곳을 고르는 창을 연 사이 %s 가 잠긴 것을 들었어도, 고르면 옮기지 않고 잠겼다고 알린다", async (path) => {
    // jsdom 에 없다
    Element.prototype.scrollIntoView ??= () => undefined;
    await start();
    await openNote();
    await menu();
    await click(item("Move to another note"));
    unheard(lock(path));
    await act(async () => announce("change", { revs: ["r"], paths: [path] }));
    await pass(1000);
    expect(box.textContent).toMatch(/This note is locked|Locked by the note above/);
    const target = [...document.querySelectorAll<HTMLElement>(".palette li")].find((e) => e.textContent!.startsWith("W/b"))!;
    await act(async () => void target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })));
    await pass(500);
    expect(server.changes).toEqual([]);
    expect(told()).toEqual(["Locked, so it cannot be changed: W/a.md"]);
  });

  describe.each([
    ["트리 메뉴", menu, false],
    ["열린 노트의 트리 메뉴", menu, true],
    ["노트 메뉴", noteMenu, true],
  ])("%s 의 「잠그기」·「풀기」", (_, show, opened) => {
    const begin = async (on: boolean) => {
      if (on) server.notes.set(NOTE, setLocked("본문\n", true));
      await (opened ? start() : startClosed());
      if (opened) await openNote();
      await show();
      return item(on ? "Unlock" : "Lock");
    };

    /** 틀이 같아 글로는 가르지 못하는 두 노트 */
    const meeting = (who: string) => `---\nowner: 처음\n---\n# 면담 기록\n\n이름: ${who}\n\n## 요즘 하는 일\n\n## 어려운 점\n\n## 다음에 이야기할 것\n\n끝\n`;

    it.each([false, true])("아무 일이 없으면 그 노트만 바꾼다(풀기: %s)", async (on) => {
      await click(await begin(on));
      expect([server.notes.get(NOTE), server.notes.get("W/b.md")]).toEqual([setLocked("본문\n", !on), "다른 노트\n"]);
      expect(told()).toEqual([]);
    });

    for (const came of [false, true])
      it.each([false, true])(`옮겨졌으면 따라가지 않고 알린다(풀기: %s, 그 자리에 다른 노트: ${came})`, async (on) => {
        const at = await begin(on);
        unheard(move(NOTE, "W/c.md"));
        if (came) unheard((n) => void n.set(NOTE, setLocked("여기에 온 글\n", on)));
        await click(at);
        await pass(1000);
        expect(server.notes.get(NOTE)).toBe(came ? setLocked("여기에 온 글\n", on) : undefined);
        expect(server.notes.get("W/c.md")).toBe(setLocked("본문\n", on));
        expect([told(), server.changes]).toEqual([[CHANGED], []]);
      });

    for (const heard of [false, true])
      it.each([false, true])(`틀이 같은 다른 노트와 맞바뀌면 어느 것도 바꾸지 않고 알린다(풀기: %s, 알림을 들음: ${heard})`, async (on) => {
        const [mine, other] = [setLocked(meeting("민수"), on), setLocked(meeting("영희"), on)];
        server.notes.set(NOTE, mine).set("W/b.md", other);
        await (opened ? start() : startClosed());
        if (opened) await openNote();
        await show();
        const at = item(on ? "Unlock" : "Lock");
        server.notes.set(NOTE, other).set("W/b.md", mine);
        if (heard) {
          await act(async () => announce("change", { revs: ["r"], paths: [NOTE, "W/b.md"] }));
          await pass(1000);
        }
        await click(at);
        expect([server.notes.get(NOTE), server.notes.get("W/b.md")]).toEqual([other, mine]);
        expect([told(), server.changes]).toEqual([[CHANGED], []]);
      });

    it("메뉴를 연 사이 다른 곳에서 고쳐졌으면 알리고, 다시 하면 된다", async () => {
      const at = await begin(false);
      unheard((n) => void n.set(NOTE, "본문\n에이전트가 더한 줄\n"));
      await click(at);
      expect(told()).toEqual([CHANGED]);
      expect(server.changes).toEqual([]);
      await pass(1000);
      await show();
      await click(item("Lock"));
      expect(server.notes.get(NOTE)).toBe(setLocked("본문\n에이전트가 더한 줄\n", true));
    });

    it("서버가 답하지 않았으면 하지 않고 알린다", async () => {
      server.before = (path) => {
        if (path === "/api/v1/orgs/default/files/states") throw new TypeError("Failed to fetch");
      };
      const at = await begin(false);
      server.before = null;
      await click(at);
      expect(server.changes).toEqual([]);
      expect(told()).toEqual(["Could not check the note, so its lock was left as it was. Try again."]);
    });

    it("답이 늦으면 기다렸다가, 물은 때의 노트가 그대로일 때만 한다", async () => {
      server.before = async (path) => {
        if (path === "/api/v1/orgs/default/files/states") await new Promise((r) => setTimeout(r, 4000));
      };
      await click(await begin(false));
      expect(server.changes).toEqual([]);
      await pass(5000);
      expect(server.notes.get(NOTE)).toBe(setLocked("본문\n", true));
    });

    it("지워졌으면 잠긴 빈 노트를 만들지 않는다", async () => {
      const at = await begin(false);
      unheard((n) => void n.delete(NOTE));
      await click(at);
      expect(server.notes.has(NOTE)).toBe(false);
      expect(server.changes).toEqual([]);
    });

    it("메뉴를 열기 전에 지워진 것을 이 창이 몰랐어도 만들지 않는다", async () => {
      await (opened ? start() : startClosed());
      if (opened) await openNote();
      unheard((n) => void n.delete(NOTE));
      await show();
      await click(item("Lock"));
      expect([server.notes.has(NOTE), server.changes]).toEqual([false, []]);
    });
  });

  it("메뉴를 띄운 채 지워진 것을 들었어도 만들지 않는다", async () => {
    await startClosed();
    unheard((n) => void n.delete(NOTE));
    await menu();
    const at = item("Lock");
    await act(async () => announce("change", { revs: ["r"], paths: [NOTE] }));
    await pass(1000);
    expect(row("W/a")).toBeNull();
    await click(at);
    expect([server.notes.has(NOTE), server.changes]).toEqual([false, []]);
  });

  it("노트 없는 폴더를 잠그면 노트를 만든다", async () => {
    server.notes.set("W/f/c.md", "하위\n");
    await start();
    await menu("W/f");
    await click(item("Lock"));
    expect(server.notes.get("W/f.md")).toBe(setLocked("", true));
  });

  describe("저장을 기다린 뒤의 「잠그기」", () => {
    /** 친 글이 저장되는 동안 메뉴에서 잠그기를 누른다 */
    const lockWhileSaving = async (then: () => void) => {
      await start();
      await openNote();
      await type("친 글");
      server.before = async (path, method) => {
        if (path === "/api/v1/orgs/default/files/content" && method === "PUT") await new Promise((r) => setTimeout(r, 2000));
      };
      await menu();
      await click(item("Lock"));
      await pass(1800);
      then();
      server.before = null;
      await pass(3000);
    };

    it("이 창이 저장해 바뀐 것은 따라가 잠근다", async () => {
      await lockWhileSaving(() => undefined);
      expect(server.notes.get(NOTE)).toBe(setLocked("본문\n친 글", true));
      expect(told()).toEqual([]);
    });

    it("저장하지 못하면 잠그지 않고 알린다", async () => {
      await start();
      await openNote();
      await type("친 글");
      server.notes.set(NOTE, "다른 곳에서 고친 글\n");
      await menu();
      await click(item("Lock"));
      await pass(3000);
      expect(server.notes.get(NOTE)).toBe("다른 곳에서 고친 글\n");
      expect(told()).toContain('"a" has unsaved changes. Save it first.');
    });

    it("기다리는 사이 다른 노트가 그 자리에 오면 잠그지 않고 알린다", async () => {
      await lockWhileSaving(() => {
        server.notes.set("W/b.md", "본문\n친 글").set(NOTE, "다른 노트\n");
      });
      expect([server.notes.get(NOTE), server.notes.get("W/b.md")]).toEqual(["다른 노트\n", "본문\n친 글"]);
      expect(told()).toEqual([CHANGED]);
    });
  });

  it("잠긴 노트에 쓰던 글이 남아 화면이 서버를 따라가지 못했어도 띠와 메뉴에서 풀 수 있다", async () => {
    for (const how of ["띠", "메뉴"]) {
      server.notes.set(NOTE, "위\n\n가운데\n\n아래\n");
      await act(async () => root.render(<></>));
      await start();
      await openNote();
      await type("쓰던 글");
      server.notes.set(NOTE, "위 고침\n\n가운데\n\n아래\n");
      await lockElsewhere(true);
      expect(banner()).toBe(true);
      if (how === "띠") await click([...box.querySelectorAll("button")].find((b) => b.textContent === "Unlock")!);
      else {
        await menu();
        await click(item("Unlock"));
      }
      await pass(5000);
      expect(told()).not.toContain(CHANGED);
      expect(server.notes.get(NOTE)).toBe("위 고침\n\n가운데\n\n아래\n쓰던 글");
    }
  });

  it("하위가 잠긴 노트는 이름을 바꾸거나 옮기거나 지울 수 없다", async () => {
    server.notes.set("W/a/하위.md", setLocked("하위\n", true));
    await start();
    await menu();
    const off = (label: string) => item(label)!.getAttribute("aria-disabled") === "true";
    expect(["Rename", "Move to another note", "Delete", "New child note", "Change icon"].map(off)).toEqual([true, true, true, false, false]);
  });

  it("트리의 「+」 는 그사이 잠긴 노트 아래에 만들지 않고 알린다", async () => {
    await start();
    unheard(lock(NOTE));
    await click(row("W/a").querySelector<HTMLElement>(".tree-add")!);
    expect(server.changes).toEqual([]);
    expect(told()).toEqual([`Locked, so it cannot be changed: ${NOTE}`]);
  });

  it("이름 바꾸기의 「되돌리기」 는 그사이 잠긴 노트를 옮기지 않고 알린다", async () => {
    await start();
    await menu();
    await click(item("Rename"));
    const input = box.querySelector<HTMLInputElement>(".tree-rename input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "새이름");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await pass(1000);
    expect(server.changes).toEqual([`POST /api/v1/orgs/default/files/move ${NOTE}`]);
    unheard(lock("W/새이름.md"));
    await click(toastButton("Undo")!);
    expect(server.changes).toEqual([`POST /api/v1/orgs/default/files/move ${NOTE}`]);
    expect(told()).toContain("Locked, so it cannot be changed: W/새이름.md");
  });
});
