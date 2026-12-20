// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { Compartment, EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { LinkResolver, renderMarkdown } from "./markdown";
import { anchorElement, anchorLine, tocTarget } from "./anchorTarget";
import { enhance, invalidateEmbeds } from "./enhance";
import { liveBlocks, liveBlockScan, type LiveRenderContext } from "./liveBlocks";
import { parsed } from "./parsedState.testkit";
import { widgetEditField } from "./widgets/blockEdit";

vi.mock("./render/katex", () => ({ renderTex: (tex: string) => `<span class="katex-stub">${tex}</span>` }));
vi.mock("./render/mermaid", () => ({ renderMermaid: () => Promise.resolve("<svg></svg>") }));

let embedSource = "";
vi.mock("./api", async (original) => {
  const real = await original<typeof import("./api")>();
  return { ...real, api: { rawUrl: (p: string) => `/raw/${p}`, read: () => Promise.resolve({ content: embedSource }) } };
});

const resolver = new LinkResolver([
  {
    name: "w",
    path: "w",
    type: "dir",
    children: [
      { name: "doc.md", path: "w/doc.md", type: "file" },
      { name: "book.md", path: "w/book.md", type: "file" },
    ],
  },
]);
const ctx = { resolver, docPath: "w/doc.md" };

function dom(src: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "markdown-body";
  el.innerHTML = renderMarkdown(src, ctx).html;
  return el;
}

const links = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".toc-link")];
/** [글, 들여쓰기 클래스, 줄] */
const rows = (root: HTMLElement) => links(root).map((a) => [a.textContent, a.parentElement!.className, Number(a.dataset.headingLine)]);

describe("[TOC] 를 목차로 그리는 자리(미리보기)", () => {
  it("한 줄짜리 [TOC] 문단이 제목 목차가 된다(대소문자·앞 공백 무시)", () => {
    for (const t of ["[TOC]", "[toc]", "  [Toc]  "]) {
      const el = dom(`# 하나\n\n${t}\n\n## 둘\n\n밑줄\n---\n\n#### 넷`);
      expect(rows(el)).toEqual([
        ["하나", "toc-d0", 1],
        ["둘", "toc-d1", 5],
        ["밑줄", "toc-d1", 7],
        ["넷", "toc-d3", 10],
      ]);
      expect(el.textContent).not.toContain("[T");
    }
  });

  it("줄 번호는 프런트매터까지 센 문서 전체 기준이다", () => {
    expect(rows(dom("---\na: 1\n---\n\n[TOC]\n\n# 제목"))).toEqual([["제목", "toc-d0", 7]]);
  });

  it("코드·인용·목록 안, 다른 글과 섞인 줄, 백슬래시로 막은 것은 글 그대로다", () => {
    for (const t of [
      "```\n[TOC]\n```",
      "    [TOC]",
      "`[TOC]`",
      "> [TOC]",
      "> [!note] 콜아웃\n> [TOC]",
      "- [TOC]",
      "앞 [TOC]",
      "[TOC] 뒤",
      "앞\n[TOC]",
      "[TOC]\n뒤",
      "\\[TOC]",
      "| a |\n|---|\n| [TOC] |",
    ]) {
      const el = dom(`# 제목\n\n${t}\n`);
      expect(el.querySelector(".toc"), t).toBeNull();
      expect(el.textContent, t).toContain("[TOC]");
    }
  });

  it("제목이 없으면(코드·주석·인용 안의 것뿐이면) 글 그대로다", () => {
    for (const t of ["", "```\n# 코드\n```", "%%\n# 주석\n%%", "> # 인용", "#"]) {
      const el = dom(`[TOC]\n\n${t}`);
      expect(el.querySelector(".toc"), t).toBeNull();
      expect(el.textContent, t).toContain("[TOC]");
    }
  });

  it("[TOC] 가 둘이면 둘 다 그린다", () => {
    expect(dom("[TOC]\n\n# 가\n\n[TOC]").querySelectorAll(".toc")).toHaveLength(2);
  });
});

