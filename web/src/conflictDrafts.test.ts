// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictDrafts, restoreConflict } from "./conflictDrafts";
import { setConflict, setDraft, docKeyOf, upsertDoc, type DocStore, type NewDoc } from "./openDocs";

const doc = (path: string, text: string): NewDoc => ({ path, saved: text, draft: text, hash: `h:${text}`, generated: false });
const open = (path: string, saved: string, draft: string, conflict: boolean, s: DocStore = {}): DocStore => {
  const next = upsertDoc(s, doc(path, saved));
  const typed = setDraft(next, path, draft, docKeyOf(next[path]!.doc));
  return conflict ? setConflict(typed, path, { currentHash: "h:서버" }) : typed;
};

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
});

describe("충돌한 내 글을 이 탭에 남긴다", () => {
  it("충돌한 노트의 글만 남기고, 새로 고친 뒤(새 객체) 그대로 준다", () => {
    const d = new ConflictDrafts();
    d.follow(open("W/b.md", "나", "나 더 침", false, open("W/a.md", "원래", "내 글", true)));
    vi.advanceTimersByTime(500);
    const after = new ConflictDrafts();
    expect(after.paths()).toEqual(["W/a.md"]);
    expect(after.take("W/a.md")).toEqual({ draft: "내 글", saved: "원래", hash: "h:원래" });
    expect(after.take("W/b.md")).toBeNull();
  });

  it("떠나는 순간 아직 적지 않은 것도 적는다", () => {
    const d = new ConflictDrafts();
    d.follow(open("W/a.md", "원래", "내 글", true));
    d.follow(open("W/a.md", "원래", "내 글 더", true));
    d.flush();
    expect(new ConflictDrafts().take("W/a.md")?.draft).toBe("내 글 더");
  });

  it("정리했거나 탭을 닫았으면 지운다. 아직 열지 않은 것은 지우지 않는다", () => {
    const d = new ConflictDrafts();
    d.follow(open("W/b.md", "나", "내 나", true, open("W/a.md", "가", "내 가", true)));
    d.flush();
    const next = new ConflictDrafts();
    next.follow({});
    next.flush();
    expect(next.paths()).toEqual(["W/a.md", "W/b.md"]);
    d.follow(open("W/a.md", "가", "내 가", false));
    d.flush();
    expect(new ConflictDrafts().paths()).toEqual([]);
  });

  it("담지 못할 만큼 커도 던지지 않는다", () => {
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota");
    });
    const d = new ConflictDrafts();
    d.follow(open("W/a.md", "원래", "내 글", true));
    expect(() => d.flush()).not.toThrow();
    set.mockRestore();
  });

  it("노트를 열 때 한 번만 되살리고, 정리한 뒤에는 남지 않는다", () => {
    const first = new ConflictDrafts();
    first.follow(open("W/a.md", "원래", "내 글", true));
    first.flush();
    const d = new ConflictDrafts();
    expect([d.waiting("W/a.md"), d.waiting("W/b.md")]).toEqual([true, false]);
    const back = d.restore({}, upsertDoc({}, doc("W/a.md", "서버")));
    expect(back["W/a.md"]!.conflict).toEqual({ currentHash: "h:서버" });
    expect(d.waiting("W/a.md")).toBe(false);
    const done = setConflict(back, "W/a.md", null);
    d.follow(done);
    d.flush();
    expect(d.paths()).toEqual([]);
    expect(d.restore({}, done)).toBe(done);
  });

  it("그사이 지워진 노트는 지워진 충돌로 되살린다", () => {
    const first = new ConflictDrafts();
    first.follow(open("W/a.md", "원래", "내 글", true));
    first.flush();
    const d = new ConflictDrafts();
    const kept = d.takeMissing("W/a.md")!;
    expect(d.takeMissing("W/b.md")).toBeNull();
    const back = d.restore({}, upsertDoc({}, { path: "W/a.md", generated: false, ...kept }));
    expect(back["W/a.md"]).toMatchObject({ doc: { draft: "내 글", hash: "h:원래" }, conflict: { currentHash: null } });
  });

  it("그사이 옮겨진 노트의 글은 따라간다", () => {
    const first = new ConflictDrafts();
    first.follow(open("W/a.md", "원래", "내 글", true));
    first.flush();
    const d = new ConflictDrafts();
    d.move("W/a.md", "W/c.md");
    expect(d.paths()).toEqual(["W/c.md"]);
  });

  describe("되살리기", () => {
    const kept = { draft: "내 글", saved: "원래", hash: "h:원래" };
    const load = (text: string) => upsertDoc({}, doc("W/a.md", text));

    it("서버의 글이 다르면 충돌한 채로 되살린다", () => {
      expect(restoreConflict(load("서버"), "W/a.md", kept)["W/a.md"]).toMatchObject({
        doc: { draft: "내 글", saved: "원래", hash: "h:원래" },
        conflict: { currentHash: "h:서버" },
        save: { kind: "conflict" },
      });
    });

    it("서버의 글이 갈라진 그 글이면 저장 안 한 글로만 되살린다", () => {
      expect(restoreConflict(load("원래"), "W/a.md", kept)["W/a.md"]).toMatchObject({ doc: { draft: "내 글", saved: "원래" }, conflict: null });
    });

    it("서버가 이미 내 글이면 아무것도 하지 않는다", () => {
      const s = load("---\nedited: 2026-01-01T00:00:00Z\n---\n내 글");
      expect(restoreConflict(s, "W/a.md", kept)).toBe(s);
    });
  });
});
