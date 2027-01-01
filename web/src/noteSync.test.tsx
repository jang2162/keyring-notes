// @vitest-environment jsdom
import { assertUnlocked, lockedBy, noteLocked, setFrontmatterField, setLocked } from "@keyring-notes/core";
import { act, createRef, type RefObject } from "react";
import { undo } from "@codemirror/commands";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./persist", () => ({ requestPersist: vi.fn(async () => null) }));

import { ApiError, type Doc } from "./api";
import { Editor, type EditorHandle } from "./Editor";
import { NoteRefresh } from "./noteRefresh";
import { NoteSync, type NoteSyncEnv } from "./noteSync";
import { docKeyOf, isDirty, isUnsaved, renameDoc, replaceDoc, setDraft, upsertDoc, type DocStore } from "./openDocs";
import { LinkResolver } from "./markdown";
import { acceptedIds, carries, named, rootId, settleItem, stack, type NamedItem, type OutboxItem } from "./outbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 에는 글자 자리를 재는 함수가 없다
const proto = Range.prototype as { getClientRects?: () => unknown };
const original = proto.getClientRects;
const roots: Root[] = [];
beforeEach(() => void (proto.getClientRects = () => []));
afterEach(() => {
  act(() => roots.splice(0).forEach((r) => r.unmount()));
  proto.getClientRects = original;
});

const h = (s: string) => `h:${s}`;
const offlineError = () => new TypeError("Failed to fetch");

/** 서버와, 이 브라우저의 창들이 함께 쓰는 대기열 */
function world(files: Record<string, string>) {
  const notes = new Map(Object.entries(files));
  const moves = new Map<string, string>();
  const box = new Map<string, OutboxItem>();
  const sent: string[] = [];
  const copied: string[] = [];
  const sending = new Set<string>();
  let ids = 0;
  const w = {
    notes,
    moves,
    box,
    /** 저장만, 읽기만 실패하게 한다 */
    down: { write: false, read: false },
    /** 다음 요청을 붙잡아 두고 그사이 할 일 */
    beforeRead: null as null | (() => void | Promise<void>),
    beforeWrite: null as null | (() => void | Promise<void>),
    copies: new Map<string, string>(),
    /** 사본의 이름에 쓰라고 준 시각 */
    copiedAt: [] as (string | undefined)[],
    api: {
      async read(path: string, _opts?: unknown): Promise<Doc> {
        const during = w.beforeRead;
        w.beforeRead = null;
        const content = notes.get(path);
        await during?.();
        if (w.down.read) {
          if (w.copies.has(path)) return { path, content: w.copies.get(path)!, hash: h(w.copies.get(path)!), cachedOffline: true };
          throw offlineError();
        }
        if (content === undefined) throw new ApiError(404, "doc_missing", "없음");
        return { path, content, hash: h(content) };
      },
      async write(path: string, content: string, baseHash: string | null, _opts?: unknown) {
        const during = w.beforeWrite;
        w.beforeWrite = null;
        await during?.();
        if (w.down.write) throw offlineError();
        const cur = notes.get(path);
        try {
          assertUnlocked({ path, text: { original: cur ?? null, before: cur ?? null, after: content } }, w.locked(), "person");
        } catch {
          throw new ApiError(403, "forbidden", "잠김", undefined, "locked");
        }
        if ((cur === undefined ? null : h(cur)) !== baseHash) throw new ApiError(409, "conflict", "충돌", cur === undefined ? undefined : h(cur));
        notes.set(path, content);
        return { hash: h(content) };
      },
      fileStates: async (paths: string[]) =>
        paths.map((path) => ({
          path,
          hash: notes.has(path) ? h(notes.get(path)!) : null,
          ...(moves.has(path) ? { movedTo: moves.get(path)! } : {}),
          ...(lockedBy(path, w.locked()) ? { locked: lockedBy(path, w.locked())! } : {}),
        })),
    },
    /** offline.ts 와 같은 규칙(outbox.ts)을 기억 속에 둔 것 */
    outbox: {
      async queue(next, copyPath) {
        const id = `q${++ids}`;
        const { item, aside } = stack(box.get(next.path), next, id, `t${ids}`, copyPath);
        if (aside) box.set(aside.path, aside);
        box.set(next.path, item);
        return id;
      },
      async done(gone, accepted) {
        const cur = box.get(gone.path);
        if (accepted) (accepted === "copied" ? copied : sent).push(...acceptedIds(cur, gone));
        const left = cur && settleItem(cur, gone, accepted === "copied" ? undefined : accepted);
        if (left) box.set(gone.path, left);
        else box.delete(gone.path);
      },
      async fate(path, id) {
        const cur = box.get(path);
        return cur && carries(named(cur), id) ? "queued" : sent.includes(id) ? "sent" : copied.includes(id) ? "copied" : "gone";
      },
      async alone(item, run) {
        const key = rootId(item);
        if (sending.has(key)) return null;
        sending.add(key);
        return run().finally(() => sending.delete(key));
      },
      async rename(from, to) {
        const item = box.get(from);
        if (!item || item.baseHash === null || box.has(to)) return false;
        box.delete(from);
        box.set(to, { ...item, path: to });
        return true;
      },
      pendingFor: async (path) => (box.has(path) ? named(box.get(path)!) : undefined),
      saveDoc: async (d) => void w.copies.set(d.path, d.content),
    } satisfies NoteSyncEnv["outbox"] as NoteSyncEnv["outbox"],
    locked: () => [...notes].filter(([p, text]) => noteLocked(p, text)).map(([p]) => p),
    /** 다른 곳에서 잠그거나 푼다 */
    lock: (path: string, on: boolean) => void notes.set(path, setLocked(notes.get(path) ?? "", on)),
    items: (): NamedItem[] => [...box.values()].map(named),
    /** 서버와 대기열 어디든 그 글이 있는가 */
    holds: (text: string) => [...notes.values(), ...[...box.values()].map((i) => i.content)].some((t) => t.includes(text)),
  };
  return w;
}
type World = ReturnType<typeof world>;

const resolver = new LinkResolver(
  ["W", "X"].map((dir) => ({ name: dir, path: dir, type: "dir" as const, children: [{ name: "그림.png", path: `${dir}/그림.png`, type: "file" as const }] })),
);

/** 노트들을 실제 저장소와 실제 에디터로 열어 둔 창 하나 */
async function screen(w: World, paths: string[], { local = false, panes = 1, live = false } = {}) {
  const el = document.body.appendChild(document.createElement("div"));
  const root = createRoot(el);
  roots.push(root);
  let docs: DocStore = {};
  /** 트리로 안 잠금 */
  let known = w.locked();
  const handles = new Map<number, RefObject<EditorHandle | null>[]>();
  const draw = () =>
    act(() =>
      root.render(
        Object.values(docs).map(({ doc }) => {
          if (!handles.has(doc.id))
            handles.set(
              doc.id,
              Array.from({ length: panes }, () => createRef<EditorHandle>()),
            );
          const refs = handles.get(doc.id)!;
          return refs.map((handle, i) => (
            // 칸은 노트가 바뀌어도 그대로다(에디터를 새로 만들지는 docKey 가 정한다)
            <div key={`${Object.keys(docs).indexOf(doc.path)}:${i}`} data-note={doc.path}>
              <Editor
                handle={handle}
                docKey={docKeyOf(doc)}
                initial={doc.draft}
                live={live}
                readOnly={lockedBy(doc.path, known) !== null}
                renderContext={() => ({ resolver: resolver, docPath: doc.path })}
                onChange={(text) => update((s) => setDraft(s, doc.path, text, docKeyOf(doc)))}
                onChanges={(changes) => refs.forEach((r, j) => j !== i && r.current?.applyChanges(changes, docs[doc.path].doc.draft))}
                onSave={() => undefined}
                linkCandidates={() => []}
              />
            </div>
          ));
        }),
      ),
    );
  const update = (change: (s: DocStore) => DocStore) => void (docs = change(docs));
  const s = {
    busy: new Set<string>(),
    toasts: [] as string[],
    lockOf: (path: string) => lockedBy(path, known),
    /** 트리를 다시 받는다 */
    tree: () => {
      known = w.locked();
      draw();
    },
    get docs() {
      return docs;
    },
    doc: (path: string) => docs[path]?.doc,
    view: (path: string, pane = 0) => EditorView.findFromDOM(el.querySelectorAll<HTMLElement>(`[data-note="${path}"] .cm-editor`)[pane])!,
    /** 커서 자리에 이어 친다 */
    typeOn: (view: EditorView, text: string) => {
      const { from, to } = view.state.selection.main;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.type" });
    },
    text: (path: string) => s.view(path).state.doc.toString(),
    /** 글 끝이나 after 뒤에 친다 */
    type: (path: string, text: string, after?: string) => {
      const view = s.view(path);
      const at = after === undefined ? view.state.doc.length : view.state.doc.toString().indexOf(after) + after.length;
      view.dispatch({ changes: { from: at, insert: text }, userEvent: "input.type" });
    },
    open: async (path: string) => {
      const item = await w.outbox.pendingFor(path);
      const d = item
        ? { path, content: item.content, hash: item.baseHash ?? "", unsent: { id: item.id, base: item.baseContent ?? null } }
        : { ...(await w.api.read(path)), unsent: undefined };
      w.copies.set(path, w.notes.get(path) ?? "");
      update((x) => upsertDoc(x, { path, saved: d.content, draft: d.content, hash: d.hash, unsent: d.unsent, generated: false }));
      draw();
    },
    sync: null as unknown as NoteSync,
    refresh: null as unknown as NoteRefresh,
    lock: (path: string, on: boolean, base: () => string | null | undefined) => s.sync.rewrite(path, (text) => setLocked(text, on), base),
    /** 서버의 지금 노트를 보고 잠그거나 푼다 */
    setLock: (path: string, on: boolean) => {
      const seen = w.notes.get(path);
      return s.lock(path, on, () => (seen === undefined ? null : h(seen)));
    },
    /** 대기열을 모두 보낸다 */
    flush: async () => {
      const out = [];
      for (const i of w.items()) out.push(await s.sync.send(i));
      await s.refresh.refresh(null);
      return out;
    },
    /** 화면의 글과 저장소의 글이 같아야 한다 */
    check: () => {
      for (const { doc } of Object.values(docs)) expect(s.text(doc.path)).toBe(doc.draft);
    },
  };
  const env: NoteSyncEnv = {
    local,
    docs: () => docs,
    update,
    editors: (p) => {
      const d = docs[p]?.doc;
      return d ? handles.get(d.id)!.flatMap((r) => (r.current?.docKey === docKeyOf(d) ? [r.current] : [])) : [];
    },
    remapPosition: () => undefined,
    viewingRevision: () => false,
    busy: (p) => s.busy.has(p),
    renaming: () => false,
    open: () => Object.keys(docs),
    api: w.api,
    outbox: w.outbox,
    lockOf: s.lockOf,
    locksChanged: () => s.tree(),
    copyPath: (p, _, at) => (w.copiedAt.push(at), p.replace(".md", " (사본).md")),
    errorText: String,
    replace: (path, d) => {
      update((x) => replaceDoc(x, { path, draft: d.saved, generated: false, ...d }));
      draw();
    },
    afterMove: async (from, to, content, hash) => {
      await w.outbox.rename(from, to);
      update((x) => renameDoc(x, from, to));
      draw();
      if (content === null || hash === null || !s.sync.moved(to, content, hash)) void s.refresh.refresh([to]);
    },
    saved: () => undefined,
    merged: () => void s.toasts.push("merged"),
    conflicted: () => void s.toasts.push("conflict"),
    failed: (_p, _message, { locked }) => {
      s.toasts.push(locked ? "locked" : "failed");
      if (locked) s.tree();
    },
    queueChanged: () => undefined,
    missing: (path, movedTo) => void s.toasts.push(`missing ${path} ${movedTo ?? ""}`.trim()),
  };
  s.sync = new NoteSync(() => env);
  s.refresh = new NoteRefresh(() => s.sync.refreshDeps());
  for (const p of paths) await s.open(p);
  return s;
}

