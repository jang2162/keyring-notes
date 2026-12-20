import { describe, expect, it } from "vitest";
import { mergeNotes } from "./mergeNotes";

const T1 = "2026-12-20T01:00:00Z";
const T2 = "2026-12-20T02:00:00Z";
const T3 = "2026-12-20T03:00:00Z";
/** 속성 하나와 본문 두 줄. 서버는 수정 시각을 앞머리의 끝에 적는다 */
const note = (status: string, edited: string | null, body = "위\n가운데\n아래") =>
  `---\ntags: [일]\nstatus: ${status}\n${edited ? `edited: ${edited}\n` : ""}---\n${body}\n`;

describe("노트의 3방향 병합", () => {
  it.each([
    ["처음 생길 때", null, null, T2],
    ["바뀔 때", T1, T1, T2],
    ["양쪽 다 바뀔 때", T1, T2, T3],
    ["이쪽이 더 늦을 때", T1, T3, T2],
  ])("마지막 속성을 고치는 동안 저장된 노트와 합친다. 수정 시각이 %s", (_, base, mine, theirs) => {
    const latest = [mine ?? "", theirs].sort().at(-1)!;
    expect(mergeNotes(note("초안", base), note("끝", mine), note("초안", theirs, "위\n가운데\n아래 에이전트"))).toBe(
      note("끝", latest, "위\n가운데\n아래 에이전트"),
    );
    expect(
      mergeNotes(
        note("초안", base, "위 사람\n가운데\n아래"),
        note("끝", mine, "위 사람 더\n가운데\n아래"),
        note("초안", theirs, "위 사람\n가운데\n아래 에이전트"),
      ),
    ).toBe(note("끝", latest, "위 사람 더\n가운데\n아래 에이전트"));
  });

  it("앞머리가 없던 노트에 이쪽이 속성을 붙이고 서버가 시각을 적었어도 합친다", () => {
    expect(mergeNotes("글\n", "---\nstatus: 끝\n---\n글\n", `---\nedited: ${T1}\n---\n글\n`)).toBe(`---\nstatus: 끝\nedited: ${T1}\n---\n글\n`);
  });

  it("한쪽만 고쳤으면 그쪽 글을 글자 그대로 준다. 시각이 더 늦은 쪽이 아니어도 같다", () => {
    const [old, next] = [note("초안", T3), note("초안", T1, "위\n새 글")];
    expect(mergeNotes(old, old, next)).toBe(next);
    expect(mergeNotes(old, next, old)).toBe(next);
    // 더 친 것이 없으면 시각만 달라 저장 안 한 글로 보이지 않는다
    expect(mergeNotes(note("초안", T1), note("초안", T3), note("초안", T2, "에이전트"))).toBe(note("초안", T2, "에이전트"));
  });

  it("같은 속성을 다르게 고쳤으면 합치지 않는다", () => {
    expect(mergeNotes(note("초안", T1), note("끝", T1), note("보류", T2))).toBeNull();
  });
});