describe("목차에 넣는 제목의 글", () => {
  const label = (heading: string) => links(dom(`[TOC]\n\n# ${heading}`))[0]!;

  it("링크·위키링크·이미지는 글자만 남는다 — 목차 줄 안에 다른 링크가 없다", () => {
    expect(label("앞 [글](https://a.b) 뒤").textContent).toBe("앞 글 뒤");
    expect(label("[[doc|별칭]]·[[doc#절]]").textContent).toBe("별칭·doc › 절");
    expect(label("![대체](a.png) 그림").textContent).toBe("대체 그림");
    expect(label("https://a.b 주소").textContent).toBe("https://a.b 주소");
    for (const h of ["[글](https://a.b)", "[[doc]]", "![대체](a.png)", "![[a.png|300]]", "<https://a.b>"])
      expect(label(h).querySelector("a, img"), h).toBeNull();
  });

  it("강조·코드·수식은 그대로 그린다", () => {
    expect(label("**굵게** `코드` ==강조==").innerHTML).toBe("<strong>굵게</strong> <code>코드</code> <mark>강조</mark>");
    expect(label("식 $x<1$").querySelector<HTMLElement>(".math")!.dataset.tex).toBe(encodeURIComponent("x<1"));
  });

  it("원시 HTML 은 목차에 들어가지 않고, 짝이 안 맞아도 다음 줄을 삼키지 않는다", () => {
    const el = dom('[TOC]\n\n# <img src=x onerror="alert(1)">그림\n\n# <b>열림\n\n# <script>alert(1)</script>끝');
    expect(links(el)).toHaveLength(3);
    expect(el.querySelector(".toc")!.querySelector("img, b, script")).toBeNull();
    expect(links(el).every((a) => a.querySelectorAll("*").length === 0)).toBe(true);
    expect(links(el)[1]!.textContent).toBe("열림");
  });

  it("글자로 쓴 태그는 글자로 남는다", () => {
    expect(label("`<b>` 와 &lt;i&gt;").textContent).toBe("<b> 와 <i>");
  });

  it("블록 ID·각주 번호는 빼고, 남는 글이 없으면 원문을 보인다", () => {
    expect(label("제목 ^abc").textContent).toBe("제목");
    expect(links(dom("[TOC]\n\n# 각주[^1]\n\n[^1]: 내용"))[0]!.textContent).toBe("각주");
    expect(label("![](a.png)").textContent).toBe("![](a.png)");
  });
});

describe("목차 링크가 가는 자리", () => {
  it("같은 이름의 제목이 둘이면 각각 제자리로 간다", () => {
    const el = dom("[TOC]\n\n# 같은\n\n## 사이\n\n# 같은");
    const [a, , b] = links(el);
    const h1 = el.querySelectorAll("h1");
    expect(tocTarget(a!)).toBe(h1[0]);
    expect(tocTarget(b!)).toBe(h1[1]);
  });

  it("정화가 이름 속성을 지우는 제목도 줄 번호로 간다", () => {
    const el = dom("[TOC]\n\n# 가 --> 나\n\n# <script>x</script>\n\n# 다");
    expect(links(el).map((a) => a.dataset.heading)).toEqual([undefined, undefined, "다"]);
    expect(links(el).map((a) => tocTarget(a))).toEqual([...el.querySelectorAll("h1")]);
    expect(anchorLine("[TOC]\n\n# 가 --> 나", { headingLine: 3 })).toBe(3);
  });

  it("제목·블록 링크는 같은 이름을 가진 링크·목차가 아니라 제목·블록으로 간다", () => {
    const el = dom("[TOC]\n\n[[#끝]] [[#^b]]\n\n문단 ^b\n\n# 끝");
    expect(anchorElement(el, { heading: "끝" })?.tagName).toBe("H1");
    expect(anchorElement(el, { block: "b" })?.tagName).toBe("P");
  });

  it("원문의 줄: 줄 번호가 맞으면 그 줄, 글이 달라졌으면 이름으로 다시 찾는다", () => {
    const src = "# 같은\n\n# 같은\n\n밑줄\n---\n";
    expect(anchorLine(src, { heading: "같은", headingLine: 3 })).toBe(3);
    expect(anchorLine(src, { heading: "밑줄", headingLine: 5 })).toBe(5);
    expect(anchorLine(src, { heading: "같은", headingLine: 5 })).toBe(1);
    expect(anchorLine(src, { heading: "없음", headingLine: 1 })).toBe(0);
  });
});

describe("임베드한 노트의 [TOC]", () => {
  const BOOK = "---\nt: 1\n---\n# 책\n\n## 차례\n\n[TOC]\n\n## 끝\n\n글";

  async function embedded(src: string) {
    invalidateEmbeds();
    embedSource = BOOK;
    const el = dom(src);
    enhance(el, ctx);
    await vi.waitFor(() => expect(el.querySelector(".note-embed-body")).not.toBeNull());
    return el;
  }

  it("바깥 노트가 아니라 임베드한 노트의 제목을 쓰고, 그 임베드 안의 제목으로 간다", async () => {
    const el = await embedded("# 끝\n\n![[book]]");
    expect(rows(el)).toEqual([
      ["책", "toc-d0", 4],
      ["차례", "toc-d1", 6],
      ["끝", "toc-d1", 10],
    ]);
    expect(tocTarget(links(el)[2]!)).toBe(el.querySelector(".note-embed h2:last-of-type"));
  });

  it("한 부분만 임베드해도 노트 전체의 제목이다. 임베드에 없는 제목은 그 노트를 연다", async () => {
    const el = await embedded("# 끝\n\n![[book#차례]]");
    expect(rows(el).map((r) => r[0])).toEqual(["책", "차례", "끝"]);
    const [, here, there] = links(el);
    expect(tocTarget(here!)?.textContent).toBe("차례");
    // 부분의 줄 번호도 원본 노트 기준이라 목차의 줄과 맞는다
    expect(tocTarget(here!)?.dataset.line).toBe(here!.dataset.headingLine);
    expect(tocTarget(there!)).toBeNull();
    expect({ ...there!.dataset }).toMatchObject({ wikilink: "w/book.md", resolved: "1", heading: "끝", headingLine: "10" });
  });
});