const A = "W/a.md";

describe("다른 곳에서 바뀐 글을 화면에 넣기", () => {
  it("저장소와 에디터가 함께 바뀌어, 이어 친 글이 남의 글을 지우지 않고 저장된다", async () => {
    const w = world({ [A]: "위\n아래" });
    const s = await screen(w, [A]);
    w.notes.set(A, "위\n에이전트\n아래");
    await s.refresh.refresh([A]);
    expect(s.text(A)).toBe("위\n에이전트\n아래");
    s.type(A, "!");
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위\n에이전트\n아래!");
    s.check();
  });

  it("저장이 충돌하면 합친 글을 저장하고, 저장하는 사이 친 글까지 에디터에 남는다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    w.notes.set(A, "에이전트\n위\n가운데\n아래");
    s.type(A, " 하나");
    w.beforeWrite = () => s.type(A, " 둘");
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("에이전트\n위\n가운데\n아래 하나");
    expect(s.text(A)).toBe("에이전트\n위\n가운데\n아래 하나 둘");
    expect(isDirty(s.docs[A])).toBe(true);
    s.check();
  });

  it("읽는 사이 저장이 대기열로 갔으면 그 글을 덮지 않는다. 다음 저장이 성공하면 두 글이 모두 서버에 있다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    w.notes.set(A, "위 에이전트1\n가운데\n아래");
    w.beforeRead = async () => {
      w.down.write = true;
      s.type(A, "\n사람글하나");
      await s.sync.save(A);
      w.down.write = false;
    };
    await s.refresh.refresh([A]);
    expect(s.text(A)).toContain("사람글하나");
    expect(s.docs[A].save.kind).toBe("queued");
    s.type(A, "\n사람글둘");
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 에이전트1\n가운데\n아래\n사람글하나\n사람글둘");
    expect(w.items()).toEqual([]);
    s.check();
  });

  it("본문 읽기만 실패하면 옛 사본을 넣지 않는다", async () => {
    const w = world({ [A]: "처음" });
    const s = await screen(w, [A]);
    s.type(A, " 저장한 글");
    await s.sync.save(A);
    w.copies.set(A, "처음");
    w.notes.set(A, "처음 저장한 글 에이전트");
    w.down.read = true;
    await s.refresh.refresh([A]);
    s.refresh.stop();
    expect(s.text(A)).toBe("처음 저장한 글");
    expect(s.doc(A).cachedOffline).toBeFalsy();
  });
});

