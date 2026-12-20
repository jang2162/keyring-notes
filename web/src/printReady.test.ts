// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { enhance } from "./enhance";
import { fitWidth, keepHeadings, keepRows, paperLinks, unfinished, waitDrawn } from "./printReady";
import { LinkResolver, renderMarkdown } from "./markdown";
import stylesCss from "./styles.css?raw";

beforeAll(() => {
  globalThis.CSS ??= { escape: (s: string) => s } as typeof CSS;
});

function sheet(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}
const set = (el: Element, key: string, value: unknown) => Object.defineProperty(el, key, { configurable: true, value });
const none = { pending: () => 0 };

describe("종이가 다 그려질 때까지 기다리기", () => {
  it("그리는 중인 위젯·읽는 중인 그림·끝나지 않은 일을 기다린다", async () => {
    const el = sheet('<div class="kw-slot"></div><div class="widget-slot"></div><img src="/x.png"><img src="data:,">');
    const [kw, widget] = [el.querySelector(".kw-slot")!, el.querySelector(".widget-slot")!];
    const [img, local] = el.querySelectorAll("img");
    set(img, "complete", false);
    set(local, "complete", true);
    let pending = 1;
    let over: boolean | null = null;
    const revealed: Element[] = [];
    const done = waitDrawn(el, { pending: () => pending, reveal: (at) => void revealed.push(at) }).then((v) => (over = v));
    const steps: [Element | null, () => void][] = [
      [widget, () => widget.append(Object.assign(document.createElement("div"), { className: "widget-loading" }))],
      [widget.querySelector(".widget-loading"), () => widget.replaceChildren("표")],
      [kw, () => kw.setAttribute("aria-busy", "true")],
      [kw, () => kw.setAttribute("aria-busy", "false")],
      [img, () => set(img, "complete", true)],
      [local, () => local.setAttribute("src", "blob:x")],
      [null, () => (pending = 0)],
    ];
    // 어느 순서로 풀리든 마지막 하나가 남을 때까지 끝나지 않는다
    for (const [, finish] of steps) {
      await new Promise((r) => setTimeout(r, 60));
      expect(over).toBeNull();
      finish();
    }
    await done;
    expect(over).toBe(true);
    expect(new Set(revealed)).toContain(kw);
    expect(unfinished(el)).toBeNull();
  });

  // 위 시험은 여럿이 겹쳐 있어 하나를 놓쳐도 다른 것이 가린다
  it.each([
    ["아직 시작하지 않은 쿼리 위젯", '<div class="widget-slot"></div>', '<div class="widget-slot">표</div>'],
    ["불러오는 쿼리 위젯", '<div class="widget-slot"><i class="widget-loading"></i></div>', '<div class="widget-slot">표</div>'],
    ["아직 시작하지 않은 위젯", '<div class="kw-slot"></div>', '<div class="kw-slot" aria-busy="false"></div>'],
    ["그리는 중인 위젯", '<div class="kw-slot" aria-busy="true"></div>', '<div class="kw-slot" aria-busy="false"></div>'],
    ["바이트를 읽는 중인 기기 볼트의 그림", '<img src="data:,">', '<img src="blob:x">'],
  ])("%s 하나만 남아도 끝난 것이 아니다", (_name, busy, done) => {
    const left = (html: string) => {
      const el = sheet(html);
      for (const img of el.querySelectorAll("img")) set(img, "complete", true);
      return unfinished(el);
    };
    expect(left(busy)).not.toBeNull();
    expect(left(done)).toBeNull();
  });

  it("시한을 넘기면 false, 치워지면 바로 멈춘다", async () => {
    const el = sheet('<div class="kw-slot"></div>');
    expect(await waitDrawn(el, { ...none, limit: 100 })).toBe(false);
    expect(await waitDrawn(el, { ...none, alive: () => false })).toBe(false);
  });

  it("접힌 채 시작하는 콜아웃을 펴고, 그리지 않는 임베드 안 위젯은 기다리지 않는다", async () => {
    const el = sheet('<details><summary>a</summary>b</details><div class="note-embed"><div class="kw-slot"></div></div>');
    expect(await waitDrawn(el, { ...none, limit: 2000 })).toBe(true);
    expect(el.querySelector("details")!.open).toBe(true);
  });
});

