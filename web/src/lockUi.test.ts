import { describe, expect, it } from "vitest";
import { copyBeside, locksOf } from "./lockUi";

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

it("사본은 잠근 노드 옆에 둔다", () => {
  expect(copyBeside("W/A/깊이/하위.md", "W/A.md")).toBe("W/하위.md");
  expect(copyBeside("W/A.md", "W/A.md")).toBe("W/A.md");
  expect(copyBeside("W/A.md", "W.md")).toBeNull();
});
