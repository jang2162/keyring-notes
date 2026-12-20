import { describe, expect, it } from "vitest";
import { mergeNotes } from "./mergeNotes";
import { otherNote } from "./sameNote";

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

  it("잠긴 다른 노트가 왔어도 합치지 않는다. 치던 줄이 남은 같은 노트면 합치고 잠금은 온 글을 따른다", () => {
    const base = "---\nowner: old\n---\n앞 노트의 본문은 이렇게 생겼다\n\n끝줄:\n";
    const came = (tail: string) => `---\nowner: old\nlocked: true\n---\nzxcv qwer asdf tyui ghjk vbnm poiu lkjh mnbv rewq\n\n${tail}`;
    expect(mergeNotes(base, base.replace("old", "new"), came("uytr\n"))).toBeNull();
    expect(mergeNotes(base, base.replace("끝줄:", "끝줄: 친 글"), came("끝줄:\n"))).toBe(came("끝줄: 친 글\n"));
  });
});

describe("그 자리에 다른 노트가 왔을 때", () => {
  const A = "# 산행 기록\n\n산에 오르며 본 나무와 바위\n\n내려오는 길에 주운 도토리\n";
  const B = "# 가계부\n\n장부에 적은 지출과 수입 내역\n\n이번 달에는 책을 많이 샀다\n";
  const memo = (text: string) => text.replace(/\n$/, "\n\n## 메모\n");

  it.each([
    ["끝에 덧붙인 문단", A, `${A}\n친 글\n`, B],
    ["맨 앞에 더한 줄", `---\nstatus: 가\n---\n\n${A}`, `---\nstatus: 가\n---\n친 글\n\n${A}`, `---\nstatus: 나\n---\n\n${B}`],
    ["제목만 같을 때 그 아래에 덧붙인 글", memo(A), `${memo(A)}\n친 글\n`, memo(B)],
    ["같은 제목을 고친 것", memo(A), memo(A).replace("## 메모", "## 메모 더"), memo(B)],
    ["앞머리만 고친 것", `---\nowner: old\n---\n${A}`, `---\nowner: new\n---\n${A}`, `---\nowner: old\n---\n${B}`],
  ])("%s은 합치지 않는다", (_, base, mine, theirs) => {
    expect(mergeNotes(base, mine, theirs)).toBeNull();
  });

  it("치던 줄이나 이웃한 글줄이 남았으면 나머지가 모두 다시 쓰였어도 합친다. 앞머리도 함께 합친다", () => {
    // 빈 줄의 수가 다르면 merge3 이 맞닿은 변경으로 본다
    const [base, theirs] = [`${A}\n끝줄:\n`, `${B}\n끝줄:\n`];
    expect(otherNote(base, theirs)).toBe(true);
    expect(mergeNotes(base, base.replace("끝줄:", "끝줄: 친 글"), theirs)).toBe(theirs.replace("끝줄:", "끝줄: 친 글"));
    expect(mergeNotes(base, `${base}\n친 글\n`, theirs)).toBe(`${theirs}\n친 글\n`);
    const head = (status: string, text: string) => `---\nstatus: ${status}\n---\n${text}`;
    expect(mergeNotes(head("가", base), head("나", `${base}\n친 글\n`), head("가", theirs))).toBe(head("나", `${theirs}\n친 글\n`));
  });

  it("이웃은 바로 앞뒤의 글줄만 본다. 제목 너머는 보지 않는다", () => {
    const [base, theirs] = [`${A}\n끝줄:\n`, `${B}\n끝줄:\n`];
    expect(mergeNotes(base, base.replace("내려오는", "친 글\n\n내려오는"), theirs)).toBeNull();
    // 뒤의 글줄이 남았다
    const lead = (text: string) => `첫줄:\n\n${text}`;
    expect(mergeNotes(lead(A), `친 글\n\n${lead(A)}`, lead(B))).toBe(`친 글\n\n${lead(B)}`);
    const under = (text: string) => `${text}\n끝줄:\n\n## 메모\n`;
    const [long, other] = [under(`${A}\n능선에서 만난 사람들과 나눠 먹은 김밥\n`), under(`${B}\n다음 주에는 교통 요금을 따로 정리한다\n`)];
    expect(otherNote(long, other)).toBe(true);
    expect(mergeNotes(long, `${long}\n친 글\n`, other)).toBeNull();
  });

  it("고친 곳이 둘인데 하나만 남았으면 합치지 않는다", () => {
    const base = `끝줄:\n\n${A}`;
    const theirs = `끝줄:\n\n${B}`;
    expect(mergeNotes(base, base.replace("끝줄:", "끝줄: 친 글"), theirs)).toBe(theirs.replace("끝줄:", "끝줄: 친 글"));
    expect(mergeNotes(base, `${base.replace("끝줄:", "끝줄: 친 글")}\n또 친 글\n`, theirs)).toBeNull();
  });

  it("글이 10% 넘게 남았으면 이웃을 보지 않고 겹치는지만 본다", () => {
    const theirs = A.replace("내려오는 길에 주운 도토리", "에이전트가 다시 쓴 문단");
    expect(mergeNotes(A, `${A}\n친 글\n`, theirs)).toBe(`${theirs}\n친 글\n`);
  });

  it("이쪽이 고친 것이 없으면 온 글이다. 빈 노트를 채웠거나 비운 것은 같은 노트다", () => {
    expect(mergeNotes(A, A, B)).toBe(B);
    const [empty, full] = ["---\nowner: old\n---\n", "---\nowner: old\n---\n채운 본문\n"];
    expect(mergeNotes(empty, empty.replace("old", "new"), full)).toBe(full.replace("old", "new"));
    expect(mergeNotes(full, full.replace("old", "new"), empty)).toBe(empty.replace("old", "new"));
  });
});
