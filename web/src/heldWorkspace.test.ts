import { describe, expect, it } from "vitest";
import { currentWorkspace, holdsWorkspace } from "./heldWorkspace";
import { docKeyOf, setConflict, setDraft, upsertDoc, type DocStore } from "./openDocs";
import { emptyLayout, openIn } from "./panes";

const note = (s: DocStore, path: string, virtual = false) => upsertDoc(s, { path, saved: "글", hash: "h", draft: "글", generated: false, virtual });
const tabs = (...paths: string[]) => paths.reduce((l, p) => openIn(l, l.focused, p, { newTab: true }), emptyLayout());

describe("목록에서 빠진 워크스페이스에 머무르기", () => {
  it("보고 있는 노트가 있으면 머문다", () => {
    expect(holdsWorkspace(tabs("업무/a.md"), note({}, "업무/a.md"))).toBe(true);
  });

  it("뒤쪽 탭은 저장 안 한 글이나 알릴 것이 있을 때만 붙든다", () => {
    const l = tabs("업무/a.md", "업무/b.md");
    const docs = note({}, "업무/a.md");
    expect(holdsWorkspace(l, docs)).toBe(false);
    expect(holdsWorkspace(l, setDraft(docs, "업무/a.md", "쓰던 글", docKeyOf(docs["업무/a.md"].doc)))).toBe(true);
    expect(holdsWorkspace(l, setConflict(docs, "업무/a.md", { currentHash: null }))).toBe(true);
  });

  it("기억만 하는 탭(아직 읽지 않음), 노트 없는 노드, 빈 배치는 붙들지 않는다", () => {
    expect(holdsWorkspace(tabs("업무/a.md"), {})).toBe(false);
    expect(holdsWorkspace(tabs("업무/a.md"), note({}, "업무/a.md", true))).toBe(false);
    expect(holdsWorkspace(emptyLayout(), {})).toBe(false);
    expect(holdsWorkspace(undefined, {})).toBe(false);
  });
});

describe("보여 줄 워크스페이스", () => {
  const none = () => false;
  it("고른 것이 목록에 있으면 그것, 처음이면 목록의 첫 번째", () => {
    expect(currentWorkspace(["개인", "업무"], "업무", "개인", () => true)).toBe("업무");
    expect(currentWorkspace(["개인", "업무"], "", "", none)).toBe("개인");
    expect(currentWorkspace([], "업무", "", none)).toBe("");
  });

  it("트리를 받기 전에는 주소로 들어온 노트의 워크스페이스이고, 받은 뒤에도 그대로다", () => {
    expect(currentWorkspace(null, "", "", none, "업무")).toBe("업무");
    expect(currentWorkspace(null, "개인", "", none, "업무")).toBe("업무");
    expect(currentWorkspace(null, "개인", "", none)).toBe("");
    expect(currentWorkspace(["개인", "업무"], "", "업무", none, "업무")).toBe("업무");
  });

  it("고른 적이 없을 때 앞서는 이름이 생겨도 보던 것을 바꾸지 않는다", () => {
    expect(currentWorkspace(["가계부", "개인"], "", "개인", none)).toBe("개인");
  });

  it("보던 워크스페이스가 사라져도 머물러야 하면 남고, 아니면 목록의 첫 번째로 간다", () => {
    expect(currentWorkspace(["개인"], "", "업무", (w) => w === "업무")).toBe("업무");
    expect(currentWorkspace(["개인"], "업무", "업무", (w) => w === "업무")).toBe("업무");
    expect(currentWorkspace(["개인"], "업무", "업무", none)).toBe("개인");
  });

  it("이름을 바꾼 직후(트리를 받기 전)에는 탭이 옮겨 간 새 이름을 먼저 본다", () => {
    expect(currentWorkspace(["업무"], "일", "업무", (w) => w === "일")).toBe("일");
  });
});
