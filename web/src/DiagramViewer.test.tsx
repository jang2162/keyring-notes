// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withOwnIds } from "./DiagramViewer";
import { enhance } from "./enhance";
import { LinkResolver, renderMarkdown } from "./markdown";
import { paintBlock } from "./liveBlocks";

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
});
