// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { createRoot } from "react-dom/client";
import { withOwnIds } from "./DiagramViewer";
import { enhance } from "./enhance";
import { LinkResolver, renderMarkdown } from "./markdown";
import { liveBlocks, paintBlock } from "./liveBlocks";
import { Modal } from "./Modal";
import { parsed } from "./parsedState.testkit";
import { widgetEditField } from "./widgets/blockEdit";

const SVG = '<svg id="kn-mermaid-1" viewBox="0 0 400 200"><style>#kn-mermaid-1 .a{fill:red}</style><path marker-end="url(#kn-mermaid-1_end)"></path></svg>';
let draw: () => Promise<string> = () => Promise.resolve(SVG);
vi.mock("./render/mermaid", () => ({ renderMermaid: () => draw() }));

const ctx = { resolver: new LinkResolver([]), docPath: "w/doc.md" };
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => document.body.replaceChildren());

async function drawn(src: string) {
  const el = document.createElement("div");
  el.className = "markdown-body";
  el.innerHTML = renderMarkdown("```mermaid\n" + src + "\n```", ctx).html;
  document.body.append(el);
  enhance(el, ctx);
  await vi.waitFor(() => expect(el.querySelector(".mermaid-slot")!.children.length).toBeGreaterThan(1));
  return el;
}

const viewer = () => document.querySelector<HTMLElement>(".diagram-viewer");
const open = (el: HTMLElement) => act(() => el.querySelector<HTMLButtonElement>(".mermaid-open")!.click());

/** 닫기 확인을 거치므로 다음 틱에 닫힌다 */
const escape = () => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

describe("다이어그램 「크게 보기」", () => {
  it("단추를 누르면 확대 창이 열리고 Esc 로 닫힌다", async () => {
    const el = await drawn("graph A");
    expect(viewer()).toBeNull();
    open(el);
    expect(viewer()!.querySelectorAll(".diagram-stage svg")).toHaveLength(1);
    await escape();
    expect(viewer()).toBeNull();
    expect(el.querySelector(".mermaid-svg svg")).not.toBeNull();
  });

  it("기억해 둔 그림으로 다시 그려도 단추가 있다", async () => {
    await drawn("graph B");
    expect((await drawn("graph B")).querySelectorAll(".mermaid-open")).toHaveLength(1);
  });

  it("그리지 못한 그림에는 단추가 없다", async () => {
    draw = () => Promise.reject(new Error("문법"));
    const el = await drawn("graph C");
    draw = () => Promise.resolve(SVG);
    expect(el.querySelector(".mermaid-error")).not.toBeNull();
    expect(el.querySelector(".mermaid-open")).toBeNull();
  });

  it("휠은 확대 창 안에서만 가로챈다", async () => {
    const el = await drawn("graph D");
    const wheel = () => new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true });
    const inBody = wheel();
    el.querySelector(".mermaid-svg")!.dispatchEvent(inBody);
    expect(inBody.defaultPrevented).toBe(false);
    open(el);
    const svg = viewer()!.querySelector<SVGSVGElement>(".diagram-stage svg")!;
    const before = parseFloat(svg.style.width);
    const inStage = wheel();
    svg.dispatchEvent(inStage);
    expect(inStage.defaultPrevented).toBe(true);
    expect(parseFloat(svg.style.width)).toBeGreaterThan(before);
    await escape();
  });

  it("+·-·0 키로 확대·축소·맞춤", async () => {
    open(await drawn("graph F"));
    const svg = viewer()!.querySelector<SVGSVGElement>(".diagram-stage svg")!;
    const width = () => parseFloat(svg.style.width);
    const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const fit = width();
    press("+");
    expect(width()).toBeCloseTo(fit * 1.25);
    press("-");
    expect(width()).toBeCloseTo(fit);
    press("+");
    press("0");
    expect(width()).toBeCloseTo(fit);
    await escape();
  });

  it("창 위에 뜬 명령 팔레트에 치는 글자는 가로채지 않는다", async () => {
    open(await drawn("graph H"));
    const svg = viewer()!.querySelector<SVGSVGElement>(".diagram-stage svg")!;
    const before = svg.getAttribute("style");
    const root = createRoot(document.createElement("div"));
    act(() =>
      root.render(
        <Modal title="" label="팔레트" size="palette" hideHead escapeFromInputs onClose={() => undefined}>
          <input data-autofocus />
        </Modal>,
      ),
    );
    expect(document.activeElement).toBeInstanceOf(HTMLInputElement);
    for (const key of ["0", "-", "+", "=", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(e);
      expect(e.defaultPrevented, key).toBe(false);
    }
    expect(svg.getAttribute("style")).toBe(before);
    act(() => root.unmount());
    await escape();
    expect(viewer()).toBeNull();
  });

  it("위에 뜬 팔레트를 닫아 포커스가 body 로 빠져도 키를 듣는다. 떠 있는 동안에는 듣지 않는다", async () => {
    open(await drawn("graph J"));
    const svg = viewer()!.querySelector<SVGSVGElement>(".diagram-stage svg")!;
    const before = svg.style.width;
    const press = () => {
      const e = new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(e);
      return e.defaultPrevented;
    };
    const root = createRoot(document.createElement("div"));
    act(() =>
      root.render(
        <Modal title="" label="팔레트" size="palette" hideHead escapeFromInputs onClose={() => undefined}>
          <input autoFocus />
        </Modal>,
      ),
    );
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    expect(press()).toBe(false);
    expect(svg.style.width).toBe(before);
    act(() => root.unmount());
    expect(document.activeElement).toBe(document.body);
    expect(press()).toBe(true);
    expect(parseFloat(svg.style.width)).toBeCloseTo(parseFloat(before) * 1.25);
    await escape();
    expect(viewer()).toBeNull();
  });

  it("닫으면 창에 단 키 리스너를 모두 뗀다", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const keydowns = (spy: { mock: { calls: unknown[][] } }) => new Set(spy.mock.calls.filter((c) => c[0] === "keydown").map((c) => c[1]));
    try {
      open(await drawn("graph I"));
      expect(keydowns(add).size).toBeGreaterThan(0);
      await escape();
      expect(viewer()).toBeNull();
      expect(keydowns(remove)).toEqual(keydowns(add));
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it("본문의 그림과 id 가 겹치지 않고 안의 참조도 함께 바뀐다", () => {
    const html = withOwnIds(SVG);
    expect(html).not.toMatch(/kn-mermaid-1(?!-zoom)/);
    expect(html).toContain("url(#kn-mermaid-1-zoom_end)");
  });

  it("Live Preview 의 그림에도 단추가 달린다", async () => {
    const el = document.createElement("div");
    paintBlock(el, "```mermaid\ngraph E\n```", ctx, () => true);
    await vi.waitFor(() => expect(el.querySelector(".mermaid-open")).not.toBeNull());
  });

  it("Live Preview 에서 단추를 눌러도 원문으로 바뀌지 않는다", async () => {
    const doc = "```mermaid\ngraph G\n```\n\n끝";
    const extensions = [markdown({ base: markdownLanguage }), widgetEditField, liveBlocks(() => ctx)];
    const view = new EditorView({ state: parsed(EditorState.create({ doc, selection: { anchor: doc.length }, extensions })), parent: document.body });
    await vi.waitFor(() => expect(view.dom.querySelector(".mermaid-open")).not.toBeNull());
    const press = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    press(view.dom.querySelector(".mermaid-open")!);
    expect(view.state.selection.main.head).toBe(doc.length);
    press(view.dom.querySelector(".mermaid-svg")!);
    expect(view.state.selection.main.head).toBe(0);
    view.destroy();
  });
});