describe("Live Preview 의 [TOC]", () => {
  function editor(doc: string, onLink?: LiveRenderContext["onLink"]) {
    const state = parsed(
      EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [markdown({ base: markdownLanguage }), widgetEditField, liveBlocks(() => ({ ...ctx, onLink }))],
      }),
    );
    return new EditorView({ state, parent: document.body });
  }
  const DOC = "# 가\n\n[TOC]\n\n## 나 [링크](a.md) ^id\n\n## 나 [링크](a.md)\n\n끝";

  it("미리보기와 같은 줄을 그린다", () => {
    const view = editor(DOC);
    const bare = (root: HTMLElement) => rows(root).map((r) => r.slice(0, 2));
    expect(bare(view.dom)).toEqual([
      ["가", "toc-d0"],
      ["나 링크", "toc-d1"],
      ["나 링크", "toc-d1"],
    ]);
    expect(bare(view.dom)).toEqual(bare(dom(DOC)));
    view.destroy();
  });

  it("커서를 그 줄에 두면 원문이 보인다", () => {
    const view = editor(DOC);
    view.dispatch({ selection: { anchor: DOC.indexOf("[TOC]") + 2 } });
    expect(view.dom.querySelector(".toc")).toBeNull();
    expect(view.contentDOM.textContent).toContain("[TOC]");
    view.destroy();
  });

  it("제목을 고치면 그 줄만 바뀌고, 제목이 아닌 글을 치면 DOM 이 그대로다", () => {
    const view = editor(DOC);
    const before = [...view.dom.querySelectorAll(".toc li")];
    view.dispatch({ changes: { from: view.state.doc.length, insert: " 글" } });
    expect([...view.dom.querySelectorAll(".toc li")]).toEqual(before);
    view.dispatch({ changes: { from: DOC.indexOf("## 나 [") + 4, insert: "중" } });
    const after = [...view.dom.querySelectorAll(".toc li")];
    expect(after.map((li) => li.textContent)).toEqual(["가", "나중 링크", "나 링크"]);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[2]).toBe(before[2]);
    view.destroy();
  });

  it("제목을 다 지우면 글로 돌아간다", () => {
    const view = editor("[TOC]\n\n# 가\n\n끝");
    expect(view.dom.querySelector(".toc")).not.toBeNull();
    view.dispatch({ changes: { from: 7, to: 10 } });
    expect(view.dom.querySelector(".toc")).toBeNull();
    view.destroy();
  });

  it("누르면 지금 문서의 줄로 간다(목차를 그린 뒤 위에 줄을 더했어도)", () => {
    const went: unknown[] = [];
    const view = editor(DOC, (a) => went.push({ ...a.dataset }));
    view.dispatch({ changes: { from: 0, insert: "앞\n\n" } });
    links(view.dom)[2]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(went).toMatchObject([{ wikilink: "w/doc.md", headingLine: "9", heading: "나 [링크](a.md)" }]);
    view.destroy();
  });

  it("Live Preview 확장을 새것으로 바꾼 뒤에도(DOM 은 그대로 쓴다) 누르면 간다", () => {
    const slot = new Compartment();
    const went: string[] = [];
    const live = (name: string) => liveBlocks(() => ({ ...ctx, onLink: (a) => went.push(`${name} ${a.dataset.headingLine}`) }));
    const extensions = [markdown({ base: markdownLanguage }), widgetEditField, slot.of(live("옛것"))];
    const view = new EditorView({ state: parsed(EditorState.create({ doc: DOC, selection: { anchor: DOC.length }, extensions })), parent: document.body });
    view.dispatch({ effects: slot.reconfigure(live("새것")) });
    links(view.dom)[1]!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    expect(went).toEqual(["새것 5"]);
    view.destroy();
  });

  it("프런트매터·수식·주석 안의 것은 제목으로도 목차로도 치지 않는다", () => {
    const scan = (doc: string) => {
      const s = liveBlockScan(parsed(EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), widgetEditField] })));
      return [s.toc.map((h) => h.name), s.blocks.filter((b) => b.kind === "toc").length];
    };
    expect(scan("---\na: 1\n---\n\n[TOC]\n\n%%\n# 주석\n%%\n\n$$\n# 수식\n$$\n\n# 진짜 ##")).toEqual([["진짜"], 1]);
    expect(scan("---\na: 1\n---\n\n[TOC]\n")).toEqual([[], 0]);
    expect(scan("# 제목\n\n%%\n\n[TOC]\n\n%%\n")).toEqual([[], 0]);
  });
});