describe("대기열에 든 글", () => {
  const queued = async (files: Record<string, string> = { [A]: "위\n가운데\n아래" }) => {
    const w = world(files);
    const s = await screen(w, [A]);
    w.down.write = true;
    s.type(A, "\n대기한 글");
    await s.sync.save(A);
    w.down.write = false;
    return { w, s };
  };

  it("대기한 노트를 더 쳐서 저장하면 대기한 글을 남이 지운 것으로 읽지 않는다", async () => {
    const { w, s } = await queued();
    w.notes.set(A, "위 에이전트\n가운데\n아래");
    for (const t of [" 하나", " 둘"]) {
      s.type(A, t);
      expect(await s.sync.save(A)).toBe(true);
    }
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래\n대기한 글 하나 둘");
    expect(w.items()).toEqual([]);
    s.check();
  });

  it("기준 글이 없는 옛 대기분은 합치지 않고 충돌로 둔다", async () => {
    const w = world({ [A]: "위 에이전트\n가운데\n아래" });
    w.box.set(A, { path: A, content: "위\n가운데\n아래\n대기한 글", baseHash: h("위\n가운데\n아래"), queuedAt: "t" });
    const s = await screen(w, [A]);
    s.type(A, " 더");
    expect(await s.sync.save(A)).toBe(false);
    expect(s.docs[A].conflict?.currentHash).toBe(h("위 에이전트\n가운데\n아래"));
    expect(s.text(A)).toContain("대기한 글 더");
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래");
    expect(w.items()).toHaveLength(1);
  });

  it("보내는 동안 더 친 글은 남고, 다음 저장이 충돌 없이 이어진다", async () => {
    const { w, s } = await queued();
    w.beforeWrite = () => s.type(A, " 더");
    expect(await s.flush()).toEqual([{ kind: "sent" }]);
    expect(isUnsaved(s.docs[A])).toBe(true);
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위\n가운데\n아래\n대기한 글 더");
    expect(s.toasts).toEqual([]);
    s.check();
  });

  it("보내는 동안 부른 저장은 보낸 뒤에 이어서 한다", async () => {
    const { w, s } = await queued();
    w.beforeWrite = async () => {
      s.type(A, " 더");
      expect(await s.sync.save(A)).toBe(false);
    };
    await s.sync.send(w.items()[0]);
    await vi.waitFor(() => expect(w.notes.get(A)).toBe("위\n가운데\n아래\n대기한 글 더"));
    expect(s.toasts).toEqual([]);
  });

  it("두 번 이어 대기열에 넣어도 서버가 준 글이 기준으로 남아, 다음 저장이 충돌 없이 합쳐진다", async () => {
    const { w, s } = await queued();
    w.down.write = true;
    s.type(A, " 하나");
    await s.sync.save(A);
    w.down.write = false;
    expect(w.items()).toMatchObject([{ baseContent: "위\n가운데\n아래" }]);
    w.notes.set(A, "위 에이전트\n가운데\n아래");
    s.type(A, " 둘");
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래\n대기한 글 하나 둘");
    expect(s.toasts).toEqual(["merged"]);
  });

  it("옛 판의 창이 대기분의 글만 바꿔치면, 이 창의 글은 저장 안 한 글로 남아 다시 저장된다", async () => {
    const { w, s } = await queued();
    w.box.set(A, { ...w.box.get(A)!, content: "위 옛 판의 글\n가운데\n아래" });
    expect(await s.flush()).toEqual([{ kind: "sent" }]);
    expect(w.notes.get(A)).toBe("위 옛 판의 글\n가운데\n아래");
    expect(s.text(A)).toContain("대기한 글");
    expect(isDirty(s.docs[A])).toBe(true);
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 옛 판의 글\n가운데\n아래\n대기한 글");
    s.check();
  });

  it("보내다 합쳐지면 화면도 합친 글이 된다", async () => {
    const { w, s } = await queued();
    w.notes.set(A, "에이전트\n위\n가운데\n아래");
    expect(await s.flush()).toEqual([{ kind: "merged" }]);
    expect(s.text(A)).toBe("에이전트\n위\n가운데\n아래\n대기한 글");
    expect(isUnsaved(s.docs[A])).toBe(false);
    s.check();
  });

  it("합칠 수 없으면 사본으로 남기고 화면은 서버의 글이 된다. 더 친 글이 있으면 그 글을 지킨다", async () => {
    const one = await queued();
    one.w.notes.set(A, "위\n가운데\n아래\n에이전트");
    expect(await one.s.flush()).toEqual([{ kind: "copied", copy: "W/a (사본).md" }]);
    expect(one.w.notes.get("W/a (사본).md")).toContain("대기한 글");
    expect(one.s.text(A)).toBe("위\n가운데\n아래\n에이전트");
    const two = await queued();
    two.w.notes.set(A, "위\n가운데\n아래\n에이전트");
    two.s.type(A, " 더 친 글");
    await two.s.flush();
    expect(two.s.text(A)).toContain("대기한 글 더 친 글");
    expect(isDirty(two.s.docs[A])).toBe(true);
    expect(two.s.doc(A).saved).toBe("위\n가운데\n아래");
    two.s.check();
  });

  it("서버가 받았는데 응답만 잃었어도 같은 글을 두 번 넣지 않는다", async () => {
    const { w, s } = await queued();
    // 서버는 저장하며 앞머리에 수정 시각을 적는다
    const stamp = "---\nedited: 2026-12-20T00:00:00Z\n---\n";
    w.notes.set(A, `${stamp}위\n가운데\n아래\n대기한 글`);
    s.type(A, " 더");
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe(`${stamp}위\n가운데\n아래\n대기한 글 더`);
    expect(w.items()).toEqual([]);
  });

  it("사본을 만든 응답만 잃었으면 다시 보낼 때 그 사본을 쓴다. 사본이 둘이 되지 않는다", async () => {
    const { w, s } = await queued();
    w.notes.set(A, "위\n가운데\n아래 에이전트");
    const write = w.api.write;
    w.api.write = async (...args) => {
      const done = await write(...args);
      if (args[0] === A) return done;
      w.api.write = write;
      throw offlineError();
    };
    await expect(s.flush()).rejects.toThrow();
    expect(w.items()).toHaveLength(1);
    expect(await s.flush()).toEqual([{ kind: "copied", copy: "W/a (사본).md" }]);
    expect([...w.notes.keys()]).toEqual([A, "W/a (사본).md"]);
    expect(w.items()).toEqual([]);
  });

  it("보내는 요청에는 모두 시간 제한을 둔다. 다시 보내도 사본의 이름이 같게 넣은 때를 쓴다", async () => {
    const { w, s } = await queued();
    w.notes.set(A, "위\n가운데\n아래 에이전트");
    const calls: unknown[] = [];
    const { read, write } = w.api;
    w.api.read = async (path: string, opts?: unknown) => (calls.push(opts), read(path));
    w.api.write = async (path: string, content: string, base: string | null, opts?: unknown) => (calls.push(opts), write(path, content, base));
    const item = w.items()[0];
    await s.sync.send(item);
    const limited = calls.slice(0, 3);
    expect(limited).toHaveLength(3);
    for (const opts of limited) expect((opts as { limit?: number }).limit).toBe(21_000);
    expect(w.copiedAt).toEqual([item.queuedAt]);
  });

  it("기준을 모르는 옛 대기분도 서버에 이미 있는 글이면 사본을 만들지 않는다", async () => {
    const text = "위\n대기한 글";
    const w = world({ [A]: `---\nedited: 2026-12-20T00:00:00Z\n---\n${text}` });
    w.box.set(A, { path: A, content: text, baseHash: h("위"), queuedAt: "t" });
    const s = await screen(w, [A]);
    expect(await s.flush()).toEqual([{ kind: "merged" }]);
    expect([...w.notes.keys()]).toEqual([A]);
    expect(w.items()).toEqual([]);
  });

  it("어떻게 됐는지 모르는 대기분이 서버의 글과 수정 시각만 다르면 받은 것으로 본다", async () => {
    const { w, s } = await queued();
    w.box.clear();
    w.notes.set(A, "---\nedited: 2026-12-20T00:00:00Z\n---\n위\n가운데\n아래\n대기한 글");
    await s.refresh.refresh([A]);
    expect(isUnsaved(s.docs[A])).toBe(false);
    expect(s.text(A)).toBe(w.notes.get(A));
  });

  it("합치는 중에 연결이 끊겨도 충돌로 멈추지 않고 대기열에 넣는다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    w.notes.set(A, "위 에이전트\n가운데\n아래");
    w.down.read = true;
    s.type(A, "\n사람");
    expect(await s.sync.save(A)).toBe(true);
    expect(s.docs[A].conflict).toBeNull();
    expect(w.items()).toMatchObject([{ content: "위\n가운데\n아래\n사람", baseContent: "위\n가운데\n아래" }]);
    w.down.read = false;
    await s.flush();
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래\n사람");
  });

  it("합친 글을 저장하는 사이 또 바뀌면 다시 합친다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    w.notes.set(A, "위 에이전트\n가운데\n아래");
    s.type(A, "\n사람");
    // 첫 저장은 409, 읽은 뒤 합친 글을 쓰기 직전에 에이전트가 또 고친다
    w.beforeWrite = () => void (w.beforeRead = () => void (w.beforeWrite = () => void w.notes.set(A, "위 에이전트2\n가운데\n아래")));
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 에이전트2\n가운데\n아래\n사람");
  });
});

describe("같은 노트를 두 창에서", () => {
  const two = async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    return { w, a: await screen(w, [A]), b: await screen(w, [A]) };
  };

  it("마지막 속성을 고치는 동안 다른 곳에서 저장돼도 충돌로 두지 않는다", async () => {
    const at = (status: string, edited: string, body: string) => `---\nstatus: ${status}\n${edited}---\n${body}`;
    const w = world({ [A]: at("초안", "", "위\n아래") });
    const s = await screen(w, [A]);
    for (const [from, edited] of [
      ["초안", "edited: 2026-12-20T01:00:00Z\n"],
      ["초안 끝", "edited: 2026-12-20T02:00:00Z\n"],
    ]) {
      s.type(A, " 끝", `status: ${from}`);
      const body = `위\n아래 ${edited.slice(8, 27)}`;
      w.notes.set(A, at(from, edited, body));
      expect(await s.sync.save(A)).toBe(true);
      expect(s.text(A)).toBe(at(`${from} 끝`, edited, body));
      expect(w.notes.get(A)).toBe(s.text(A));
      expect(isDirty(s.docs[A])).toBe(false);
    }
    s.check();
  });

  it("다른 창의 저장이 성공해도 이 창의 대기분을 지우지 않는다", async () => {
    const { w, a, b } = await two();
    w.down.write = true;
    a.type(A, "\n첫 창");
    await a.sync.save(A);
    w.down.write = false;
    b.type(A, " 둘째 창", "위");
    expect(await b.sync.save(A)).toBe(true);
    expect(w.items()).toHaveLength(1);
    await b.flush();
    await a.refresh.refresh(null);
    expect(w.notes.get(A)).toBe("위 둘째 창\n가운데\n아래\n첫 창");
    for (const s of [a, b]) {
      expect(s.text(A)).toBe(w.notes.get(A));
      expect(isUnsaved(s.docs[A])).toBe(false);
      s.check();
    }
  });

  it("두 창이 모두 오프라인에서 고치면 대기열에서 합친다", async () => {
    const { w, a, b } = await two();
    w.down.write = true;
    a.type(A, "\n첫 창");
    await a.sync.save(A);
    b.type(A, " 둘째 창", "위");
    await b.sync.save(A);
    a.type(A, " 더");
    await a.sync.save(A);
    w.down.write = false;
    await a.flush();
    await b.refresh.refresh(null);
    expect(w.notes.get(A)).toBe("위 둘째 창\n가운데\n아래\n첫 창 더");
    expect([a.text(A), b.text(A)]).toEqual([w.notes.get(A), w.notes.get(A)]);
  });

  it("같은 곳을 다르게 고쳤으면 먼저 넣은 글도 사본으로 남는다", async () => {
    const { w, a, b } = await two();
    w.down.write = true;
    a.type(A, " 첫 창");
    await a.sync.save(A);
    b.type(A, " 둘째 창");
    await b.sync.save(A);
    w.down.write = false;
    await b.flush();
    expect([...w.notes.values()].sort()).toEqual(["위\n가운데\n아래 둘째 창", "위\n가운데\n아래 첫 창"].sort());
    await a.refresh.refresh(null);
    expect(a.text(A)).toContain("첫 창");
  });

  it("두 창이 같은 대기분을 함께 보내도 사본은 하나고, 두 창 모두 서버의 글이 된다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    w.box.set(A, { path: A, content: "위\n가운데\n아래 대기", baseHash: h("위\n가운데\n아래"), baseContent: "위\n가운데\n아래", queuedAt: "t", id: "q" });
    const [a, b] = [await screen(w, [A]), await screen(w, [A])];
    w.notes.set(A, "위\n가운데\n아래 에이전트");
    await Promise.all([a.flush(), b.flush()]);
    for (const s of [a, b]) await s.refresh.refresh(null);
    expect([...w.notes.values()].filter((t) => t.includes("대기"))).toHaveLength(1);
    for (const s of [a, b]) {
      expect(s.text(A)).toBe("위\n가운데\n아래 에이전트");
      expect(isUnsaved(s.docs[A])).toBe(false);
      s.check();
    }
  });

  it("이 창이 보낸 대기분이 사본이 되면 다시 읽기를 기다리지 않고 서버의 글이 된다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    w.down.write = true;
    s.type(A, " 대기");
    await s.sync.save(A);
    w.down.write = false;
    w.notes.set(A, "위\n가운데\n아래 에이전트");
    expect(await s.sync.send(named(w.items()[0]))).toMatchObject({ kind: "copied" });
    expect(s.text(A)).toBe("위\n가운데\n아래 에이전트");
    expect(isUnsaved(s.docs[A])).toBe(false);
  });

  it("다른 창이 사본으로 남긴 글 위에 더 친 글이 있으면 모두 저장 안 한 글로 남는다", async () => {
    const { w, a, b } = await two();
    w.down.write = true;
    a.type(A, " 대기");
    await a.sync.save(A);
    w.down.write = false;
    a.type(A, " 더");
    w.notes.set(A, "위\n가운데\n아래 에이전트");
    await b.flush();
    await a.refresh.refresh(null);
    expect(a.text(A)).toBe("위\n가운데\n아래 대기 더");
    expect(isDirty(a.docs[A])).toBe(true);
    expect(a.doc(A).saved).toBe("위\n가운데\n아래");
  });

  it("다른 창이 보낸 글 위에 더 친 글은 그 글을 기준으로 합친다", async () => {
    const { w, a, b } = await two();
    w.down.write = true;
    a.type(A, "\n첫 창");
    await a.sync.save(A);
    w.down.write = false;
    await b.flush();
    w.notes.set(A, w.notes.get(A)!.replace("위", "위 에이전트"));
    a.type(A, " 더");
    expect(await a.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래\n첫 창 더");
    expect(a.toasts).toEqual(["merged"]);
  });
});

