import { describe, expect, it } from "vitest";
import { analyze, isolate, isolateLinks, renderWikiIndex } from "../src/index.js";
import { lockSafe, type LinkEdit } from "../src/linkEdits.js";

/** 격리 문자를 보이게: U+2066 은 ⟨, U+2069 는 ⟩ */
const seen = (s: string) => s.replaceAll("\u2066", "⟨").replaceAll("\u2069", "⟩");

describe("글의 방향 격리", () => {
  it("오른쪽에서 왼쪽으로 쓰는 글자가 있는 줄의 위키링크마다 두른다", () => {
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
    ])
      expect(seen(isolateLinks(from)), from).toBe(to);
    expect([isolate("שלום 1"), isolate("넷 1")].map(seen)).toEqual(["⟨שלום 1⟩", "넷 1"]);
  });

  it("요약은 링크를 글로 풀어도 격리를 남긴다", () => {
    expect(seen(analyze("W/a.md", "본문 [[W/שלום]] 100 200\n").summary)).toBe("본문 ⟨W/שלום⟩ 100 200");
    expect(analyze("W/a.md", "본문 [[W/넷]] 100 200\n").summary).toBe("본문 W/넷 100 200");
  });

  it("볼트에 적는 위키 목차에는 격리 문자를 남기지 않는다", () => {
    const path = "W/주제/wiki/a.md";
    const { summary, title } = analyze(path, "본문 [[W/שלום]] 100\n");
    const doc = { path, title, summary, hash: "", mtime: 0, size: 0, frontmatter: null, tags: [] };
    const index = renderWikiIndex("W/주제", [doc], [path], []);
    expect(index).toContain("본문 W/שלום 100");
    expect(index).not.toMatch(/[\u2066\u2069]/);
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
