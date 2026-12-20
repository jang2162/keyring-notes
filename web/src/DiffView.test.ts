import { describe, expect, it } from "vitest";
import { diffRows } from "./DiffView";

const kinds = (before: string, after: string) => diffRows(before, after).map((r) => `${r.kind}:${r.text}`);

describe("줄 단위 비교", () => {
  it("바뀐 줄만 지움·추가로 보인다", () => {
    expect(kinds("a\nb\nc\n", "a\nB\nc\n")).toEqual(["ctx:a", "del:b", "add:B", "ctx:c"]);
  });

  it("끝에 줄을 더하면 앞의 마지막 줄은 그대로다(파일 끝에 줄바꿈이 없던 글)", () => {
    expect(kinds("a\nb", "a\nb\n\nc")).toEqual(["ctx:a", "ctx:b", "add:", "add:c"]);
  });

  it("앞 버전이 없으면 전부 추가다", () => {
    expect(kinds("", "a\nb")).toEqual(["add:a", "add:b"]);
  });

  it("바뀌지 않은 긴 구간은 앞뒤 세 줄만 남기고 접는다", () => {
    const mid = Array.from({ length: 12 }, (_, i) => `m${i}`).join("\n");
    const rows = diffRows(`a\n${mid}\nz\n`, `A\n${mid}\nZ\n`);
    expect(rows.filter((r) => r.kind === "ctx").map((r) => r.text)).toEqual(["m0", "m1", "m2", "m9", "m10", "m11"]);
    expect(rows.filter((r) => r.kind === "fold")).toHaveLength(1);
  });
});
