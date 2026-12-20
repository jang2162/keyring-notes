import { describe, expect, it, vi } from "vitest";
import {
  exportBlocker,
  flushDocs,
  logoutLoss,
  resumeAfterUnlock,
  settleGate,
  unsavedAfterSaving,
  unsavedInNode,
  unsentAfterSending,
  type ExportSteps,
} from "./saveFlow";

/** 저장하면 깨끗해지는 가짜 저장소. stuck 에 든 문서는 저장해도 그대로 남는다(충돌·저장 실패) */
const store = (dirty: string[], stuck: string[] = []) => {
  const left = new Set(dirty);
  const save = vi.fn(async (p: string) => {
    if (!stuck.includes(p)) left.delete(p);
  });
  return { left, save, dirty: (p: string) => left.has(p) };
};

describe("다른 일 전에 저장하기(flushDocs)", () => {
  it("저장 안 한 문서가 없으면 true, 저장을 부르지 않는다", async () => {
    const s = store([]);
    expect(await flushDocs(["a.md", "b.md"], { ...s, autosave: true })).toBe(true);
    expect(s.save).not.toHaveBeenCalled();
  });

  it("자동 저장이 켜져 있으면 저장하고, 다 저장됐으면 true", async () => {
    const s = store(["a.md", "b.md"]);
    expect(await flushDocs(["a.md", "b.md", "c.md"], { ...s, autosave: true })).toBe(true);
    expect(s.save.mock.calls.map((c) => c[0])).toEqual(["a.md", "b.md"]);
  });

  it("자동 저장을 껐으면 대신 저장하지 않고, 저장 안 한 것이 남았다고 false 로 답한다", async () => {
    const s = store(["a.md"]);
    expect(await flushDocs(["a.md"], { ...s, autosave: false })).toBe(false);
    expect(s.save).not.toHaveBeenCalled();
    expect(s.left.has("a.md")).toBe(true);
  });

  it("자동 저장을 꺼도 저장 안 한 문서가 없으면 true", async () => {
    const s = store([]);
    expect(await flushDocs(["a.md"], { ...s, autosave: false })).toBe(true);
  });

  it("저장해도 남은 문서(충돌·저장 실패)가 있으면 false", async () => {
    const s = store(["a.md", "b.md"], ["b.md"]);
    expect(await flushDocs(["a.md", "b.md"], { ...s, autosave: true })).toBe(false);
    expect(s.left.has("a.md")).toBe(false);
  });
});

describe("노드 안의 저장 안 한 문서(unsavedInNode)", () => {
  it("노드 노트 자신", () => {
    expect(unsavedInNode(["Work/a.md"], "Work/a")).toBe("Work/a.md");
  });

  it("하위 노트", () => {
    expect(unsavedInNode(["Other/x.md", "Work/a/b/c.md"], "Work/a")).toBe("Work/a/b/c.md");
  });

  it("워크스페이스(맨 위 노드)도 같다", () => {
    expect(unsavedInNode(["Work/a.md"], "Work")).toBe("Work/a.md");
  });

  it("이름이 앞부분만 같은 형제나 다른 노드의 문서는 아니다", () => {
    expect(unsavedInNode(["Work/ab.md", "Work/ab/c.md", "Other/a.md"], "Work/a")).toBeUndefined();
  });

  it("저장 안 한 문서가 없으면 undefined", () => {
    expect(unsavedInNode([], "Work/a")).toBeUndefined();
  });
});

