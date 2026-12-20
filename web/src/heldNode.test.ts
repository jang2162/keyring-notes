import { lockedBy } from "@keyring-notes/core";
import { describe, expect, it, vi } from "vitest";
import type { OwnWrite } from "./api";
import { holdFiles, holdNode, MoveTrail, type HoldEnv } from "./heldNode";
import { renameDoc, replaceDoc, upsertDoc, type DocStore } from "./openDocs";

const h = (s: string) => `h:${s}`;

/** notes: 서버의 노트. heard: 이 창이 옮김을 이미 들었다 */
function world(notes: Record<string, string>, opened: string[] = []) {
  const server = new Map(Object.entries(notes));
  const moves = new Map<string, string>();
  let docs: DocStore = {};
  const open = (path: string, text: string) => ({ path, saved: text, draft: text, hash: h(text), generated: false });
  for (const p of opened) docs = upsertDoc(docs, open(p, notes[p]));
  const trail = new MoveTrail();
  const w = {
    server,
    down: false,
    folders: new Set<string>(),
    locked: [] as string[],
    hear: (from: string, to: string) => {
      trail.add(from, to);
      docs = renameDoc(docs, from, to);
    },
    move: (from: string, to: string) => {
      server.set(to, server.get(from)!);
      server.delete(from);
      moves.set(from, to);
    },
    open: (path: string, text: string, over: object = {}) => void (docs = upsertDoc(docs, { ...open(path, text), ...over })),
    replace: (path: string, text: string) => {
      server.set(path, text);
      docs = replaceDoc(docs, open(path, text));
    },
    trail,
    env: null as unknown as HoldEnv,
  };
  w.env = {
    trail,
    docs: () => docs,
    states: async (paths) => {
      if (w.down) throw new TypeError("Failed to fetch");
      return paths.map((path) => ({
        path,
        hash: server.has(path) ? h(server.get(path)!) : null,
        ...(!server.has(path) && moves.has(path) ? { movedTo: moves.get(path)! } : {}),
        ...(lockedBy(path, w.locked) ? { locked: lockedBy(path, w.locked)! } : {}),
      }));
    },
    refresh: async () => undefined,
    exists: (n) => w.folders.has(n) || server.has(`${n}.md`),
    moved: vi.fn(async (from, to) => w.hear(from, to)),
  };
  return w;
}

describe("옮긴 자리를 따라가는 길", () => {
  it("쥔 뒤의 옮김만 순서대로 따라간다. 노트와 노드를 모두 안다", () => {
    const t = new MoveTrail();
    t.add("W/a.md", "W/예전.md");
    const at = t.follow();
    t.add("W/a.md", "W/b.md");
    t.add("W/b.md", "X/c.md");
    expect([at("W/a.md"), at("W/a"), at("W/예전.md"), at("W/딴것.md")]).toEqual(["X/c.md", "X/c", "W/예전.md", "W/딴것.md"]);
    expect(t.follow()("W/a.md")).toBe("W/a.md");
  });

  it("자리를 맞바꾸면 각자 제 노트를 따라간다", () => {
    const t = new MoveTrail();
    const at = t.follow();
    t.add("a.md", "t.md");
    t.add("b.md", "a.md");
    t.add("t.md", "b.md");
    expect([at("a.md"), at("b.md")]).toEqual(["b.md", "a.md"]);
  });
});

