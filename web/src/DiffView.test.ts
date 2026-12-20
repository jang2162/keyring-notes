import { describe, expect, it } from "vitest";
import { diffRows } from "./DiffView";

const kinds = (before: string, after: string) => diffRows(before, after).rows.map((r) => `${r.kind}:${r.text}`);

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
    const { rows } = diffRows(`a\n${mid}\nz\n`, `A\n${mid}\nZ\n`);
    expect(rows.filter((r) => r.kind === "ctx").map((r) => r.text)).toEqual(["m0", "m1", "m2", "m9", "m10", "m11"]);
    expect(rows.filter((r) => r.kind === "fold")).toHaveLength(1);
  });

  it("시간 안에 못 견주면 앞 글 전체 삭제와 뒤 글 전체 추가로, 빠지는 줄 없이 보인다", () => {
    const text = (p: string) => Array.from({ length: 200 }, (_, i) => `${p}${i}`);
    const [before, after] = [text("앞"), ["앞0", ...text("뒤")]];
    const { rows, rough } = diffRows(before.join("\n"), after.join("\n") + "\n", -1);
    expect(rough).toBe(true);
    expect(rows).toEqual([...before.map((t) => ({ kind: "del", text: t })), ...after.map((t) => ({ kind: "add", text: t }))]);
  });

  it("줄이 다 다른 긴 글도 한도 안에서 끝난다(한도가 없으면 8000줄에 몇 초가 걸린다)", () => {
    const text = (p: string) => Array.from({ length: 8000 }, (_, i) => `${p}${i}`).join("\n");
    const start = Date.now();
    const { rows, rough } = diffRows(text("앞"), text("뒤"), 50);
    expect(rough).toBe(true);
    expect(rows).toHaveLength(16000);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
