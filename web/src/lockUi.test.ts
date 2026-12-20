import { describe, expect, it } from "vitest";
import { copyBeside, locksOf, lockToggled } from "./lockUi";
import type { OpenDoc } from "./openDocs";

const tree = [
  {
    path: "W",
    children: [
      { path: "W/A.md", locked: true as const },
      { path: "W/A", children: [{ path: "W/A/하위.md", locked: true as const }] },
      { path: "W/B.md" },
      { path: "W/B", children: [{ path: "W/B/속.md", locked: true as const }] },
    ],
  },
];

describe("locksOf", () => {
  const l = locksOf(tree);
  it("맨 위에서 잠근 노트를 답하고, 노트 없는 노드·첨부도 덮는다", () => {
    expect(l.by("W/A.md")).toBe("W/A.md");
    expect(l.by("W/A/하위.md")).toBe("W/A.md");
    expect(l.by("W/A/폴더/그림.png")).toBe("W/A.md");
    expect(l.by("W/B.md")).toBeNull();
    expect(l.by("W/AB.md")).toBeNull();
  });
  it("잠긴 것을 품은 노드는 옮기거나 지울 수 없다", () => {
    expect([l.fixed("W/A"), l.fixed("W/B"), l.fixed("W"), l.fixed("W/C")]).toEqual([true, true, true, false]);
    expect(locksOf([]).fixed("W")).toBe(false);
  });
});

describe("lockToggled", () => {
  const doc = (p: Partial<OpenDoc>): OpenDoc => ({ path: "W/A.md", saved: "글\n", draft: "글\n", hash: "h0", seq: 1, generated: false, ...p });
  const on = "---\nlocked: true\n---\n글\n";

  it("저장 안 한 글이 없으면 쓴 내용으로 바꾼다", () => {
    expect(lockToggled(doc({}), true, "글\n", on, "h1")).toMatchObject({ saved: on, draft: on, hash: "h1", seq: 2 });
  });
  it("푼 뒤 초안에는 쓰던 글이 남고 잠금은 저장본·초안 어디에도 없다", () => {
    const d = lockToggled(doc({ saved: on, draft: on + "더\n" }), false, on, "글\n", "h1");
    expect(d).toMatchObject({ saved: "글\n", draft: "글\n더\n", hash: "h1", seq: 2 });
  });
  it("고치는 사이 다른 창이 잠갔던 노트를 풀면 초안과 옛 해시를 둔다(다음 저장이 병합한다)", () => {
    const d = doc({ draft: "글\n더\n" });
    expect(lockToggled(d, false, "---\nlocked: true\nedited: x\n---\n글\n", "---\nedited: x\n---\n글\n", "h9")).toEqual(d);
  });
});

it("사본은 잠근 노드 옆에 둔다", () => {
  expect(copyBeside("W/A/깊이/하위.md", "W/A.md")).toBe("W/하위.md");
  expect(copyBeside("W/A.md", "W/A.md")).toBe("W/A.md");
  expect(copyBeside("W/A.md", "W.md")).toBeNull();
});
