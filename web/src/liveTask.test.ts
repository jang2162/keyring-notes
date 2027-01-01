// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import { expect, it } from "vitest";
import { t } from "./i18n";
import { livePreview } from "./livePreview";

it("편집 화면의 할 일 체크박스에도 낭독기가 읽을 이름이 있다", () => {
  const view = new EditorView({
    doc: "첫 줄\n\n- [ ] 쌀\n- [x] 달걀\n",
    parent: document.body,
    extensions: [markdown({ base: markdownLanguage }), livePreview()],
  });
  const boxes = [...view.dom.querySelectorAll(".cm-lp-task")];
  expect(boxes.map((b) => b.getAttribute("aria-label"))).toEqual([t("editor.task"), t("editor.task")]);
  expect(t("editor.task")).not.toBe("editor.task");
  view.destroy();
});