describe("사람을 기다리는 동안 쥔 노드", () => {
  const A = "W/a.md";

  it.each([
    ["열린", [A]],
    ["닫힌", []],
  ])("%s 노트가 옮겨지면 새 자리를 준다 — 이 창이 아직 듣지 못했어도", async (_, opened) => {
    const w = world({ [A]: "글" }, opened);
    const held = holdNode("W/a", w.env);
    await Promise.resolve();
    w.move(A, "W/b.md");
    expect(held.at()).toBe("W/a");
    expect(await held.now()).toBe("W/b");
    expect(w.env.moved).toHaveBeenCalledWith(A, "W/b.md");
    expect(held.at()).toBe("W/b");
  });

  it("옮겨 간 뒤 그 자리에 온 다른 노트를 주지 않는다", async () => {
    const heard = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", heard.env);
    heard.move(A, "W/b.md");
    heard.hear(A, "W/b.md");
    heard.server.set(A, "다른 노트");
    expect(await held.now()).toBe("W/b");

    const opened = world({ [A]: "글" }, [A]);
    const other = holdNode("W/a", opened.env);
    opened.replace(A, "다른 노트");
    expect(await other.now()).toBeNull();

    const closed = world({ [A]: "글" });
    const third = holdNode("W/a", closed.env);
    await Promise.resolve();
    closed.server.set(A, "다른 노트");
    expect(await third.now()).toBeNull();
  });

  it("묻는 동안 또 옮겨졌으면 그 자리까지 따라간다", async () => {
    const w = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", w.env);
    const ask = w.env.states;
    w.env.states = async (paths) => {
      w.env.states = ask;
      const answer = await ask(paths);
      w.move(A, "W/b.md");
      w.hear(A, "W/b.md");
      w.server.set(A, "다른 노트");
      return answer;
    };
    expect(await held.now()).toBe("W/b");
  });

  it("열린 노트는 먼저 서버에 맞춘다. 그 자리에 온 다른 노트를 이 창이 아직 모를 수 있다", async () => {
    const w = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", w.env);
    w.server.set(A, "다른 노트");
    w.env.refresh = async () => w.replace(A, "다른 노트");
    expect(await held.now()).toBeNull();
  });

  it("열린 노트의 내용만 바뀌었으면 그대로 준다", async () => {
    const w = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", w.env);
    w.server.set(A, "글 더");
    expect(await held.now()).toBe("W/a");
  });

  it("지워졌으면 null 이다. 그 자리에 새로 만들지 않게", async () => {
    for (const opened of [[A], []]) {
      const w = world({ [A]: "글" }, opened);
      const held = holdNode("W/a", w.env);
      await Promise.resolve();
      w.server.delete(A);
      w.folders.add("W/a");
      expect(await held.now()).toBeNull();
    }
  });

  it("노트 없는 노드는 트리에 있는 동안만 준다", async () => {
    const w = world({});
    w.folders.add("W/f");
    const held = holdNode("W/f", w.env);
    expect(await held.now()).toBe("W/f");
    w.open("W/f.md", "", { hash: "", virtual: true });
    const opened = holdNode("W/f", w.env);
    w.folders.clear();
    expect(await held.now()).toBeNull();
    expect(await opened.now()).toBeNull();
  });

  it("서버에 물을 수 없으면 아는 자리를 준다. 오프라인에서 만든 노트도 쓸 수 있다", async () => {
    const w = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", w.env);
    w.down = true;
    expect(await held.now()).toBe("W/a");
    w.down = false;
    w.open("W/새것.md", "쓰는 중", { hash: "", unsent: { id: "1", base: null } });
    expect(await holdNode("W/새것", w.env).now()).toBe("W/새것");
  });

  it.each([
    ["열린", [A]],
    ["닫힌", []],
  ])("%s 노트나 그 상위가 잠겼으면 무엇이 잠갔는지 함께 안다. 풀리면 걷힌다", async (_, opened) => {
    const w = world({ [A]: "글" }, opened);
    const held = holdNode("W/a", w.env);
    await held.now();
    expect(held.lock()).toBeNull();
    w.locked = ["W.md"];
    expect([await held.now(), held.lock()]).toEqual(["W/a", "W.md"]);
    // 스스로 잠기면 글(해시)도 바뀐다
    w.locked = [A];
    w.server.set(A, "잠긴 글");
    await held.now();
    expect(held.lock()).toBe(A);
    w.locked = [];
    await held.now();
    expect(held.lock()).toBeNull();
  });

  it("옮겨 간 자리가 잠긴 상위 아래면 그것을 안다. 떠난 자리의 잠금은 보지 않는다", async () => {
    const w = world({ [A]: "글" }, [A]);
    const held = holdNode("W/a", w.env);
    w.move(A, "X/b.md");
    w.locked = ["X.md"];
    expect([await held.now(), held.lock()]).toEqual(["X/b", "X.md"]);

    const out = world({ "X/b.md": "글" }, ["X/b.md"]);
    out.locked = ["X.md"];
    const free = holdNode("X/b", out.env);
    out.move("X/b.md", A);
    expect([await free.now(), free.lock()]).toEqual(["W/a", null]);
  });
});

