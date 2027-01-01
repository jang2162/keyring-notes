// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { SettingsModal } from "./Settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const none = async () => undefined;
beforeEach(() => {
  setLanguage("ko");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  act(() =>
    root.render(
      <SettingsModal
        section="general"
        onSection={() => undefined}
        onClose={() => undefined}
        commands={[]}
        local
        folders={[]}
        workspaces={{ names: [], current: "", iconOf: () => null, create: none, rename: none, reorder: none, remove: none, pickIcon: () => undefined }}
        dailyWorkspace=""
        onOpen={() => undefined}
        onMigrateDaily={() => undefined}
      />,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const search = (text: string) => {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // 줄이 걸린 묶음과, 낱말로 통째로 걸린 묶음(keep)
  return [...document.querySelectorAll(".setting-row .setting-label, .settings-section.keep > h2")].map((e) => e.textContent);
};

it.each([
  ["다크", "테마"],
  ["어둡게", "테마"],
  ["dark", "테마"],
  ["폰트", "본문 글꼴"],
  ["영어", "언어"],
  ["키보드", "단축키"],
])("사람이 쓰는 말 「%s」 로 설정 「%s」 을 찾는다", (word, found) => {
  expect(search(word)).toContain(found);
});
