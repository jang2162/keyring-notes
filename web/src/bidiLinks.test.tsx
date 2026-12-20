// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { bidiLinks, numbersAfter } from "./bidiLinks";
import { DiffView } from "./DiffView";
import { References } from "./Links";
import { LinkResolver, renderMarkdown } from "./markdown";
import { SearchResults } from "./Search";
import { Widget } from "./Widget";
import stylesCss from "./styles.css?raw";

const RAW = "[[W/שלום]] 100 200";
/** HTML 안의 격리한 자리(bdi)를 ⟨ ⟩ 로 */
const seen = (html: string) => {
  // 글은 원문 그대로여야 한다 — 격리 문자를 쓰면 복사할 때 따라가 파일에 남는다
  const el = document.createElement("div");
  el.innerHTML = html;
  expect(el.textContent).not.toMatch(/[\u2066-\u2069]/);
  return html.replaceAll('<bdi dir="ltr">', "⟨").replaceAll("</bdi>", "⟩");
};
const SHOWN = "⟨[[W/שלום]]⟩ 100 200";

/** 링크의 이름이 히브리어·아랍어여도 링크 밖의 숫자 순서가 그대로인가. 순서 자체는 브라우저가 정하므로 여기서는 격리하는지만 본다 */
describe("링크 이름의 방향 격리", () => {
  it("목차는 위키링크의 글만 격리한 요소에 넣는다", () => {
    const el = document.createElement("div");
    const resolver = new LinkResolver([]);
    el.innerHTML = renderMarkdown("[TOC]\n\n# [[W/שלום]] 100 200\n\n# ![[W/שלום]] 300 ^a1\n", { resolver, docPath: "W/a.md" }).html;
    expect([...el.querySelectorAll(".toc-link")].map((a) => a.innerHTML)).toEqual([
      '<span class="link-name">W/שלום</span> 100 200',
      '<span class="link-name">W/שלום</span> 300',
    ]);
    const rule = stylesCss.split("\n").find((l) => l.includes("unicode-bidi: isolate"))!;
    for (const selector of [".markdown-body .wikilink", ".link-name", ".backlinks", ".widget", ".hit-name"]) expect(rule).toContain(selector);
  });

  it("원문을 보이는 자리는 글자를 더하지 않고 요소로 격리한다(프런트매터, 검색 결과, 백링크, 변경점). 위젯은 아래, 알림은 movedNotice.test.tsx", () => {
    const front = (yaml: string) => renderMarkdown(`---\n${yaml}\n---\n`, { resolver: new LinkResolver([]), docPath: "W/a.md" }).html;
    expect(seen(front(`sources: ${RAW}`))).toContain(SHOWN);
    expect(seen(front("a: '[[<b>שלום</b>]] & 1'"))).toContain("⟨[[&lt;b&gt;שלום&lt;/b&gt;]]⟩ &amp; 1");
    const search = renderToStaticMarkup(
      <SearchResults
        hits={[
          { path: "W/a.md", title: RAW, line: 1, snippet: "", matches: [{ line: 1, snippet: RAW }] },
          { path: "W/b.md", title: "b", line: 1, snippet: RAW },
        ]}
        query=""
        searchKey=""
        semantic={false}
        current={null}
        iconOf={() => null}
        onGo={() => undefined}
      />,
    );
    expect(seen(search).split(SHOWN).length - 1).toBe(3);
    const doc = { path: "W/a.md", title: RAW };
    const refs = renderToStaticMarkup(<References refs={{ sources: [], citedBy: [doc], linkedBy: [doc] } as never} onOpen={() => undefined} />);
    expect(seen(refs).split(SHOWN).length - 1).toBe(2);
    expect(seen(renderToStaticMarkup(<DiffView before="" after={RAW} />))).toContain(SHOWN);
  });

  it("위젯의 이름·값·요약·할 일도 같다. 요약은 링크 자리를 따로 받는다", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const row = { path: "W/a.md", title: RAW, hash: "h", summary: "W/שלום 100 200", summaryLinks: [[0, 6]], values: { 비고: RAW, 목록: ["שלום", 7] } };
    const rows = { columns: ["비고", "목록"], rows: [row], total: 1 };
    const results: Record<string, unknown> = {
      cards: { type: "cards", ...rows },
      table: { type: "table", ...rows, columns: ["title", "비고", "목록"] },
      tasks: { type: "tasks", total: 1, groups: [{ path: "W/a.md", title: RAW, hash: "h", tasks: [{ path: "W/a.md", line: 1, done: false, text: RAW }] }] },
    };
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => Response.json(results[JSON.parse(String(init.body)).source]));
    for (const [source, links] of [
      ["cards", 2],
      ["table", 2],
      ["tasks", 2],
    ] as const) {
      const el = document.createElement("div");
      const root = createRoot(el);
      await act(async () => root.render(<Widget source={source} onOpen={() => undefined} onChanged={() => undefined} />));
      const html = seen(el.innerHTML);
      expect(html.split(SHOWN).length - 1, source).toBe(links);
      if (source !== "tasks") expect(html).toContain("⟨שלום⟩, ⟨7⟩");
      if (source === "cards") expect(html).toContain("⟨W/שלום⟩ 100 200");
      act(() => root.unmount());
    }
    vi.unstubAllGlobals();
  });

  it("편집기의 원문에서도 링크를 격리하고, 글은 그대로다", () => {
    const view = new EditorView({ state: EditorState.create({ doc: `${RAW}\n[[W/넷]] 1`, extensions: [bidiLinks] }) });
    const names = () => [...view.contentDOM.querySelectorAll(".link-name")].map((e) => e.textContent);
    expect(names()).toEqual(["[[W/שלום]]"]);
    view.dispatch({ changes: { from: view.state.doc.length, insert: " [[b]] שלום" } });
    expect(names()).toEqual(["[[W/שלום]]", "[[W/넷]]", "[[b]]"]);
    expect(view.state.doc.toString()).toBe(`${RAW}\n[[W/넷]] 1 [[b]] שלום`);
    view.destroy();
  });

  it("링크 뒤의 숫자에서 커서가 보이는 순서대로 움직인다", () => {
    for (const doc of [`본문 ${RAW}`, RAW, "[[W/שלום]] 100 [[W/넷]] 200 300 끝", "[[W/שלום]] (100) 끝 200"]) {
      const view = new EditorView({ state: EditorState.create({ doc, extensions: [bidiLinks] }) });
      const seen: number[] = [];
      for (let at = EditorSelection.cursor(0); seen.length < doc.length;) {
        const next = view.moveByChar(at, true);
        if (next.head === at.head && next.assoc === at.assoc) break;
        at = next;
        if (/[0-9]/.test(doc[at.head - 1] ?? "")) seen.push(at.head);
      }
      const digits = [...doc.matchAll(/[0-9]/g)].map((m) => m.index + 1);
      expect([...new Set(seen)], doc).toEqual(digits);
      view.destroy();
    }
  });

  it("앞의 글이 오른쪽에서 왼쪽이면 뒤의 숫자도 그 순서라 손대지 않는다", () => {
    const spans = (s: string) => [...s.matchAll(/\[\[.*?\]\]/g)].map((m) => [m.index, m.index + m[0].length] as const);
    const at = (s: string) => numbersAfter(s, spans(s)).map(([a, b]) => s.slice(a, b));
    expect(at("가 [[שלום]] 100 200 나 300")).toEqual(["100 200"]);
    expect(at("שלום [[넷]] 100")).toEqual([]);
    expect(at("שלום 가 [[넷]] 100 [[다섯]] 2")).toEqual(["100", "2"]);
    expect(at("[[שלום]] ٣ 100")).toEqual([]);
    expect(at("[[넷]] 100")).toEqual([]);
  });
});