describe("로그아웃하면 사라질 것(logoutLoss)", () => {
  it("저장 안 한 것도 못 보낸 것도 없으면 null(묻지 않는다)", () => {
    expect(logoutLoss({ dirty: [], files: [], queued: 0 })).toBeNull();
  });

  it("뒤 탭의 저장 안 한 노트도 센다", () => {
    expect(logoutLoss({ dirty: ["a.md", "b.md"], files: [], queued: 0 })).toEqual({ unsaved: ["a.md", "b.md"], queued: 0 });
  });

  it("저장 안 한 그림(데이터 파일)도 센다", () => {
    expect(logoutLoss({ dirty: ["a.md"], files: ["a.draw.json"], queued: 0 })).toEqual({ unsaved: ["a.md", "a.draw.json"], queued: 0 });
  });

  it("저장은 다 됐어도 못 보낸 오프라인 저장분이 있으면 묻는다", () => {
    expect(logoutLoss({ dirty: [], files: [], queued: 3 })).toEqual({ unsaved: [], queued: 3 });
  });
});

describe("이름의 정규화가 다른 노드", () => {
  const [nfc, nfd] = ["W/가나".normalize("NFC"), "W/가나".normalize("NFD")];

  it("주소의 NFC 로 연 문서도 트리의 NFD 노드 안이다. 주는 것은 열린 문서의 경로 그대로다", () => {
    expect(unsavedInNode([`${nfc}.md`], nfd)).toBe(`${nfc}.md`);
    expect(unsavedInNode([`${nfd}/다.md`], nfc)).toBe(`${nfd}/다.md`);
    expect(unsavedInNode([`${nfc}다.md`], nfd)).toBeUndefined();
  });

  it("저장 중인 것을 기다리고, 남은 것을 저장하고, 대기열도 본다", async () => {
    const saving = new Set([`${nfc}.md`]);
    const dirty = new Set([`${nfc}.md`]);
    const flush = vi.fn(async (paths: string[]) => paths.forEach((p) => dirty.delete(p)));
    setTimeout(() => saving.clear(), 120);
    expect(await unsavedAfterSaving(nfd, { dirty: () => [...dirty], saving: () => [...saving], flush })).toBeUndefined();
    expect([flush.mock.calls, saving.size]).toEqual([[[[`${nfc}.md`]]], 0]);
    expect(await unsentAfterSending(nfd, { pending: async () => [`${nfc}.md`], sending: () => false, send: async () => {} })).toBe(`${nfc}.md`);
  });
});

describe("진행 중인 저장을 기다린 뒤 판정하기(unsavedAfterSaving)", () => {
  /** Workspace 의 save 처럼 저장 중인 문서에는 바로 돌아온다. finish 가 그 저장을 끝낸다 */
  const busy = (path: string) => {
    const dirty = new Set([path]);
    const saving = new Set([path]);
    const save = vi.fn(async (p: string) => {
      if (!saving.has(p)) dirty.delete(p);
    });
    return {
      dirty,
      saving,
      save,
      finish: (ok: boolean) => {
        saving.delete(path);
        if (ok) dirty.delete(path);
      },
      steps: {
        dirty: () => [...dirty],
        saving: () => [...saving],
        flush: (paths: string[]) => flushDocs(paths, { dirty: (p) => dirty.has(p), autosave: true, save }),
      },
    };
  };

  it("치자마자 부르면 먼저 시작한 저장이 끝나기를 기다린다", async () => {
    const b = busy("W/a.md");
    setTimeout(() => b.finish(true), 120);
    expect(await unsavedAfterSaving("W/a", b.steps)).toBeUndefined();
    expect(b.save).not.toHaveBeenCalled();
  });

  it("저장하는 사이 더 친 글은 이어서 저장한다", async () => {
    const b = busy("W/a/b.md");
    setTimeout(() => b.finish(false), 120);
    expect(await unsavedAfterSaving("W/a", b.steps)).toBeUndefined();
    expect(b.save.mock.calls).toEqual([["W/a/b.md"]]);
  });

  it("저장이 실패하거나 충돌하면 그 문서를 준다. 자동 저장을 껐어도 같다", async () => {
    const stuck = { dirty: () => ["W/a.md"], saving: () => [] };
    expect(await unsavedAfterSaving("W/a", { ...stuck, flush: async () => false })).toBe("W/a.md");
  });

  it("끝나지 않는 저장에 묶이지 않는다", async () => {
    const b = busy("W/a.md");
    expect(await unsavedAfterSaving("W/a", b.steps, 150)).toBe("W/a.md");
    await new Promise((r) => setTimeout(r, 100));
    expect(b.save).not.toHaveBeenCalled();
    // 새로 시작한 저장이 끝나지 않을 때
    const hung = { dirty: () => ["W/a.md"], saving: () => [], flush: () => new Promise(() => {}) };
    expect(await unsavedAfterSaving("W/a", hung, 150)).toBe("W/a.md");
  });

  it("저장하는 사이 자동 저장이 이어서 시작했으면 그것도 기다린다", async () => {
    const dirty = new Set(["W/a.md"]);
    const saving = new Set<string>();
    // 부른 저장은 자동 저장에 밀려 바로 돌아오고, 자동 저장은 조금 뒤 끝난다
    const flush = async () => {
      saving.add("W/a.md");
      setTimeout(() => (saving.clear(), dirty.clear()), 120);
    };
    expect(await unsavedAfterSaving("W/a", { dirty: () => [...dirty], saving: () => [...saving], flush })).toBeUndefined();
  });

  it("다른 노드의 저장은 기다리지도, 시키지도 않는다", async () => {
    const b = busy("W/other.md");
    const flush = vi.fn(b.steps.flush);
    expect(await unsavedAfterSaving("W/a", { ...b.steps, flush })).toBeUndefined();
    expect(flush).toHaveBeenCalledWith([]);
  });
});