describe("옮겨 간 자리의 쓰던 글", () => {
  const P = "W/p.md";
  const Q = "W/q.md";
  const setup = async (type: string[]) => {
    const w = world({ [P]: "P 글", [Q]: "Q 글" });
    const s = await screen(w, [P, Q]);
    for (const p of type) s.type(p, " 쓰던 글");
    // 다른 곳에서 Q 를 지우고 P 를 Q 로 옮겼다
    w.notes.delete(P);
    w.notes.set(Q, "P 글");
    w.moves.set(P, Q);
    return { w, s };
  };

  it("옮겨 온 노트가 쓰던 글을 덮지 않고, 다음 저장이 충돌로 간다", async () => {
    const { w, s } = await setup([Q]);
    expect(await s.sync.save(Q)).toBe(false);
    await s.refresh.refresh(null);
    expect(Object.keys(s.docs)).toEqual([Q]);
    expect(s.text(Q)).toBe("Q 글 쓰던 글");
    expect(w.notes.get(Q)).toBe("P 글");
  });

  it("양쪽에 쓰던 글이 있으면 따라가지 않고, 그 자리를 서버의 글로 정리하면 따라간다", async () => {
    const { s } = await setup([P, Q]);
    await s.refresh.refresh(null);
    expect([s.text(P), s.text(Q)]).toEqual(["P 글 쓰던 글", "Q 글 쓰던 글"]);
    expect(s.docs[P].conflict?.movedTo).toBe(Q);
    expect(s.toasts).toEqual([`missing ${P} ${Q}`]);
    expect(await s.sync.takeServer(Q)).toBe(true);
    await s.refresh.refresh([P]);
    expect(Object.keys(s.docs)).toEqual([Q]);
    expect(s.text(Q)).toBe("P 글 쓰던 글");
    s.check();
    expect(await s.sync.save(Q)).toBe(true);
  });

  it("쓰던 글이 옮겨 오면 그 자리의 옛 에디터가 그 글을 되덮지 않는다", async () => {
    const { w, s } = await setup([P]);
    await s.refresh.refresh(null);
    s.check();
    s.type(Q, "!");
    await s.sync.save(Q);
    expect(w.notes.get(Q)).toBe("P 글 쓰던 글!");
  });

  it("대기열에 든 글도 새 자리를 따라가 그리로 보낸다", async () => {
    const w = world({ [P]: "P 글" });
    const s = await screen(w, [P]);
    w.down.write = true;
    s.type(P, "\n대기");
    await s.sync.save(P);
    w.down.write = false;
    w.notes.delete(P);
    w.notes.set(Q, "P 글");
    w.moves.set(P, Q);
    await s.refresh.refresh(null);
    expect(await s.flush()).toEqual([{ kind: "sent" }]);
    expect([...w.notes]).toEqual([[Q, "P 글\n대기"]]);
  });
});

describe("옮겨진 노트의 에디터", () => {
  const B = "X/b.md";
  const C = "W/c.md";
  const text = "위\n가운데\n아래";
  const stamp = "---\nedited: 2026-12-20T00:00:00Z\n---\n";
  /** 다른 곳에서 A 를 B 로 옮겼다 */
  const move = (w: World, content = stamp + text) => {
    w.notes.delete(A);
    w.notes.set(B, content);
    w.moves.set(A, B);
  };
  const setup = async (opts?: Parameters<typeof screen>[2]) => {
    const w = world({ [A]: text });
    const s = await screen(w, [A], opts);
    const view = s.view(A);
    view.dispatch({ selection: { anchor: text.indexOf("\n아래") } });
    return { w, s, view };
  };

  it("치는 중에 옮겨도 이어 친 글이 같은 자리에 있고, 되돌리기가 된다", async () => {
    const { w, s, view } = await setup();
    s.typeOn(view, " 앞");
    move(w);
    await s.refresh.refresh(null);
    expect(s.view(B)).toBe(view);
    s.typeOn(view, "뒤");
    expect(await s.sync.save(B)).toBe(true);
    s.typeOn(view, "끝");
    expect(await s.sync.save(B)).toBe(true);
    expect(w.notes.get(B)).toBe(`${stamp}위\n가운데 앞뒤끝\n아래`);
    expect([...w.notes.keys()]).toEqual([B]);
    expect(s.toasts).toEqual(["merged"]);
    while (undo(view));
    expect(s.text(B)).toBe(stamp + text);
    s.check();
  });

  it("쓰던 글이 없을 때도 커서가 같은 글에 남는다", async () => {
    const { w, s, view } = await setup();
    move(w);
    await s.refresh.refresh(null);
    s.typeOn(view, "!");
    expect(s.text(B)).toBe(`${stamp}위\n가운데!\n아래`);
    s.check();
  });

  it("이 창에서 옮기면 응답에 든 글을 넣고, 응답을 기다리는 동안 친 글은 남긴다", async () => {
    const { w, s, view } = await setup();
    move(w);
    await s.sync["env"].afterMove(A, B, stamp + text, h(stamp + text));
    expect(s.text(B)).toBe(stamp + text);
    s.typeOn(view, "!");
    const later = stamp.replace("20T", "21T");
    w.notes.set(C, later + text);
    w.notes.delete(B);
    await s.sync["env"].afterMove(B, C, later + text, h(later + text));
    expect(s.text(C)).toBe(`${stamp}위\n가운데!\n아래`);
    expect(await s.sync.save(C)).toBe(true);
    expect(w.notes.get(C)).toBe(`${later}위\n가운데!\n아래`);
    expect(s.text(C)).toBe(`${later}위\n가운데!\n아래`);
  });

  it("응답이 왔을 때 글을 넣을 수 없으면(조합 중) 나중에 넣는다", async () => {
    const { w, s } = await setup();
    move(w);
    s.busy.add(B);
    await s.sync["env"].afterMove(A, B, stamp + text, h(stamp + text));
    await s.refresh.refresh(null);
    expect(s.text(B)).toBe(text);
    s.busy.delete(B);
    await vi.waitFor(() => expect(s.text(B)).toBe(stamp + text), 3000);
    s.refresh.stop();
  });

  it("두 칸에 연 노트는 두 칸 모두 이어 쓴다", async () => {
    const { w, s, view } = await setup({ panes: 2 });
    const other = s.view(A, 1);
    other.dispatch({ selection: { anchor: text.length } });
    s.typeOn(view, " 앞");
    move(w);
    await s.refresh.refresh(null);
    expect([s.view(B, 0), s.view(B, 1)]).toEqual([view, other]);
    s.typeOn(other, "!");
    s.typeOn(view, "뒤");
    expect(await s.sync.save(B)).toBe(true);
    expect(w.notes.get(B)).toBe(`${stamp}위\n가운데 앞뒤\n아래!`);
    expect(other.state.doc.toString()).toBe(s.text(B));
  });

  it("치고 있던 표 칸이 열린 채로 남는다", async () => {
    const table = "위\n\n| 가 | 나 |\n| --- | --- |\n| 칸 | 둘 |\n";
    const w = world({ [A]: table });
    const s = await screen(w, [A], { live: true });
    const view = s.view(A);
    act(() => view.dispatch({ selection: { anchor: table.indexOf("칸") + 1 } }));
    act(() => view.focus());
    const cell = () => view.dom.querySelector<HTMLElement>(".cm-lp-cell-editing .cm-editor");
    await vi.waitFor(() => expect(cell()).not.toBeNull());
    const inner = EditorView.findFromDOM(cell()!)!;
    s.typeOn(inner, "앞");
    move(w, stamp + table);
    await act(() => s.refresh.refresh(null));
    expect(EditorView.findFromDOM(cell()!)).toBe(inner);
    s.typeOn(inner, "뒤");
    await act(() => s.sync.save(B));
    expect(w.notes.get(B)).toBe(stamp + table.replace("칸", inner.state.doc.toString()));
    expect(inner.state.doc.toString()).toContain("앞뒤");
  });

  it("상대 그림은 새 자리를 기준으로 다시 그린다", async () => {
    const image = "위\n\n글 ![그림](그림.png) 글\n";
    const w = world({ [A]: image });
    const s = await screen(w, [A], { live: true });
    const src = () =>
      decodeURIComponent(
        s
          .view(s.doc(A) ? A : B)
          .dom.querySelector(".cm-lp-inline-img")
          ?.getAttribute("src") ?? "",
      );
    expect(src()).toContain("W/그림.png");
    move(w, image);
    await s.refresh.refresh(null);
    expect(src()).toContain("X/그림.png");
  });

  it("표 칸의 상대 그림도 새 자리를 기준으로 다시 그린다", async () => {
    const table = "위\n\n| 가 |\n| --- |\n| ![그림](그림.png) |\n";
    const w = world({ [A]: table });
    const s = await screen(w, [A], { live: true });
    const view = s.view(A);
    const src = () => decodeURIComponent(view.dom.querySelector(".cm-lp-table img")?.getAttribute("src") ?? "");
    expect(src()).toContain("W/그림.png");
    move(w, table);
    await s.refresh.refresh(null);
    expect(s.view(B)).toBe(view);
    expect(src()).toContain("X/그림.png");
  });

  it("같은 노트면 몇 번을 고쳐 와도 커서가 같은 글에 남는다", async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `a 줄 ${i + 1}`);
    const w = world({ [A]: lines.join("\n") });
    const s = await screen(w, [A]);
    const view = s.view(A);
    view.dispatch({ selection: { anchor: view.state.doc.line(30).to } });
    for (let i = 1; i <= 5; i++) {
      w.notes.set(A, [`새 줄 ${i}`, ...w.notes.get(A)!.split("\n")].join("\n"));
      await s.refresh.refresh(null);
    }
    expect(s.view(A)).toBe(view);
    s.typeOn(view, " 이어친말");
    expect(s.text(A).split("\n")[34]).toBe("a 줄 30 이어친말");
  });

  describe("거의 다 다시 쓰였지만 치던 줄이 남은 노트는 이어 쓴다", () => {
    const before = `${Array.from({ length: 20 }, (_, i) => `산에 오르며 본 나무 ${i}`).join("\n\n")}\n\n끝줄:\n`;
    const after = `${Array.from({ length: 20 }, (_, i) => `Paragraph ${i} rewritten by the agent`).join("\n\n")}\n\n끝줄:\n`;
    const typed = after.replace("끝줄:", "끝줄:첫말이어친말");
    const start = async () => {
      const w = world({ [A]: before });
      const s = await screen(w, [A]);
      const view = s.view(A);
      view.dispatch({ selection: { anchor: before.indexOf("끝줄:") + 3 } });
      return { w, s, view };
    };
    type Run = (o: Awaited<ReturnType<typeof start>>) => Promise<unknown>;
    it.each<[string, Run]>([
      [
        "저장이 합쳐질 때",
        async ({ w, s, view }) => {
          s.typeOn(view, "첫말");
          w.notes.set(A, after);
          await s.sync.save(A);
        },
      ],
      [
        "대기분을 보낼 때",
        async ({ w, s, view }) => {
          w.down.write = true;
          s.typeOn(view, "첫말");
          await s.sync.save(A);
          w.down.write = false;
          w.notes.set(A, after);
          await s.flush();
        },
      ],
      [
        "서버의 글로 바꾸는 사이 쳤을 때",
        async ({ w, s, view }) => {
          w.notes.set(A, after);
          w.beforeRead = () => s.typeOn(view, "첫말");
          await s.sync.takeServer(A);
        },
      ],
    ])("%s", async (_, run) => {
      const o = await start();
      await run(o);
      expect(o.s.view(A)).toBe(o.view);
      o.s.typeOn(o.view, "이어친말");
      expect(o.s.text(A)).toBe(typed);
      await o.s.sync.save(A);
      expect(o.w.notes.get(A)).toBe(typed);
      o.s.check();
    });
  });

  it("같은 자리에 온 다른 노트에는 앞 노트의 실행 취소 기록이 섞이지 않는다", async () => {
    const w = world({ [A]: text, [C]: "다른 노트" });
    const s = await screen(w, [A]);
    s.view(A).dispatch({ changes: { from: 0, to: 2 }, userEvent: "delete" });
    expect(await s.sync.save(A)).toBe(true);
    w.notes.set(A, "다른 노트");
    await s.refresh.refresh(null);
    expect(s.text(A)).toBe("다른 노트");
    undo(s.view(A));
    expect(s.text(A)).toBe("다른 노트");
    s.check();
  });
});

