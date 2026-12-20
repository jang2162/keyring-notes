import { describe, expect, it } from "vitest";
import { analyze, linkParts, parseWidget, partsAt, renderWikiIndex, runWidget, type LinkPart } from "../src/index.js";
import { lockSafe, type LinkEdit } from "../src/linkEdits.js";

/** 격리할 조각을 ⟨ ⟩ 로 두른다 */
const seen = (parts: LinkPart[]) => parts.map((p) => (p.link ? `⟨${p.text}⟩` : p.text)).join("");
const ISOLATES = /[\u2066-\u2069]/;

describe("글의 방향 격리", () => {
  it("오른쪽에서 왼쪽으로 쓰는 글자가 있는 줄의 위키링크마다 나누고, 이으면 원문 그대로다", () => {
    for (const [from, to] of [
      ["[[W/שלום]] 100 200", "⟨[[W/שלום]]⟩ 100 200"],
      ["앞 [[שלום#절|별칭]] 1 ![[a.png]] 2", "앞 ⟨[[שלום#절|별칭]]⟩ 1 !⟨[[a.png]]⟩ 2"],
      // 링크의 이름이 바뀌기 전과 뒤의 순서가 같게, 줄에 그런 글자가 있으면 다른 링크도 두른다
      ["שלום [[W/넷]] 100", "שלום ⟨[[W/넷]]⟩ 100"],
      ["[[그림[1]שלום]] 1", "⟨[[그림[1]שלום]]⟩ 1"],
      // 검색 결과처럼 앞이 잘린 글
      ["…/שלום]] 100 [[W/넷]] 2", "⟨…/שלום]]⟩ 100 ⟨[[W/넷]]⟩ 2"],
      ["שלום [[W/넷", "שלום [[W/넷"],
      ["a ]] b\n[[W/שלום]] 1\n[[c]] 2", "a ]] b\n⟨[[W/שלום]]⟩ 1\n[[c]] 2"],
      ["[[W/넷]] 100 200", "[[W/넷]] 100 200"],
      ["", ""],
    ]) {
      expect(seen(linkParts(from)), from).toBe(to);
      expect(
        linkParts(from)
          .map((p) => p.text)
          .join(""),
      ).toBe(from);
    }
  });

  it("요약은 글과 링크 자리를 따로 준다", () => {
    const summary = (body: string) => {
      const a = analyze("W/a.md", body);
      expect(a.summary).not.toMatch(ISOLATES);
      return [a.summary, seen(partsAt(a.summary, a.summaryLinks))];
    };
    expect(summary("본문 [[W/שלום]] 100 200\n")).toEqual(["본문 W/שלום 100 200", "본문 ⟨W/שלום⟩ 100 200"]);
    // 강조 기호를 빼고, 별칭만 남기고, 풀리지 않는 링크는 그대로 둔다
    expect(summary("*본* [[W/a|**שלום**]] `1` [[שלום[1].png]] 2\n")[1]).toBe("본 ⟨שלום⟩ 1 ⟨[[שלום[1].png]]⟩ 2");
    expect(summary('---\nsummary: "[[שלום]] 1"\n---\n')[1]).toBe("⟨שלום⟩ 1");
    // 120자에서 잘리면 링크도 거기서 끝난다. 뒤의 링크는 없다
    const [cut, parts] = summary(`${"가".repeat(115)}[[שלום טוב]] 1 [[b]]\n`);
    expect([...cut]).toHaveLength(120);
    expect(parts).toBe(`${"가".repeat(115)}⟨שלום⟩…`);
    expect(analyze("W/a.md", "본문 [[W/넷]] 100 200\n")).toMatchObject({ summary: "본문 W/넷 100 200" });
    expect(analyze("W/a.md", "본문 [[W/넷]] 100 200\n").summaryLinks).toBeUndefined();
  });

  it("볼트에 적는 위키 목차와 위젯의 결과에는 격리 문자가 없다", () => {
    const file = "W/주제/wiki/a.md";
    const { summary, summaryLinks, title } = analyze(file, "본문 [[W/שלום]] 100\n");
    const doc = { path: file, title, summary, summaryLinks, hash: "", mtime: 0, size: 0, frontmatter: null, tags: [] };
    const index = renderWikiIndex("W/주제", [doc], [file], []);
    expect(index).toContain("본문 W/שלום 100");
    for (const type of ["cards", "kanban"]) {
      const result = runWidget(parseWidget(`type: ${type}`), [doc], []);
      expect(result).toMatchObject({ rows: [{ summary: "본문 W/שלום 100", summaryLinks: [[3, 9]] }] });
      expect(JSON.stringify(result) + index).not.toMatch(ISOLATES);
    }
  });

  it("잠긴 노트의 출처는 같은 줄에 뒤따르는 글이 있으면 그런 이름을 적지 않는다", () => {
    const edit = (content: string, text: string): LinkEdit => {
      const start = content.indexOf("W/넷");
      return { start, end: start + "W/넷".length, text, from: start, line: 1, kind: "yaml" };
    };
    for (const [content, rtl] of [
      ["---\nsources: [W/넷, 100]\n---\n", false],
      ["---\nsources: W/넷 # 메모\n---\n", false],
      ["---\nsources: ['W/넷']\nn: 100\n---\n", true],
      ["---\nsources: W/넷\n---\n100\n", true],
    ] as const) {
      expect(lockSafe(content, edit(content, "W/שלום")), content).toBe(rtl);
      expect(lockSafe(content, edit(content, "W/다섯")), content).toBe(true);
    }
  });
});