describe("대기열에 남은 글을 먼저 보내기(unsentAfterSending)", () => {
  const queue = (paths: string[], sends: boolean) => {
    const send = vi.fn(async () => {
      if (sends) paths = [];
    });
    return { pending: async () => paths, sending: () => false, send };
  };

  it("그 노드의 글이 없으면 보내지 않는다", async () => {
    const q = queue(["W/other.md"], true);
    expect(await unsentAfterSending("W/a", q)).toBeUndefined();
    expect(q.send).not.toHaveBeenCalled();
  });

  it("보내지면 undefined, 남으면 그 문서", async () => {
    expect(await unsentAfterSending("W/a", queue(["W/a/b.md"], true))).toBeUndefined();
    expect(await unsentAfterSending("W/a", queue(["W/a/b.md"], false))).toBe("W/a/b.md");
  });

  it("이미 보내는 중이면 끝나기를 기다리고, 끝나지 않으면 남은 문서를 준다", async () => {
    let sending = true;
    const q = { ...queue(["W/a.md"], true), sending: () => sending };
    setTimeout(() => (sending = false), 120);
    expect(await unsentAfterSending("W/a", q)).toBeUndefined();
    const hung = { ...queue(["W/a.md"], true), sending: () => true };
    expect(await unsentAfterSending("W/a", hung, 150)).toBe("W/a.md");
    await new Promise((r) => setTimeout(r, 100));
    expect(hung.send).not.toHaveBeenCalled();
  });
});

describe("잠금을 푼 뒤", () => {
  it("대기분을 다 보낸 다음에 초안을 저장한다", async () => {
    const log: string[] = [];
    let sent = false;
    await resumeAfterUnlock({
      send: async () => {
        await new Promise((r) => setTimeout(r, 5));
        sent = true;
        log.push("send");
      },
      // 보내는 사이 저장 안 한 것이 달라질 수 있다 — 보낸 뒤에 본다
      dirty: () => (sent ? ["W/글.md"] : []),
      save: (p) => log.push(p),
    });
    expect(log).toEqual(["send", "W/글.md"]);
  });

  it("확장자가 대문자인 노드 노트도 그 노드의 글이다", () => {
    expect(unsavedInNode(["W/글.MD"], "W/글")).toBe("W/글.MD");
    expect(unsavedInNode(["W/글자.md"], "W/글")).toBeUndefined();
  });
});

