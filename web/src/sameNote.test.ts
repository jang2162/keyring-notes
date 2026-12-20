import { describe, expect, it } from "vitest";
import { keptText, sameNote } from "./sameNote";

const lines = (n: number, of: (i: number) => string) => Array.from({ length: n }, (_, i) => of(i + 1)).join("\n");
const MEETING = `# 주간 회의

배포는 금요일로 미룬다. 결제 화면의 오류를 먼저 고친다.
- 로그인 개선은 민수가 맡는다
- 문서 정리는 다음 주에 나눈다`;
const RECIPE = `# 된장찌개

멸치로 국물을 내고 된장을 두 숟갈 푼다.
- 두부는 마지막에 넣는다
- 애호박과 양파를 먼저 익힌다`;

describe("같은 노트의 새 글인가", () => {
  it.each([
    ["한 줄을 고침", "내일 장보기", "모레 장보기"],
    ["한 줄에 덧붙임", "회의", "회의록 정리\n다음 주 일정까지 적는다"],
    ["가운데 한 글자", "가나다", "가라다"],
    ["두 줄에서 한 줄을 지움", "우유 사기\n빵 사기", "빵 사기"],
    ["거의 다 지우고 한 줄만 남김", MEETING, "- 로그인 개선은 민수가 맡는다"],
    ["줄의 순서만 바꿈", MEETING, MEETING.split("\n").reverse().join("\n")],
    ["60줄 가운데 몇 줄", lines(60, (i) => `a 줄 ${i}`), lines(60, (i) => (i % 7 ? `a 줄 ${i}` : `새로 쓴 ${i * 31}`))],
    [
      "낱말의 절반 넘게 바꿈",
      MEETING,
      `# 이번 주 회의\n\n배포는 월요일에 한다. 결제 오류는 고쳤다.\n- 로그인 화면은 영희가 이어받는다\n- 설명서는 이달 안에 쓴다`,
    ],
    ["앞머리만 붙음", "메모", "---\nedited: 2026-12-20\n---\n메모"],
    ["글이 하나도 없는 앞머리", "---\na: 1\n---\n", "---\nb: 2\n---\n"],
  ])("%s: 같은 노트다", (_, before, after) => expect(sameNote(before, after)).toBe(true));

  it.each([
    ["다른 글", MEETING, RECIPE],
    ["짧은 두 노트", "장보기 목록", "치과 예약"],
    ["짧은 노트 자리에 긴 노트", "치과 예약", RECIPE],
    ["글을 모두 지운 노트 자리에 온 노트", "", RECIPE],
    ["앞머리는 같고 본문이 다름", `---\ntags: [일]\nicon: 📌\n---\n${MEETING}`, `---\ntags: [일]\nicon: 📌\n---\n${RECIPE}`],
  ])("%s: 다른 노트다", (_, before, after) => expect(sameNote(before, after)).toBe(false));

  it("틀이 같아 글이 많이 겹치는 다른 노트는 가르지 못하고 이어 쓴다", () => {
    const form = (who: string) => `# 면담 기록\n\n이름: ${who}\n요즘 하는 일:\n어려운 점:\n다음에 이야기할 것:`;
    expect(sameNote(form("민수"), form("영희"))).toBe(true);
  });

  it("아주 긴 노트도 오래 걸리지 않는다", () => {
    const long = (seed: number) => lines(60_000, (i) => `${((i * seed) % 999_983).toString(36)} 줄의 글 ${((i * 7 * seed) % 999_979).toString(36)}`);
    const a = long(48_271);
    const start = performance.now();
    expect(keptText(a, `${a}\n끝`)).toBe(1);
    // 부하가 있는 기계에서도 넉넉하다. 글자 수의 제곱이면 몇 분이 걸린다
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