describe("충돌을 정리하며 그 자리에 온 다른 노트를 받으면", () => {
  const MINE = "# 주간 회의\n\n배포는 금요일로 미룬다\n비밀글";
  const OTHER = "# 된장찌개\n\n멸치로 국물을 내고 두부를 넣는다";
  const setup = async () => {
    const w = world({ [A]: MINE });
    const s = await screen(w, [A]);
    const at = MINE.indexOf("비밀글");
    s.view(A).dispatch({ changes: { from: at, to: at + 3 }, userEvent: "delete" });
    expect(await s.sync.save(A)).toBe(true);
    s.type(A, "쓰던 글");
    w.notes.set(A, OTHER);
    expect(await s.sync.save(A)).toBe(false);
    return { w, s };
  };
  it.each([
    ["서버의 글로 바꾸기", (s: Awaited<ReturnType<typeof setup>>["s"]) => s.sync.takeServer(A)],
    ["사본으로 저장", (s: Awaited<ReturnType<typeof setup>>["s"]) => s.sync.saveCopy(A)],
  ])("%s: 되돌리기가 앞 노트의 글을 넣지 않는다", async (_, settle) => {
    const { s } = await setup();
    await settle(s);
    expect(s.text(A)).toBe(OTHER);
    expect(s.docs[A]).toMatchObject({ conflict: null, save: { kind: "idle" } });
    while (undo(s.view(A)));
    expect(s.text(A)).toBe(OTHER);
    s.check();
  });

  it("바꾸는 사이 친 글은 새 에디터에도 남는다", async () => {
    const { w, s } = await setup();
    s.view(A).dispatch({ changes: { from: 0, to: s.view(A).state.doc.length, insert: "" }, userEvent: "delete" });
    w.beforeRead = () => s.type(A, "방금 친 글");
    await s.sync.takeServer(A);
    // 겹쳐서 합칠 수 없으면 바꾸지 않고, 합쳤으면 화면에 있다. 어느 쪽이든 사라지지 않는다
    expect(s.text(A)).toContain("방금 친 글");
    s.check();
  });
});

