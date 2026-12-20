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

describe("잠금이 든 노트의 3방향 병합", () => {
  const S = `---\nstatus: 초안\nedited: ${T1}\n---\n글\n`;
  const L = `---\nstatus: 초안\nedited: ${T2}\nlocked: true\n---\n글\n`;
  const mineOn = (text: string) => text.replace("초안", "끝").replace("글\n", "글 더\n");
  const locks = (text: string | null) => text?.match(/^locked:/gm)?.length ?? 0;

  it("마지막 속성을 고치는 동안 잠기거나 풀려도 합친다. 잠금은 서버의 것을 따르고 한 번만 적힌다", () => {
    expect(mergeNotes(S, mineOn(S), L)).toBe(mineOn(L));
    const open = mergeNotes(L, mineOn(L), S.replace(T1, T3));
    expect(open).toBe(mineOn(S).replace(T1, T3));
    expect([locks(mergeNotes(S, mineOn(S), L)), locks(open)]).toEqual([1, 0]);
  });

  it("앞머리가 없던 노트도 같다. 잠금이 앞머리를 만들고 걷는다", () => {
    const [bare, locked] = ["글\n", "---\nlocked: true\n---\n글\n"];
    expect(mergeNotes(bare, "글 더\n", locked)).toBe("---\nlocked: true\n---\n글 더\n");
    expect(mergeNotes(locked, "---\nlocked: true\n---\n글 더\n", bare)).toBe("글 더\n");
    expect(mergeNotes(locked, "---\nstatus: 끝\nlocked: true\n---\n글\n", bare)).toBe("---\nstatus: 끝\n---\n글\n");
    expect(mergeNotes(bare, "---\nstatus: 끝\n---\n글\n", locked)).toBe("---\nstatus: 끝\nlocked: true\n---\n글\n");
  });

  it("양쪽이 함께 잠갔으면 한 번만, 이쪽만 잠갔으면 이쪽을 따른다", () => {
    const both = mergeNotes("글\n사이\n둘\n", "---\nlocked: true\n---\n글 더\n사이\n둘\n", "---\nlocked: true\n---\n글\n사이\n둘 더\n");
    expect(both).toBe("---\nlocked: true\n---\n글 더\n사이\n둘 더\n");
    expect(mergeNotes("글\n사이\n둘\n", "---\nlocked: true\n---\n글\n사이\n둘\n", "글\n사이\n둘 더\n")).toBe("---\nlocked: true\n---\n글\n사이\n둘 더\n");
  });

  it("잠금이 그대로면 적힌 모양(자리, 주석)을 건드리지 않는다", () => {
    const at = (body: string) => `---\nlocked: yes # 확정\nstatus: 초안\n---\n${body}`;
    expect(mergeNotes(at("가\n나\n다"), at("가1\n나\n다"), at("가\n나\n다2"))).toBe(at("가1\n나\n다2"));
  });

  it("그 자리에 다른 노트가 와 있으면 합치지 않는다. 이쪽이 고친 것이 없으면 온 글이다", () => {
    const base = "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n";
    const came = "---\nowner: old\n---\nzxcv qwer asdf tyui ghjk\n";
    expect(mergeNotes(base, base.replace("old", "new"), came)).toBeNull();
    expect(mergeNotes(base, base, came)).toBe(came);
  });

  it("빈 노트를 다른 곳에서 채웠거나 비웠으면 같은 노트로 보고 합친다", () => {
    const [empty, full] = ["---\nowner: old\n---\n", "---\nowner: old\n---\n채운 본문\n"];
    expect(mergeNotes(empty, empty.replace("old", "new"), full)).toBe(full.replace("old", "new"));
    expect(mergeNotes(full, full.replace("old", "new"), empty)).toBe(empty.replace("old", "new"));
  });
});
