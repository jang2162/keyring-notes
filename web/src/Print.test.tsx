// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PaneContext } from "./DocPane";
import { LinkResolver } from "./markdown";
import { DEFAULT_PREFS } from "./prefs";
import { PrintStage, type PrintJob } from "./Print";
import capability from "../../app/src-tauri/capabilities/default.json?raw";

const drawnWith: boolean[] = [];
let finish: (svg: string) => void = () => {};
vi.mock("./render/mermaid", () => ({
  renderMermaid: (_src: string, dark: boolean) => {
    drawnWith.push(dark);
    return new Promise<string>((r) => (finish = r));
  },
}));
const SVG = '<svg id="kn-mermaid-1"><path marker-end="url(#kn-mermaid-1_end)"></path></svg>';

const ctx = { prefs: DEFAULT_PREFS, resolver: new LinkResolver([]), assetVersion: 0, docLabel: (p: string) => p } as unknown as PaneContext;
const source = "# 제목\n\n> [!note]- 접힘\n> 속글\n\n```mermaid\ngraph A\n```";
const job = { id: 7, doc: { path: "w/a.md" }, revision: null, source, icon: null, name: "a" } as unknown as PrintJob;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.CSS ??= { escape: (s: string) => s } as typeof CSS;
  document.documentElement.setAttribute("data-theme", "dark");
  document.title = "앱";
});
afterEach(() => document.body.replaceChildren());

describe("PrintStage", () => {
  it("다이어그램을 밝게 그린 뒤에만 인쇄하고, 다음 입력에 종이를 치운다", async () => {
    const at: string[] = [];
    window.print = () => void at.push(`${document.title} ${document.documentElement.className} ${!!document.querySelector(".print-sheet svg")}`);
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const done = vi.fn((_id: number) => root.render(null));
    await act(async () => root.render(<PrintStage job={job} ctx={ctx} onDone={done} />));
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(at).toEqual([]);
    expect(drawnWith).toEqual([false]);
    finish(SVG);
    await act(() => vi.waitFor(() => expect(at).toEqual(["a printing true"])));

    const sheet = document.querySelector(".print-sheet")!;
    expect(sheet.querySelector(".mermaid-open, .pv-fold")).toBeNull();
    expect(sheet.querySelector("details")!.open).toBe(true);
    // 화면의 같은 그림과 id 가 다르다
    expect(sheet.querySelector("svg")!.id).toBe("kn-mermaid-1-print");
    expect(sheet.querySelector("path")!.getAttribute("marker-end")).toBe("url(#kn-mermaid-1-print_end)");

    await act(() => new Promise((r) => setTimeout(r, 600)));
    expect(done).not.toHaveBeenCalled();
    await act(async () => void window.dispatchEvent(new Event("pointerdown")));
    expect(done).toHaveBeenCalledWith(7);
    expect(document.querySelector(".print-stage")).toBeNull();
    expect([document.title, document.documentElement.className]).toEqual(["앱", ""]);
  });

  it("macOS 앱의 window.print 는 Tauri 명령이라 권한이 있어야 한다", () => {
    expect((JSON.parse(capability) as { permissions: unknown[] }).permissions).toEqual(
      expect.arrayContaining(["core:webview:allow-print", "dialog:allow-save"]),
    );
  });
});
