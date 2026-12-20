import { describe, expect, it } from "vitest";
import { choseongMatch, choseongTitle, choseongWords } from "../src/choseong.js";

/** 낱말 하나짜리 검색어가 제목에서 맞는 자리(-1 은 없음)와 받침을 넘겨 읽었는지 */
const match = (query: string, title: string) => {
  const words = choseongWords(query);
  expect(words).toHaveLength(1);
  return choseongMatch(words![0], choseongTitle(title));
};
const at = (query: string, title: string) => match(query, title)?.at ?? -1;

describe("초성 검색", () => {
  it("초성만으로 찾는다", () => {
    expect(at("ㅎㅇㄹ", "회의록")).toBe(0);
    expect(at("ㅎㅇㄹ", "3월 회의록")).toBe(2);
    expect(at("ㅎㅇㄹ", "회의 자료")).toBe(-1);
  });

  it("완성된 글자와 섞어 쓴다. 완성된 글자는 그대로 맞아야 한다", () => {
    expect(at("회ㅇㄹ", "회의록")).toBe(0);
    expect(at("ㅎ의ㄹ", "회의록")).toBe(0);
    expect(at("하ㅇㄹ", "회의록")).toBe(-1);
    expect(at("회으ㄹ", "회의록")).toBe(-1);
  });

  it("된소리는 예사소리와 다른 초성이다", () => {
    expect(at("ㄲㅂ", "꽃밭")).toBe(0);
    expect(at("ㄱㅂ", "꽃밭")).toBe(-1);
  });

  it("입력기가 겹받침 낱자로 합친 것은 두 초성으로 푼다", () => {
    expect(at("ㄳ", "검색")).toBe(0);
    expect(at("ㅄㅎ", "부산항")).toBe(0);
    expect(at("ㄶ", "나한")).toBe(0);
  });

  it("받침으로 붙은 자음은 다음 글자의 초성으로도 읽는다", () => {
    expect(match("횡ㄹ", "회의록")).toEqual({ at: 0, split: true });
    expect(match("주간횡ㄹ", "주간 회의록")).toEqual({ at: 0, split: true });
    // 겹받침은 뒤 자음만 넘긴다
    expect(match("값ㄹ", "갑사랑")).toEqual({ at: 0, split: true });
    expect(match("값ㄹ", "가사랑")).toBeNull();
    // 된소리 받침은 나누지 않는다
    expect(match("있ㅇ", "이쑤시개 있음")).toEqual({ at: 4, split: false });
    expect(match("있ㅅ", "이쑤시개")).toEqual({ at: 0, split: true });
    expect(match("있ㅅ", "잇솔")).toBeNull();
  });

  it("그대로 맞으면 받침을 넘겨 읽지 않는다", () => {
    expect(match("횡ㄷ", "회의도 횡단")).toEqual({ at: 3, split: false });
  });

  it("띄어쓰기는 건너뛰고 이어서 맞아야 한다", () => {
    expect(at("ㅈㄱㅎㅇㄹ", "주간 회의록")).toBe(0);
    expect(at("ㅈㅎ", "주간 회의록")).toBe(-1);
  });

  it("한글이 아닌 글자와 낱자로 된 이름도 그대로 맞춘다", () => {
    expect(at("q3ㅎㅇ", "Q3 회의")).toBe(0);
    expect(at("ㅋㅋ", "ㅋㅋ 모음")).toBe(0);
  });

  it("NFD 로 저장된 이름과 NFD 로 온 검색어도 찾는다", () => {
    expect(at("ㅎㅇㄹ", "회의록".normalize("NFD"))).toBe(0);
    expect(at("회ㅇㄹ".normalize("NFD"), "회의록")).toBe(0);
  });

  it("자음이 없으면 초성 검색이 아니다", () => {
    expect(choseongWords("회의록")).toBeNull();
    expect(choseongWords("meeting")).toBeNull();
    expect(choseongWords("ㅏㅣ")).toBeNull();
    expect(choseongWords("")).toBeNull();
    expect(choseongWords("업무 ㅎㅇ")).toEqual(["업무", "ㅎㅇ"]);
  });
});
