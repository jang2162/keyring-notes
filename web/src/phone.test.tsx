// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { SettingsModal } from "./Settings";
import { Home } from "./Home";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const shown: string[] = [];
beforeEach(() => {
  setLanguage("ko");
  shown.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    shown.push(this.textContent!.trim());
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
/** 이 매체 질의들만 맞는 화면 */
const screen = (...on: string[]) =>
  vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: on.includes(media), addEventListener: () => {}, removeEventListener: () => {} }));

const home = () =>
  act(() =>
    root.render(
      <Home
        {...({
          workspace: "업무",
          wsIcon: null,
          recent: [],
          pinned: [],
          tabs: [],
          hasWorkspace: true,
          ready: true,
          nodes: [],
          proposals: [],
          local: true,
          keyOf: () => "Mod+n",
          dragWindow: false,
        } as unknown as ComponentProps<typeof Home>)}
      />,
    ),
  );

it("홈의 단추는 터치 화면에서 단축키를 보이지 않는다", () => {
  screen();
  home();
  expect(document.querySelectorAll(".home-actions kbd")).toHaveLength(2);
  screen("(pointer: coarse)");
  act(() => root.render(null));
  home();
  expect(document.querySelectorAll(".home-actions kbd")).toHaveLength(0);
  expect(document.querySelectorAll(".home-actions button")).toHaveLength(2);
});

it("좁은 화면의 설정 메뉴는 한 줄이라, 지금 묶음이 보이게 민다", async () => {
  screen("(max-width: 640px)");
  const show = (section: string) =>
    act(async () =>
      root.render(
        <SettingsModal
          {...({
            section,
            onSection: () => {},
            onClose: () => {},
            commands: [],
            local: true,
            folders: [],
            workspaces: { names: [], current: null },
            dailyWorkspace: null,
          } as unknown as ComponentProps<typeof SettingsModal>)}
        />,
      ),
    );
  await show("general");
  await show("about");
  expect(shown.at(-1)).toBe("정보");
});
