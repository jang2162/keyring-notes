// @vitest-environment jsdom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor, type EditorHandle } from "./Editor";
import type { TreeNode } from "./api";
import { LinkResolver } from "./markdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("./api", async (original) => {
  const real = await original<typeof import("./api")>();
  const read = async (path: string) => ({ path, content: "> [!note]- 접은 글\n> 안 [[행사]]\n", hash: "h" });
  return { ...real, api: new Proxy(real.api, { get: (api, key) => (key === "read" ? read : api[key as keyof typeof api]) }) };
});

// jsdom 은 글의 자리를 재지 못한다
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const DOC = `첫 줄

![[꽃.png]]

글 사이 ![[꽃.png|40]] 이미지

> [!note]- 접은 글
> 자리는 [[행사]]

| 가 | 나 |
| --- | --- |
| [[행사]] | 글자 |

![[행사]]

> [!note] 링크 없음
> 그대로
`;
const files = (...paths: string[]) => new LinkResolver(paths.map((path) => ({ type: "file", path, name: path.split("/").pop()! }) as TreeNode));
const FULL = ["W/노트.md", "W/꽃.png", "W/행사.md"];

let root: Root;
const updates = vi.fn();
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  updates.mockClear();
});

function Pane({ resolver }: { resolver: LinkResolver }) {
  const handle = useRef<EditorHandle | null>(null);
  return (
    <Editor
      docKey="W/노트.md#1"
      initial={DOC}
      live
      handle={handle}
      onChange={updates}
      onSave={() => undefined}
      linkCandidates={() => []}
      renderContext={() => ({ resolver, docPath: "W/노트.md" })}
      autoFocus={false}
    />
  );
}
const draw = (resolver: LinkResolver) => act(async () => root.render(<Pane resolver={resolver} />));
const open = async (resolver: LinkResolver) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await draw(resolver);
  const view = EditorView.findFromDOM(document.querySelector<HTMLElement>(".cm-editor")!)!;
  await vi.waitFor(() => expect(view.dom.querySelector(".cm-lp-table")).not.toBeNull());
  return view;
};
const one = (view: EditorView, selector: string) => view.dom.querySelector<HTMLElement>(selector);
const images = (view: EditorView) => view.dom.querySelectorAll("img[src]").length;

describe("노트보다 늦게 온 파일 목록", () => {
  it("이미지, 임베드, 링크의 있음과 없음을 다시 그린다", async () => {
    const view = await open(files());
    expect(images(view)).toBe(0);
    expect(one(view, ".cm-lp-callout .unresolved")).not.toBeNull();
    expect(one(view, "td .unresolved")).not.toBeNull();
    await draw(files(...FULL));
    await vi.waitFor(() => expect(images(view)).toBe(2));
    expect(one(view, ".cm-lp-inline-img")).not.toBeNull();
    await vi.waitFor(() => expect(one(view, ".note-embed-body details")).not.toBeNull());
    expect(one(view, ".unresolved")).toBeNull();
    expect(updates).not.toHaveBeenCalled();
  });

  it("지워진 파일은 다시 없는 것으로 그린다", async () => {
    const view = await open(files(...FULL));
    expect(images(view)).toBe(2);
    await draw(files("W/노트.md", "W/행사.md"));
    await vi.waitFor(() => expect(images(view)).toBe(0));
    expect(one(view, "td .unresolved")).toBeNull();
  });

  it("커서와 접힘을 지키고, 달라지지 않은 블록은 건드리지 않는다", async () => {
    const view = await open(files("W/행사.md"));
    act(() => view.dispatch({ selection: { anchor: 2 } }));
    const callouts = [...view.dom.querySelectorAll<HTMLElement>(".cm-lp-callout")];
    const details = callouts[0]!.querySelector("details")!;
    details.open = true;
    await vi.waitFor(() => expect(one(view, ".note-embed-body details")).not.toBeNull());
    (one(view, ".note-embed-body details") as HTMLDetailsElement).open = true;
    const kept = [details, callouts[1]!.firstElementChild, one(view, ".note-embed-body"), one(view, "td a")];
    // 임베드한 노트가 옮겨져 링크의 답이 달라진다
    await draw(files("W/꽃.png", "W/행사.md"));
    await vi.waitFor(() => expect(images(view)).toBe(2));
    expect([one(view, ".cm-lp-callout details"), callouts[1]!.firstElementChild, one(view, ".note-embed-body"), one(view, "td a")]).toEqual(kept);
    expect(view.state.selection.main.head).toBe(2);
    await draw(files("W/꽃.png", "W/다른 곳/행사.md"));
    await vi.waitFor(() => expect(one(view, ".cm-lp-callout a")!.dataset.wikilink).toBe("W/다른 곳/행사.md"));
    expect((one(view, ".cm-lp-callout details") as HTMLDetailsElement).open).toBe(true);
    await vi.waitFor(() => expect((one(view, ".note-embed-body details") as HTMLDetailsElement).open).toBe(true));
  });

  it("답이 같은 새 목록이 거듭 와도 아무것도 다시 그리지 않는다", async () => {
    const view = await open(files(...FULL));
    await vi.waitFor(() => expect(one(view, ".note-embed-body details")).not.toBeNull());
    const dispatched = vi.spyOn(view, "update");
    const changed = vi.fn();
    const seen = new MutationObserver(changed);
    seen.observe(view.contentDOM, { subtree: true, childList: true, attributes: true });
    for (let i = 0; i < 20; i++) await draw(files(...FULL, `W/새 노트 ${i}.md`));
    await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    seen.disconnect();
    expect(changed).not.toHaveBeenCalled();
    expect(dispatched).not.toHaveBeenCalled();
  });

  it("한글을 조합하는 동안에는 기다린다", async () => {
    const view = await open(files());
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart"));
    await draw(files(...FULL));
    await act(async () => void (await new Promise((done) => setTimeout(done, 250))));
    expect(images(view)).toBe(0);
    view.contentDOM.dispatchEvent(new CompositionEvent("compositionend"));
    await vi.waitFor(() => expect(images(view)).toBe(2));
  });

  it("고치던 표 칸은 그대로다", async () => {
    const view = await open(files());
    const at = DOC.indexOf("글자");
    act(() => view.dispatch({ selection: { anchor: at } }));
    act(() => view.focus());
    await vi.waitFor(() => expect(one(view, ".cm-lp-cell-editing .cm-editor")).not.toBeNull());
    const inner = one(view, ".cm-lp-cell-editing .cm-editor");
    await draw(files(...FULL));
    await vi.waitFor(() => expect(one(view, "td .unresolved")).toBeNull());
    expect(one(view, ".cm-lp-cell-editing .cm-editor")).toBe(inner);
  });
});