describe("지우려고 묻는 동안 쥔 파일", () => {
  const A = "W/a.md";
  const PNG = "W/a/그림.png";
  const quiet = { onOwnWrite: () => () => undefined, onOthersChange: () => () => undefined, told: new Map<string, string>() };
  const setup = (opened: string[] = [], over: Partial<HoldEnv> = {}, limit?: number) => {
    const w = world({ [A]: "글", [PNG]: "그림", "W/a/b.md": "하위" }, opened);
    let heard: (o: OwnWrite) => void = () => undefined;
    let others: (paths: string[] | null) => void = () => undefined;
    const told = new Map<string, string>();
    const env = {
      ...w.env,
      ...over,
      onOwnWrite: (f: typeof heard) => ((heard = f), () => (heard = () => undefined)),
      onOthersChange: (f: typeof others) => ((others = f), () => (others = () => undefined)),
      told,
      within: (p: string) => p.startsWith("W/a"),
    };
    const held = holdFiles([A, PNG, "W/a/b.md"], env, limit);
    const save = (path: string, text: string) => {
      const base = w.server.has(path) ? h(w.server.get(path)!) : null;
      w.server.set(path, text);
      heard({ path, base, hash: h(text) });
    };
    const again = () => holdFiles([A, PNG, "W/a/b.md"], env, limit);
    return { w, held, save, again, told, others: (paths: string[] | null) => others(paths) };
  };
  const all = (over: Record<string, string> = {}) => Object.entries({ [A]: "글", [PNG]: "그림", "W/a/b.md": "하위", ...over }).map(([p, t]) => [p, h(t)]);

  it.each([
    ["열린", [A]],
    ["닫힌", []],
  ])("%s 노트: 물을 때의 해시를 준다. 그 뒤에 다른 노트가 와도 새 해시를 주지 않는다", async (_, opened) => {
    const { w, held } = setup(opened);
    await held.ready;
    w.server.set(A, "다른 노트");
    expect([...held.files()!]).toEqual(all());
  });

  it("이 창이 저장해 바뀐 해시는 따라간다. 남의 글과 합쳐 저장한 것은 따라가지 않는다", async () => {
    const { w, held, save } = setup([A]);
    await held.ready;
    save(A, "글 하나");
    save(A, "글 하나 둘");
    expect([...held.files()!]).toEqual(all({ [A]: "글 하나 둘" }));
    save("W/a/새.md", "");
    expect(held.files()!.get("W/a/새.md")).toBe(h(""));
    w.server.set(A, "에이전트");
    save(A, "에이전트와 합친 글");
    expect(held.files()!.get(A)).toBe(h("글 하나 둘"));
  });

  it("이 창의 화면이 서버보다 늦었으면 본 적 없는 글이다", async () => {
    const { held } = setup([A], {
      states: async (paths) => paths.map((path) => ({ path, hash: h(path === A ? "다른 노트" : "") })),
    });
    await held.ready;
    expect(held.files()).toBeNull();
  });

  it("묻는 동안 노드나 하위가 옮겨졌거나, 물을 때 이미 없었으면 null 이다", async () => {
    const moved = setup();
    await moved.held.ready;
    moved.w.hear("W/a/b.md", "W/b.md");
    expect(moved.held.files()).toBeNull();
    const gone = setup([], { states: async (paths) => paths.map((path) => ({ path, hash: path === PNG ? null : h("") })) });
    await gone.held.ready;
    expect(gone.held.files()).toBeNull();
  });

  it("hash: 파일 하나의 해시. 이 창의 저장은 따라가고, 없던 파일은 null, 모르거나 옮겨졌으면 undefined 다", async () => {
    const { w, held, save } = setup([A]);
    expect(held.hash(A)).toBeUndefined();
    await held.ready;
    save(A, "글 하나");
    w.server.set(A, "다른 노트");
    expect(held.hash(A)).toBe(h("글 하나"));
    w.hear("W/a/b.md", "W/b.md");
    expect(held.hash("W/a/b.md")).toBeUndefined();
    const states = async (paths: string[]) => paths.map((path) => ({ path, hash: null, ...(path === A ? { movedTo: "W/z.md" } : {}) }));
    const gone = setup([], { states });
    await gone.held.ready;
    expect([gone.held.hash(A), gone.held.hash(PNG)]).toEqual([undefined, null]);
  });

  it("hash: 화면이 서버와 다르면 undefined 다. 저장 안 한 글이 있어 따라가지 못한 것이면 서버의 해시를 준다. files 는 어느 쪽도 주지 않는다", async () => {
    const states = async (paths: string[]) => paths.map((path) => ({ path, hash: h("서버의 글") }));
    for (const draft of ["글", "글 쓰는 중"]) {
      const { w, held } = setup([A], { states });
      w.open(A, "글", { draft });
      const again = holdFiles([A], { ...w.env, states, ...quiet, within: () => false });
      await Promise.all([held.ready, again.ready]);
      expect([again.hash(A), again.files()]).toEqual([draft === "글" ? undefined : h("서버의 글"), null]);
    }
  });

  it.each([
    ["물은 노트", [A]],
    ["하위", ["W/a/b.md"]],
    ["첨부", [PNG]],
    ["어디인지 모름", null],
  ])("물음이 서버에 닿기 전에 바뀌었을 수 있다: 쥔 뒤에 남이 바꿨다는 알림이 오면 목록을 믿지 않는다(%s)", async (_, paths) => {
    for (const late of [false, true]) {
      const { held, others } = setup();
      if (!late) others(paths);
      await held.ready;
      if (late) others(paths);
      expect(held.files()).toBeNull();
      if (paths?.[0] === A) expect(held.hash(A)).toBeUndefined();
    }
  });

  it("알림이 와도 목록이 이미 알던 것이면 준다: 화면의 글, 이 창이 저장한 글. 밖의 노트의 알림은 보지 않는다", async () => {
    const { w, held, save, others } = setup([A]);
    save("W/a/b.md", "이 창이 저장");
    others([A, "W/a/b.md", "W/b.md", "W/a/index.md"]);
    await held.ready;
    expect(Object.fromEntries(held.files()!)).toEqual(Object.fromEntries(all({ "W/a/b.md": "이 창이 저장" })));
    // 목록을 받은 뒤의 변경은 보낸 해시로 서버가 거른다
    w.server.set(A, "그 뒤에 온 노트");
    others([A]);
    expect([held.files()!.get(A), held.hash(A)]).toEqual([h("글"), h("글")]);
  });

  it("물음이 닿기 전에 이 창의 저장이 끝났으면 목록에는 저장 뒤의 해시가 온다. 그것도 아는 글이다", async () => {
    let arrive = () => undefined as void;
    const gate = new Promise<void>((r) => (arrive = r));
    const states = async (paths: string[]) => gate.then(() => paths.map((path) => ({ path, hash: h(path === A ? "이 창이 저장" : path) })));
    const { held, save, others } = setup([], { states });
    others([A]);
    save(A, "이 창이 저장");
    arrive();
    await held.ready;
    expect(held.files()!.get(A)).toBe(h("이 창이 저장"));
  });

  it("놓으면 더 듣지 않는다", async () => {
    const { held, others } = setup();
    await held.ready;
    held.release();
    others(null);
    expect(held.files()).not.toBeNull();
  });

  it("달라졌다고 알린 것은 다음 시도에서 본 것이다. 화면이 따라가지 못하거나 늦은 알림이 와도 된다. 그 뒤에 또 바뀌면 다시 거절한다", async () => {
    const { w, held, again, others } = setup([A]);
    w.server.set(A, "다른 곳에서 고친 글");
    const first = again();
    await Promise.all([held.ready, first.ready]);
    expect([first.files(), first.hash(A)]).toEqual([null, undefined]);
    first.refused();
    const second = again();
    others([A]);
    await second.ready;
    expect([second.files()!.get(A), second.hash(A)]).toEqual([h("다른 곳에서 고친 글"), h("다른 곳에서 고친 글")]);
    w.server.set(A, "또 온 글");
    const third = again();
    await third.ready;
    expect(third.files()).toBeNull();
    // 목록을 받은 뒤에 안 것
    second.refused({ path: A, hash: h("또 온 글") });
    const fourth = again();
    await fourth.ready;
    expect(fourth.files()!.get(A)).toBe(h("또 온 글"));
  });

  it("바로 앞에 알린 것만 본 것으로 친다", async () => {
    const { w, held, again, told } = setup([A]);
    w.server.set(A, "다른 곳에서 고친 글");
    await held.ready;
    const first = again();
    await first.ready;
    first.refused();
    const other = holdFiles(["W/c.md"], { ...w.env, ...quiet, told, within: () => false });
    await other.ready;
    other.refused();
    const second = again();
    await second.ready;
    expect(second.files()).toBeNull();
  });

  it("목록을 얻지 못했거나 답이 늦으면 던진다", async () => {
    await expect(setup([], { states: () => Promise.reject(new TypeError("Failed to fetch")) }).held.ready).rejects.toThrow();
    await expect(setup([], { states: () => new Promise(() => undefined) }, 5).held.ready).rejects.toThrow("no answer");
  });

  it("서버의 한도(500개)씩 나누어 묻는다", async () => {
    const paths = Array.from({ length: 1001 }, (_, i) => `W/n${i}.md`);
    const states = vi.fn(async (some: string[]) => some.map((path) => ({ path, hash: h(path) })));
    const held = holdFiles(paths, { ...world({}).env, states, ...quiet, within: () => true });
    await held.ready;
    expect(states.mock.calls.map(([p]) => p.length)).toEqual([500, 500, 1]);
    expect(held.files()!.size).toBe(1001);
  });
});