describe("종이에서의 손질", () => {
  it("목차는 같은 종이의 제목으로 가고, 앱 안 링크는 글자만 남는다. 밖으로 가는 링크는 그대로", () => {
    const ctx = { resolver: new LinkResolver([]), docPath: "w/a.md" };
    const el = sheet(
      renderMarkdown("---\nx: 1\n---\n[TOC]\n\n# 같은 이름\n\n# 같은 이름\n\n[[w/b]] [밖](https://example.com)", { ...ctx, hideFrontmatter: true }).html,
    );
    paperLinks(el);
    const headings = [...el.querySelectorAll("h1")];
    expect([...el.querySelectorAll(".toc-link")].map((a) => a.getAttribute("href"))).toEqual(headings.map((h) => `#${h.id}`));
    expect(new Set(headings.map((h) => h.id)).size).toBe(2);
    expect(el.querySelector(".wikilink")!.hasAttribute("href")).toBe(false);
    expect(el.querySelector("a[href^='https:']")).not.toBeNull();
  });

  it("제목을 바로 뒤 위젯 안으로 옮긴다 — iframe 은 옮기지 않는다(옮기면 처음부터 다시 열린다)", () => {
    const el = sheet('<h1>가</h1><h2>나</h2><div class="kw-slot"><iframe></iframe></div><h2>다</h2><p>글</p>');
    document.body.append(el);
    const moved: Node[] = [];
    const seen = new MutationObserver(() => {});
    seen.observe(el, { childList: true, subtree: true });
    keepHeadings(el);
    for (const r of seen.takeRecords()) moved.push(...r.addedNodes);
    expect(moved.map((n) => (n as Element).tagName)).toEqual(["H1", "H2"]);
    expect(el.querySelector(".kw-slot")!.textContent).toBe("가나");
    expect(el.lastElementChild!.previousElementSibling!.tagName).toBe("H2");
    el.remove();
  });

  it("그림 앞 제목은 그림과 한 상자에 넣고, 표의 칸 내용은 쪼개지지 않는 상자로 감싼다", () => {
    const el = sheet('<h2>가</h2><img src="/a.png">\n<h2>나</h2><p><img src="/b.png"></p><table><tr><td>글 <b>굵게</b></td></tr></table>');
    keepHeadings(el);
    keepRows(el);
    expect([...el.querySelectorAll(".print-keep")].map((k) => [...k.children].map((c) => c.tagName))).toEqual([
      ["H2", "IMG"],
      ["H2", "IMG"],
    ]);
    expect(el.querySelector("td")!.innerHTML).toBe('<div class="print-cell">글 <b>굵게</b></div>');
  });

  it("종이보다 넓은 수식은 줄이고, 넓은 표는 긴 낱말이 든 칸부터 끊는다", () => {
    const el = sheet(`<div class="math-display"></div><div><table><tr><td>짧음</td><td>${"x".repeat(40)}</td></tr></table></div>`);
    const math = el.querySelector<HTMLElement>(".math-display")!;
    set(math, "clientWidth", 500);
    set(math, "scrollWidth", 1000);
    const table = el.querySelector("table")!;
    set(table.parentElement!, "clientWidth", 500);
    Object.defineProperty(table, "offsetWidth", { get: () => (table.querySelector(".print-break") ? 500 : 900) });
    fitWidth(el);
    expect(math.style.fontSize).toBe("49%");
    expect([...table.querySelectorAll("td")].map((c) => c.className)).toEqual(["", "print-break"]);
    expect(table.className).toBe("");
  });
});

describe("종이의 색", () => {
  it("밝은 색을 정하는 :root 블록은 모두 .print-sheet 에도 걸린다", () => {
    const css = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "");
    const blocks = [...css.matchAll(/([^{}]*):root\s*\{([^}]*)\}/g)].filter((m) => /--[\w-]+:\s*(?:#|rgb)/.test(m[2]));
    expect(blocks).toHaveLength(3);
    for (const b of blocks) expect(b[1].trim()).toBe(".print-sheet,");
  });

  it("enhance 는 종이에서 늦게 끝나는 일을 빠짐없이 건넨다", async () => {
    const el = sheet(renderMarkdown("$x$\n\n```js\nlet a = 1;\n```", { resolver: new LinkResolver([]), docPath: "w/a.md" }).html);
    const works: Promise<unknown>[] = [];
    enhance(el, { resolver: new LinkResolver([]), docPath: "w/a.md", print: true, track: (w) => works.push(w) });
    expect(works.length).toBe(2);
    await Promise.all(works);
    expect(el.querySelector(".math")!.getAttribute("data-done")).toBe("1");
    expect(el.querySelector("code [class*='tok-']")).not.toBeNull();
  });
});