describe("내보내도 되는지(exportBlocker)", () => {
  const clean: ExportSteps = {
    notes: { dirty: () => [], saving: () => [], flush: async () => true },
    drawings: { flush: async () => true, unsaved: () => [] },
    outbox: { pending: async () => [], sending: () => false, send: async () => {} },
  };
  const drawing = (path: string, ...owners: string[]): ExportSteps => ({
    ...clean,
    drawings: { flush: async () => false, unsaved: () => [{ path, owners }] },
  });

  it("남은 것이 없으면 막지 않는다. 기기 볼트는 대기열을 보지 않는다", async () => {
    expect(await exportBlocker("W/a", clean)).toBeUndefined();
    expect(await exportBlocker("W/a", { ...clean, outbox: null })).toBeUndefined();
  });

  it("저장하지 못한 노트와 보내지 못한 노트", async () => {
    expect(await exportBlocker("W/a", { ...clean, notes: { ...clean.notes, dirty: () => ["W/a.md"] } })).toEqual({ path: "W/a.md", why: "unsaved" });
    expect(await exportBlocker("W/a", { ...clean, outbox: { ...clean.outbox!, pending: async () => ["W/a/b.md"] } })).toEqual({
      path: "W/a/b.md",
      why: "unsent",
    });
  });

  it("저장하지 못한 그림은 노드 노트나 하위 노트가 열었거나 노드 안에 있을 때 막는다", async () => {
    const P = "W/첨부/s.excalidraw.json";
    const blocked = { path: P, why: "unsaved" };
    expect(await exportBlocker("W/a", drawing(P, "W/a.md"))).toEqual(blocked);
    expect(await exportBlocker("W/a", drawing(P, "W/other.md", "W/a/b.md"))).toEqual(blocked);
    expect(await exportBlocker("W/첨부", drawing(P))).toEqual(blocked);
    expect(await exportBlocker("W/a", drawing(P, "W/other.md"))).toBeUndefined();
  });

  it("그림을 저장한 뒤에 본다. 끝나지 않는 저장에 묶이지 않는다", async () => {
    let left = [{ path: "W/s.json", owners: ["W/a.md"] }];
    const saved = { flush: async () => void (left = []), unsaved: () => left };
    expect(await exportBlocker("W/a", { ...clean, drawings: saved })).toBeUndefined();
    const hung = { flush: () => new Promise(() => {}), unsaved: () => [{ path: "W/s.json", owners: ["W/a.md"] }] };
    expect(await exportBlocker("W/a", { ...clean, drawings: hung }, 100)).toEqual({ path: "W/s.json", why: "unsaved" });
  });
});

describe("저장을 기다리는 동안(settleGate)", () => {
  const later = (ms: number, v: boolean) => () => new Promise<boolean>((r) => setTimeout(() => r(v), ms));

  it("같은 노드는 다시 받지 않고, 끝나면 다시 받는다. 다른 노드는 받는다", async () => {
    const gate = settleGate(() => () => {});
    const again = vi.fn(async () => false);
    const first = gate("W/가".normalize("NFD"), later(80, false));
    expect(await gate("W/가".normalize("NFC"), again)).toBe(true);
    expect(again).not.toHaveBeenCalled();
    expect(await gate("W/나", async () => false)).toBe(false);
    expect(await first).toBe(false);
    expect(await gate("W/가", again)).toBe(false);
  });

  it("오래 걸릴 때만 알리고 끝나면 걷는다. 실패해도 걷고 다시 받는다", async () => {
    const log: string[] = [];
    const gate = settleGate(() => (log.push("알림"), () => void log.push("걷음")), 40);
    await gate("W/a", later(5, false));
    expect(log).toEqual([]);
    await gate("W/a", later(120, true));
    expect(log).toEqual(["알림", "걷음"]);
    const failing = gate("W/a", () => new Promise((_, no) => setTimeout(() => no(new Error("x")), 80)));
    await expect(failing).rejects.toThrow("x");
    expect(log).toEqual(["알림", "걷음", "알림", "걷음"]);
    expect(await gate("W/a", async () => false)).toBe(false);
  });
});