describe("충돌을 정리하기", () => {
  const conflicted = async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    s.type(A, " 내 글");
    w.notes.set(A, "글 에이전트");
    expect(await s.sync.save(A)).toBe(false);
    expect(s.toasts).toEqual(["conflict"]);
    return { w, s };
  };

  it("버리기로 확인하면 서버의 글이 되고 충돌이 걷힌다", async () => {
    const { s } = await conflicted();
    expect(await s.sync.takeServer(A)).toBe(true);
    expect(s.text(A)).toBe("글 에이전트");
    expect(s.docs[A]).toMatchObject({ conflict: null, save: { kind: "idle" } });
    expect(isUnsaved(s.docs[A])).toBe(false);
    s.check();
  });

  describe("비교하고 고르기", () => {
    it("두 글과 둘이 갈라진 글을 준다", async () => {
      const { s } = await conflicted();
      expect(await s.sync.compare(A)).toEqual({ server: "글 에이전트", hash: h("글 에이전트"), mine: "글 내 글", base: "글" });
    });

    it("비교하려는데 지워졌으면 null 이고 지워졌다고 알린다", async () => {
      const { w, s } = await conflicted();
      w.notes.delete(A);
      expect(await s.sync.compare(A)).toBeNull();
      expect(s.docs[A].conflict).toEqual({ currentHash: null });
      expect(s.text(A)).toBe("글 내 글");
    });

    it("고른 글을 저장하고 충돌이 걷힌다. 에디터를 새로 만들지 않아 되돌리기가 된다", async () => {
      const { w, s } = await conflicted();
      const seen = (await s.sync.compare(A))!;
      const view = s.view(A);
      expect(await s.sync.resolve(A, "글 에이전트\n글 내 글", seen)).toBe("saved");
      expect(w.notes.get(A)).toBe("글 에이전트\n글 내 글");
      expect(s.text(A)).toBe("글 에이전트\n글 내 글");
      expect(s.docs[A]).toMatchObject({ conflict: null, save: { kind: "saved" } });
      expect(isUnsaved(s.docs[A])).toBe(false);
      expect(s.view(A)).toBe(view);
      act(() => void undo(view));
      expect(s.text(A)).toBe("글 내 글");
      s.check();
    });

    it("고르는 사이 서버의 글이 또 바뀌었으면 덮지 않고, 내 글도 그대로다", async () => {
      const { w, s } = await conflicted();
      const seen = (await s.sync.compare(A))!;
      w.notes.set(A, "또 바뀐 글");
      expect(await s.sync.resolve(A, "고른 글", seen)).toBe("changed");
      expect([w.notes.get(A), s.text(A), s.docs[A].conflict]).toEqual(["또 바뀐 글", "글 내 글", { currentHash: h("또 바뀐 글") }]);
      // 저장하는 순간에 바뀌어도 같다
      const again = (await s.sync.compare(A))!;
      w.beforeWrite = () => void w.notes.set(A, "저장하는 순간");
      expect(await s.sync.resolve(A, "고른 글", again)).toBe("changed");
      expect([w.notes.get(A), s.text(A)]).toEqual(["저장하는 순간", "글 내 글"]);
    });

    it("고르는 사이 내 글이 달라졌으면 저장하지 않는다", async () => {
      const { w, s } = await conflicted();
      const seen = (await s.sync.compare(A))!;
      s.type(A, " 더 침");
      expect(await s.sync.resolve(A, "고른 글", seen)).toBe("changed");
      expect([w.notes.get(A), s.text(A)]).toEqual(["글 에이전트", "글 내 글 더 침"]);
    });

    it("저장하는 사이 친 글은 합치고, 겹치면 충돌로 남겨 잃지 않는다", async () => {
      const first = await conflicted();
      const seen = (await first.s.sync.compare(A))!;
      first.w.beforeWrite = () => first.s.type(A, "\n\n새 문단");
      expect(await first.s.sync.resolve(A, "글 내 글", seen)).toBe("saved");
      expect(first.s.text(A)).toBe("글 내 글\n\n새 문단");
      expect(isDirty(first.s.docs[A])).toBe(true);
      const { w, s } = await conflicted();
      const other = (await s.sync.compare(A))!;
      w.beforeWrite = () => s.type(A, " 더 침");
      expect(await s.sync.resolve(A, "고른 글", other)).toBe("changed");
      expect([w.notes.get(A), s.text(A), s.docs[A].conflict]).toEqual(["고른 글", "글 내 글 더 침", { currentHash: h("고른 글") }]);
      expect(await s.sync.compare(A)).toMatchObject({ server: "고른 글", mine: "글 내 글 더 침", base: "글 내 글" });
    });

    it("저장하지 못하면 아무것도 바꾸지 않는다. 대기열에도 넣지 않는다", async () => {
      const { w, s } = await conflicted();
      const seen = (await s.sync.compare(A))!;
      w.down.write = true;
      await expect(s.sync.resolve(A, "고른 글", seen)).rejects.toThrow();
      expect([s.text(A), s.docs[A].conflict, w.items()]).toEqual(["글 내 글", expect.anything(), []]);
      w.down.write = false;
      w.lock(A, true);
      await expect(s.sync.resolve(A, "고른 글", (await s.sync.compare(A))!)).rejects.toMatchObject({ key: "locked" });
      expect(s.text(A)).toBe("글 내 글");
    });

    it("대기열에서 온 충돌도 정리하면 다시 보내지 않는다", async () => {
      const w = world({ [A]: "글" });
      const s = await screen(w, [A]);
      w.down.write = true;
      s.type(A, " 대기");
      await s.sync.save(A);
      w.down.write = false;
      w.notes.set(A, "글 에이전트");
      s.type(A, " 더");
      await s.sync.save(A);
      const seen = (await s.sync.compare(A))!;
      expect(seen.base).toBe("글");
      expect(await s.sync.resolve(A, "고른 글", seen)).toBe("saved");
      expect(w.items()).toEqual([]);
      expect(w.notes.get(A)).toBe("고른 글");
    });
  });

  it("확인한 뒤에 친 글은 버리지 않는다", async () => {
    const { w, s } = await conflicted();
    w.notes.set(A, "글 에이전트");
    w.beforeRead = () => s.type(A, "\n\n나중에 친 글");
    await s.sync.takeServer(A);
    expect(s.text(A)).toContain("나중에 친 글");
    s.check();
  });

  it("서버에서 읽지 못하면 아무것도 바꾸지 않는다", async () => {
    const { w, s } = await conflicted();
    w.down.read = true;
    w.copies.set(A, "옛 사본");
    await expect(s.sync.takeServer(A)).rejects.toThrow();
    expect(s.text(A)).toBe("글 내 글");
    expect(s.docs[A].conflict).not.toBeNull();
  });

  it("대기열에 든 글을 버리면 다시 보내지 않는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    w.down.write = true;
    s.type(A, " 대기");
    await s.sync.save(A);
    w.down.write = false;
    await s.sync.takeServer(A);
    expect(w.items()).toEqual([]);
    expect(s.text(A)).toBe("글");
  });

  it("사본으로 저장하는 사이 친 글도 사본에 담긴다", async () => {
    const { w, s } = await conflicted();
    w.beforeWrite = () => s.type(A, " 첫째");
    w.beforeRead = () => s.type(A, " 둘째");
    expect(await s.sync.saveCopy(A)).toBe("W/a (사본).md");
    expect(w.notes.get("W/a (사본).md")).toBe("글 내 글 첫째 둘째");
    expect(s.text(A)).toBe("글 에이전트");
    expect(s.docs[A].conflict).toBeNull();
    s.check();
  });

  it("사본을 만드는 사이 서버의 글로 바꿔도 사본을 서버의 글로 덮지 않는다", async () => {
    const { w, s } = await conflicted();
    let taking: Promise<boolean> | undefined;
    w.beforeWrite = () => void (taking = s.sync.takeServer(A));
    await s.sync.saveCopy(A);
    expect(await taking).toBe(true);
    expect(w.notes.get("W/a (사본).md")).toBe("글 내 글");
    expect(s.text(A)).toBe("글 에이전트");
    s.check();
  });

  it("충돌한 뒤에 지워진 노트도 사본을 하나만 만들고 탭이 사본이 된다", async () => {
    const { w, s } = await conflicted();
    w.notes.delete(A);
    const copy = (await s.sync.saveCopy(A))!;
    expect(Object.fromEntries(w.notes)).toEqual({ [copy]: "글 내 글" });
    expect(Object.keys(s.docs)).toEqual([copy]);
    expect(s.docs[copy].conflict).toBeNull();
    s.check();
  });

  it("목록을 읽은 뒤 그 자리가 다른 대기분이 됐으면 보내지 않는다. 그 대기분은 다른 창이 보내는 중일 수 있다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    w.down.write = true;
    s.type(A, " 하나");
    await s.sync.save(A);
    const [listed] = w.items();
    w.box.set(A, { ...w.box.get(A)!, id: "다른 대기분", after: [], mark: undefined });
    w.down.write = false;
    expect(await s.sync.send(named(listed))).toBeNull();
    expect(w.notes.get(A)).toBe("글");
    expect(w.items()).toHaveLength(1);
  });

  it("이 기기의 사본으로 열었던 노트도 사본으로 저장하면 서버에 있는 노트가 된다", async () => {
    const { w, s } = await conflicted();
    s.docs[A].doc = { ...s.docs[A].doc, cachedOffline: true };
    w.notes.delete(A);
    const copy = (await s.sync.saveCopy(A))!;
    expect(s.doc(copy).cachedOffline).toBe(false);
  });

  it("서버의 글로 바꾸려는데 지워졌으면 글을 남기고 지워졌다고 알린다", async () => {
    const { w, s } = await conflicted();
    w.notes.delete(A);
    await expect(s.sync.takeServer(A)).rejects.toThrow();
    expect(s.text(A)).toBe("글 내 글");
    expect(s.docs[A].conflict).toEqual({ currentHash: null });
  });

  it("서버의 글로 바꾸는 사이 누른 사본 저장은 하지 않는다", async () => {
    const { w, s } = await conflicted();
    w.beforeRead = async () => expect(await s.sync.saveCopy(A)).toBeNull();
    expect(await s.sync.takeServer(A)).toBe(true);
    expect([...w.notes.keys()]).toEqual([A]);
  });

  it("사본을 만드는 사이 지워졌던 노트가 다시 생겨도, 내 글을 거기에 저장하지 않고 사본에 둔다", async () => {
    const w = world({ [A]: "위\n아래" });
    const s = await screen(w, [A]);
    s.type(A, " 내 글", "위");
    w.notes.delete(A);
    await s.refresh.refresh([A]);
    w.beforeWrite = async () => {
      w.notes.set(A, "위\n아래\n다시");
      await s.refresh.refresh([A]);
      expect(await s.sync.save(A)).toBe(false);
    };
    expect(await s.sync.saveCopy(A)).toBe("W/a (사본).md");
    expect(Object.fromEntries(w.notes)).toEqual({ [A]: "위\n아래\n다시", "W/a (사본).md": "위 내 글\n아래" });
    expect(s.text(A)).toBe("위\n아래\n다시");
    s.refresh.stop();
  });

  it("같은 이름의 사본이 이미 있으면 다른 이름으로 만든다", async () => {
    const { w, s } = await conflicted();
    w.notes.set("W/a (사본).md", "먼저 만든 사본");
    expect(await s.sync.saveCopy(A)).toBe("W/a (사본) 2.md");
    expect(w.notes.get("W/a (사본).md")).toBe("먼저 만든 사본");
  });

  it("지워진 노트면 탭이 사본이 되고, 그사이 친 글은 사본의 저장 안 한 글이다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    s.type(A, " 내 글");
    w.notes.delete(A);
    await s.refresh.refresh([A]);
    expect(s.docs[A].conflict).toEqual({ currentHash: null });
    expect(s.toasts).toEqual([`missing ${A}`]);
    w.beforeWrite = () => s.type(A, " 더");
    const copy = (await s.sync.saveCopy(A))!;
    expect(Object.keys(s.docs)).toEqual([copy]);
    expect(s.docs[copy]).toMatchObject({ doc: { saved: "글 내 글", draft: "글 내 글 더", hash: h("글 내 글") }, conflict: null });
    expect(await s.sync.save(copy)).toBe(true);
    expect(w.notes.get(copy)).toBe("글 내 글 더");
    s.check();
  });
});

