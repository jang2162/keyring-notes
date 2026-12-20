// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { Editor } from "./Editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("칸의 문서가 바뀌는 사이 친 글", () => {
  /** 다음 문서로 그린 뒤 앞 문서의 편집기를 치우기 전에 친다 */
  function Switching({ path, seq, sent }: { path: string; seq: number; sent: (path: string, text: string, key: string) => void }) {
    const key = `${path}#${seq}`;
    useLayoutEffect(() => {
      const old = document.querySelector<HTMLElement>(".cm-editor");
      if (old) EditorView.findFromDOM(old)!.dispatch({ changes: { from: 0, insert: "친 글 " }, userEvent: "input.type" });
    }, [key]);
    return (
      <Editor
        docKey={key}
        initial={`${path} 본문`}
        live={false}
        onChange={(text, from) => sent(path, text, from)}
        onSave={() => undefined}
        linkCandidates={() => []}
      />
    );
  }
  const change = (next: { path: string; seq: number }) => {
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    const sent = vi.fn();
    act(() => root.render(<Switching path="가.md" seq={1} sent={sent} />));
    act(() => root.render(<Switching {...next} sent={sent} />));
    act(() => root.unmount());
    document.body.innerHTML = "";
    return sent.mock.calls;
  };

  it("앞 문서의 초안으로 간다", () => {
    expect(change({ path: "나.md", seq: 1 })).toEqual([["가.md", "친 글 가.md 본문", "가.md#1"]]);
  });

  it("같은 문서의 판이 바뀐 것이면 방금 받은 새 판을 덮지 않게 버린다", () => {
    expect(change({ path: "가.md", seq: 2 })).toEqual([]);
  });
});
