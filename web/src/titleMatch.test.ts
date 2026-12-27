import { describe, expect, it } from "vitest";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { LinkCandidate } from "./Editor";
import { wikilinkSource } from "./editorCommands";
import { TitleMatcher } from "./titleMatch";

const names = (items: { label: string; detail?: string }[], q: string) => new TitleMatcher(items).rank(q).map((x) => x.item.label);
const of = (...labels: string[]) => labels.map((label) => ({ label }));

describe("제목으로 거르기", () => {
  it("초성과 섞어 쓴 것으로 찾는다", () => {
    expect(names(of("회의록", "회의 자료", "일기"), "ㅎㅇㄹ")).toEqual(["회의록"]);
    expect(names(of("회의록", "하이라이트"), "회ㅇㄹ")).toEqual(["회의록"]);
  });

  it("글자 그대로 → 초성 → 받침을 넘겨 읽은 것 순서다", () => {
    // 그대로 맞는 이름이 길고 뒤에서 맞아도 앞이다
    expect(names(of("회의", "아주 긴 이름의 노트 ㅎㅇ"), "ㅎㅇ")).toEqual(["아주 긴 이름의 노트 ㅎㅇ", "회의"]);
    expect(names(of("회의록", "동서 횡령"), "횡ㄹ")).toEqual(["동서 횡령", "회의록"]);
  });

  it("초성은 이름에서만 맞추고, 함께 적은 보통 낱말은 폴더에서도 맞는다", () => {
    const items = [
      { label: "회의록", detail: "업무/팀" },
      { label: "회의록", detail: "개인" },
      { label: "메모", detail: "회의록" },
    ];
    expect(new TitleMatcher(items).rank("ㅎㅇㄹ").map((x) => x.item.detail)).toEqual(["업무/팀", "개인"]);
    expect(new TitleMatcher(items).rank("업무 ㅎㅇㄹ").map((x) => x.item.detail)).toEqual(["업무/팀"]);
  });

  it("NFD 로 저장된 이름을 글자로도 초성으로도 찾는다", () => {
    const nfd = "회의록".normalize("NFD");
    expect(names(of(nfd), "회의")).toEqual([nfd]);
    expect(names(of(nfd), "ㅎㅇㄹ")).toEqual([nfd]);
  });

  it("자음이 없는 검색어의 순서는 그대로다(이름에서 앞쪽에 맞은 것이 먼저, 폴더에서만 맞은 것은 뒤)", () => {
    const items = [{ label: "b", detail: "plan" }, { label: "my plan" }, { label: "plan" }, { label: "p-l-a-n" }, { label: "other" }];
    expect(names(items, "plan")).toEqual(["plan", "my plan", "p-l-a-n", "b"]);
  });

  // 빠른 열기는 최근에 연 순서로 넘긴다. 점수가 다르면 최근에 열었어도 뒤다
  it("점수가 같으면 받은 차례를 지킨다", () => {
    const items = ["지난 회의", "회의 나", "회의 가", "회의 다"].map((label) => ({ label }));
    expect(names(items, "회의")).toEqual(["회의 나", "회의 가", "회의 다", "지난 회의"]);
    expect(names(items, "ㅎㅇ")).toEqual(["회의 나", "회의 가", "회의 다", "지난 회의"]);
  });
});

describe("[[ 제안", () => {
  const candidates: LinkCandidate[] = [{ label: "회의 그림.png", attachment: true }, { label: "회의록", detail: "업무" }, { label: "일기".normalize("NFD") }];
  const ask = (text: string) =>
    wikilinkSource(() => candidates)(new CompletionContext(EditorState.create({ doc: text }), text.length, false)) as CompletionResult | null;

  it("초성이면 우리가 거르고, 문서가 첨부보다 앞이다(![[ 는 반대)", () => {
    const r = ask("[[ㅎㅇ")!;
    expect(r.filter).toBe(false);
    expect(r.options.map((o) => o.label)).toEqual(["회의록", "회의 그림.png"]);
    expect(ask("![[ㅎㅇ")!.options.map((o) => o.label)).toEqual(["회의 그림.png", "회의록"]);
  });

  it("보통 글자면 CodeMirror 가 거르고, 홀자음이 들어오면 다시 묻는다", () => {
    const r = ask("[[회")!;
    expect(r.filter).toBeUndefined();
    const valid = r.validFor as RegExp;
    expect(valid.test("회의")).toBe(true);
    expect(valid.test("회ㅇ")).toBe(false);
  });

  it("NFD 이름도 친 글자(NFC)로 맞는다", () => {
    expect(ask("[[일")!.options.map((o) => o.label)).toContain("일기");
  });
});