describe("기기 볼트", () => {
  it("쓰기가 실패하면 대기열에 넣지 않고 저장 실패로 알린다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A], { local: true });
    w.down.write = true;
    s.type(A, "!");
    expect(await s.sync.save(A)).toBe(false);
    expect(s.docs[A].save.kind).toBe("error");
    expect(isDirty(s.docs[A])).toBe(true);
    expect(w.items()).toEqual([]);
    expect(s.toasts).toEqual(["failed"]);
  });
});

describe("잠긴 노트", () => {
  const P = "W/상위.md";
  const C = "W/상위/하위.md";
  const readOnly = (s: Awaited<ReturnType<typeof screen>>, path: string) => s.view(path).state.readOnly;

  it("다른 곳에서 잠그고 풀면 화면이 따라가고, 에디터·커서·실행 취소는 그대로다", async () => {
    const w = world({ [A]: "첫 줄\n둘째 줄" });
    const s = await screen(w, [A]);
    const view = s.view(A);
    s.type(A, " 친 글", "첫 줄");
    await s.sync.save(A);
    view.dispatch({ selection: { anchor: view.state.doc.length - 2 } });
    w.lock(A, true);
    await s.refresh.refresh([A]);
    expect([s.lockOf(A), readOnly(s, A)]).toEqual([A, true]);
    w.lock(A, false);
    await s.refresh.refresh([A]);
    expect([s.lockOf(A), readOnly(s, A)]).toEqual([null, false]);
    expect(s.view(A)).toBe(view);
    s.typeOn(view, "!");
    expect(s.text(A)).toBe("첫 줄 친 글\n둘째! 줄");
    undo(view);
    undo(view);
    expect(s.text(A)).toBe("첫 줄\n둘째 줄");
    s.check();
  });

  it("상위를 잠그고 풀면 내용이 그대로인 하위도 바로 따라간다", async () => {
    const w = world({ [P]: "상위", [C]: "하위" });
    const s = await screen(w, [C]);
    w.lock(P, true);
    await s.refresh.refresh([P]);
    expect([s.lockOf(C), readOnly(s, C)]).toEqual([P, true]);
    w.lock(P, false);
    await s.refresh.refresh([P]);
    expect([s.lockOf(C), readOnly(s, C)]).toEqual([null, false]);
  });

  it("쓰던 글이 있는 채 잠기면 서버에 넣지 않고 남겨 두었다가, 풀리면 그사이 바뀐 글과 합쳐 저장한다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    w.lock(A, true);
    expect(await s.sync.save(A, { auto: true })).toBe(false);
    expect(s.toasts).toEqual(["locked"]);
    expect([readOnly(s, A), isDirty(s.docs[A])]).toEqual([true, true]);
    expect(w.holds("쓰던 글")).toBe(false);
    // 잠긴 동안 링크가 따라 바뀌고, 다른 곳에서 푼다
    w.notes.set(A, w.notes.get(A)!.replace("위", "위 새 링크"));
    await s.refresh.refresh([A]);
    w.lock(A, false);
    await s.refresh.refresh([A]);
    expect(readOnly(s, A)).toBe(false);
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 새 링크\n가운데\n아래 쓰던 글");
    s.refresh.stop();
    s.check();
  });

  it("잠긴 채 열어 둔 노트의 링크가 따라 바뀌면 화면도 바뀐다", async () => {
    const w = world({ [A]: setLocked("[[옛 이름]]\n", true) });
    const s = await screen(w, [A]);
    expect(readOnly(s, A)).toBe(true);
    w.notes.set(A, setLocked("[[새 이름]]\n", true));
    await s.refresh.refresh([A]);
    expect(s.text(A)).toContain("[[새 이름]]");
    expect(readOnly(s, A)).toBe(true);
  });

  it("잠긴 상위 아래로 옮겨지면 잠기고, 나오면 풀린다", async () => {
    const w = world({ [P]: setLocked("", true), [A]: "글" });
    const s = await screen(w, [A]);
    w.notes.set(C, "글");
    w.notes.delete(A);
    w.moves.set(A, C);
    await s.refresh.refresh([A]);
    await s.refresh.refresh([]);
    expect([s.lockOf(C), readOnly(s, C)]).toEqual([P, true]);
    w.notes.set(A, "글");
    w.notes.delete(C);
    w.moves.clear();
    w.moves.set(C, A);
    await s.refresh.refresh([C]);
    await s.refresh.refresh([]);
    expect(readOnly(s, A)).toBe(false);
  });

  it("이 창에서 풀면 잠금만 걷히고 쓰던 글·에디터·실행 취소가 남는다. 되돌리기가 잠금을 되살리지 않는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    const view = s.view(A);
    s.type(A, " 하나");
    await s.setLock(A, true);
    s.tree();
    expect(w.notes.get(A)).toBe("---\nlocked: true\n---\n글");
    expect(s.text(A)).toBe("---\nlocked: true\n---\n글 하나");
    expect(isDirty(s.docs[A])).toBe(true);
    await s.setLock(A, false);
    s.tree();
    expect(w.notes.get(A)).toBe("글");
    expect(s.view(A)).toBe(view);
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("글 하나");
    expect(s.toasts).toEqual([]);
    undo(view);
    expect(s.text(A)).toBe("글");
    s.check();
  });

  it("잠근 것을 모르는 판 위에 쓰던 글이 있어도, 풀면 서버의 새 글과 합쳐진다", async () => {
    const w = world({ [A]: "위\n가운데\n아래" });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    w.notes.set(A, setLocked("위 에이전트\n가운데\n아래", true));
    await s.setLock(A, false);
    expect(await s.sync.save(A)).toBe(true);
    expect(w.notes.get(A)).toBe("위 에이전트\n가운데\n아래 쓰던 글");
    s.check();
  });

  it("저장 안 한 글이 없는 노트는 잠그고 풀어도 저장할 것이 생기지 않는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    for (const on of [true, false]) {
      await s.setLock(A, on);
      expect(s.docs[A].doc).toMatchObject({ saved: w.notes.get(A), draft: w.notes.get(A) });
    }
  });

  it("없는 노트를 잠그면 만들고, 없는 노트를 풀 때는 만들지 않는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    await s.setLock(P, false);
    expect(w.notes.has(P)).toBe(false);
    await s.setLock(P, true);
    expect(w.locked()).toEqual([P]);
  });

  /** 오프라인에서 「하나」를 대기열에 넣고, 잠긴 뒤 「둘둘」을 치고, 푼다 */
  const unlockWithQueue = async () => {
    const w = world({ [A]: "첫 줄" });
    const s = await screen(w, [A]);
    w.down.write = true;
    s.type(A, "\n하나");
    await s.sync.save(A);
    w.lock(A, true);
    w.down.write = false;
    await expect(s.sync.send(w.items()[0])).rejects.toMatchObject({ key: "locked" });
    s.type(A, " 둘둘");
    await s.setLock(A, false);
    return { w, s };
  };
  it("대기분이 남은 채 풀면 초안을 먼저 보내든 대기분을 먼저 보내든 헛충돌이 없다", async () => {
    for (const draftFirst of [true, false]) {
      const { w, s } = await unlockWithQueue();
      const steps = [() => s.sync.save(A, { auto: true }), () => s.flush()];
      for (const step of draftFirst ? steps : steps.reverse()) await step();
      expect(s.toasts.filter((t) => t !== "merged")).toEqual([]);
      expect(w.notes.get(A)).toBe("첫 줄\n하나 둘둘");
      expect([...w.notes.keys()]).toEqual([A]);
      expect(w.items()).toEqual([]);
      s.check();
    }
  });

  it("두 창이 함께 쥔 잠긴 대기분은 풀리면 한 번만 들어가고 사본이 생기지 않는다", async () => {
    // order: 어느 창이 먼저 보내는가. 함께면 한 창만 잡는다
    for (const order of ["함께", "차례로"]) {
      const w = world({ [A]: "위\n\n가운데\n\n아래" });
      const one = await screen(w, [A]);
      w.down.write = true;
      one.type(A, " 하나");
      await one.sync.save(A);
      const two = await screen(w, [A]);
      two.type(A, " 둘", "위");
      await two.sync.save(A);
      w.down.write = false;
      w.lock(A, true);
      for (const s of [one, two]) await expect(s.sync.send(w.items()[0])).rejects.toMatchObject({ key: "locked" });
      // 잠긴 동안 다른 곳에서 고쳐지고 풀린다. 푼 글과 대기분을 합쳐야 한다
      w.notes.set(A, "위\n\n가운데 새 링크\n\n아래");
      if (order === "함께") await Promise.all([one.flush(), two.flush()]);
      else for (const s of [one, two]) await s.flush();
      for (const s of [one, two]) await s.refresh.refresh(null);
      expect([...w.notes]).toEqual([[A, "위 둘\n\n가운데 새 링크\n\n아래 하나"]]);
      expect(w.items()).toEqual([]);
      for (const s of [one, two]) {
        expect([s.text(A), isUnsaved(s.docs[A]), s.lockOf(A)]).toEqual([w.notes.get(A), false, null]);
        expect(s.toasts.filter((t) => t === "conflict")).toEqual([]);
        s.check();
      }
    }
  });

  it("마지막 속성을 고치던 노트가 잠겼다 풀려도 헛충돌이 없고 잠금이 남지 않는다", async () => {
    const at = (status: string) => `---\nstatus: ${status}\n---\n글`;
    const w = world({ [A]: at("초안") });
    const s = await screen(w, [A]);
    w.lock(A, true);
    await s.refresh.refresh([A]);
    // 풀린 것을 이 창의 글이 아직 모르는 채 고쳤다
    w.lock(A, false);
    s.tree();
    const view = s.view(A);
    const from = view.state.doc.toString().indexOf("초안");
    view.dispatch({ changes: { from, to: from + 2, insert: "끝" } });
    expect(await s.sync.save(A)).toBe(true);
    expect([w.notes.get(A), s.text(A)]).toEqual([at("끝"), at("끝")]);
    expect(s.toasts).not.toContain("conflict");
    s.check();
  });

  it("그 자리에 다른 노트가 와서 에디터를 새로 만들 때 그 노트의 잠금을 따른다", async () => {
    const [mine, other] = ["가나다라마바사아자차", "0123456789"];
    for (const on of [true, false]) {
      const w = world({ [A]: setLocked(mine, !on) });
      const s = await screen(w, [A]);
      const view = s.view(A);
      w.notes.set(A, setLocked(other, on));
      await s.refresh.refresh([A]);
      expect(s.view(A)).not.toBe(view);
      expect([s.text(A), readOnly(s, A)]).toEqual([setLocked(other, on), on]);
      s.check();
    }
  });

  it("누른 뒤 노트가 옮겨졌으면 옛 자리에 잠긴 노트를 만들지 않는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, []);
    w.notes.set("W/b.md", "글");
    w.notes.delete(A);
    w.moves.set(A, "W/b.md");
    for (const on of [true, false]) expect(await s.lock(A, on, () => "h:글")).toBe(false);
    expect([...w.notes]).toEqual([["W/b.md", "글"]]);
    expect(await s.setLock("W/b.md", true)).toBe(true);
  });

  it("사람이 본 판이 아니면 쓰지 않는다. 읽은 뒤에 바뀐 것은 서버가 거절한다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    for (const base of [undefined, null, h("다른 글")]) expect(await s.lock(A, true, () => base)).toBe(false);
    const read = w.api.read;
    w.api.read = async (...args: Parameters<typeof read>) => {
      const d = await read(...args);
      w.notes.set(A, "읽은 뒤에 온 글");
      return d;
    };
    expect(await s.setLock(A, true)).toBe(false);
    expect([w.notes.get(A), s.text(A)]).toEqual(["읽은 뒤에 온 글", "글"]);
  });

  describe("저장 안 한 글이 있는 노트의 속성", () => {
    const folder = (text: string) => setFrontmatterField(text, "folder", true);
    const broken = "---\ntags: [가\n---\n글";
    const setup = async (draft: string, server = "글") => {
      const w = world({ [A]: "글" });
      const s = await screen(w, [A]);
      act(() => s.view(A).dispatch({ changes: { from: 0, to: s.text(A).length, insert: draft } }));
      w.notes.set(A, server);
      return { w, s, write: (change: (text: string) => string) => s.sync.rewrite(A, change, () => h(server), { withDraft: true }) };
    };

    it("서버의 노트와 치던 글 양쪽에 적는다", async () => {
      const { w, s, write } = await setup("글과 친 글");
      expect(await write(folder)).toBe(true);
      expect([w.notes.get(A), s.doc(A).draft]).toEqual([folder("글"), folder("글과 친 글")]);
    });

    it("치던 앞머리가 깨져 있으면 서버에도 쓰지 않고 던진다", async () => {
      const { w, s, write } = await setup(broken);
      await expect(write(folder)).rejects.toThrow();
      expect([w.notes.get(A), s.doc(A).draft]).toEqual(["글", broken]);
    });

    it("보낼 글의 앞머리가 깨져 있어도 같다. 바로잡은 글을 치는 중이다", async () => {
      const { w, s, write } = await setup(broken);
      w.down.write = true;
      await s.sync.save(A);
      w.down.write = false;
      act(() => s.view(A).dispatch({ changes: { from: 0, to: s.text(A).length, insert: "바로잡음" } }));
      await expect(write(folder)).rejects.toThrow();
      expect([w.notes.get(A), s.doc(A).draft]).toEqual(["글", "바로잡음"]);
    });

    it("화면이 서버의 판이 아니면 쓰지 않는다", async () => {
      const { w, s, write } = await setup("글과 친 글", "다른 노트");
      expect(await write(folder)).toBe(false);
      expect([w.notes.get(A), s.doc(A).draft]).toEqual(["다른 노트", "글과 친 글"]);
    });

    it.each([
      ["앞머리가 깨져 있어도", broken, setLocked("글", true)],
      ["화면이 서버의 판이 아니어도", "글과 친 글", setLocked("다른 글", true)],
    ])("잠긴 노트는 %s 푼다. 치던 글은 남는다", async (_, draft, server) => {
      const { w, s } = await setup(draft, server);
      expect(await s.lock(A, false, () => h(server))).toBe(true);
      expect(w.notes.get(A)).toBe(setLocked(server, false));
      expect(s.doc(A).draft).toBe(draft);
    });
  });

  it("풀자마자 다른 곳에서 다시 잠그면 글을 남긴 채 다시 잠긴 것을 안다", async () => {
    const { w, s } = await unlockWithQueue();
    s.tree();
    expect(readOnly(s, A)).toBe(false);
    w.lock(A, true);
    await expect(s.sync.send(w.items()[0])).rejects.toMatchObject({ key: "locked" });
    await s.refresh.refresh([A]);
    expect([s.lockOf(A), readOnly(s, A)]).toEqual([A, true]);
    expect(w.notes.get(A)).not.toContain("하나");
    s.check();
    w.lock(A, false);
    await s.refresh.refresh([A]);
    await s.flush();
    await s.sync.save(A);
    expect(w.notes.get(A)).toBe("첫 줄\n하나 둘둘");
    s.refresh.stop();
    s.check();
  });

  it("사본으로 저장하면 사본은 잠기지 않고, 잠긴 노트는 서버의 글로 돌아간다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    await s.setLock(A, true);
    s.tree();
    const copy = (await s.sync.saveCopy(A))!;
    expect(w.notes.get(copy)).toBe("글 쓰던 글");
    expect(s.text(A)).toBe(w.notes.get(A));
    expect(isDirty(s.docs[A])).toBe(false);
    expect(readOnly(s, A)).toBe(true);
    s.check();
  });

  it("그사이 다른 곳에서 풀렸어도 사본은 잠기지 않는다", async () => {
    const w = world({ [A]: setLocked("위\n아래", true) });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    w.notes.set(A, "위\n아래 에이전트");
    s.tree();
    expect(await s.sync.save(A)).toBe(false);
    const copy = (await s.sync.saveCopy(A))!;
    expect(w.notes.get(copy)).toBe("위\n아래 쓰던 글");
    s.check();
  });

  it("지워진 노트의 글을 사본으로 저장해 탭이 사본이 되면 그 뒤의 저장도 사본을 잠그지 않는다", async () => {
    const w = world({ [A]: setLocked("글", true) });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    w.notes.delete(A);
    s.tree();
    expect(await s.sync.save(A)).toBe(false);
    const copy = (await s.sync.saveCopy(A))!;
    s.type(copy, "!");
    await s.sync.save(copy);
    expect(w.notes.get(copy)).toBe("글 쓰던 글!");
    s.check();
  });

  it("대기분이 겹쳐 남긴 사본도 잠기지 않는다", async () => {
    const w = world({ [A]: setLocked("위\n아래", true) });
    const s = await screen(w, [A]);
    s.type(A, " 쓰던 글");
    w.down.write = true;
    await s.sync.save(A);
    w.down.write = false;
    w.notes.set(A, "위\n아래 에이전트");
    s.tree();
    await s.flush();
    const copies = [...w.notes].filter(([p]) => p !== A).map(([, text]) => text);
    expect(copies).toEqual(["위\n아래 쓰던 글"]);
    s.check();
  });

  it("한글 조합이 끝난 뒤에 쓰기를 막는다", async () => {
    const w = world({ [A]: "글" });
    const s = await screen(w, [A]);
    const view = s.view(A);
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    w.lock(A, true);
    s.tree();
    expect(readOnly(s, A)).toBe(false);
    s.type(A, "가");
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await vi.waitFor(() => expect(readOnly(s, A)).toBe(true));
    expect(s.text(A)).toBe("글가");
    s.check();
  });

  it("잠기면 표의 손잡이가 사라지고 풀면 돌아온다. 상위가 잠가 글이 그대로여도 같다", async () => {
    const w = world({ [P]: "", [C]: "글\n\n| 가 | 나 |\n| --- | --- |\n| 1 | 2 |\n" });
    const s = await screen(w, [C], { live: true });
    const menus = () => s.view(C).dom.querySelectorAll(".cm-lp-table-menu").length;
    expect(menus()).toBe(1);
    for (const note of [C, P]) {
      w.lock(note, true);
      await s.refresh.refresh([note]);
      expect([menus(), s.view(C).dom.querySelectorAll(".cm-lp-table").length]).toEqual([0, 1]);
      w.lock(note, false);
      await s.refresh.refresh([note]);
      expect(menus()).toBe(1);
    }
  });
});
