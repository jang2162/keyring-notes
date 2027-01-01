// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UIProvider } from "@develma/ui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { DEFAULT_PREFS, getPrefs, setPrefs } from "./prefs";
import { KeySettings } from "./Settings";
import { isMac, keyCapture, type Command } from "./shortcuts";
import { uiLabels } from "./uiLabels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const command = (id: string, label: string, keys?: string): Command => ({ id, label, group: "탐색", keys, run: () => undefined });
const COMMANDS = [command("open", "열기", "Mod+O"), command("find", "검색", "Mod+Shift+F"), command("next", "다음 탭", "Ctrl+Tab")];

describe("단축키 바꾸기", () => {
  let root: Root;
  let host: HTMLElement;
  beforeEach(() => {
    setLanguage("ko");
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root.render(<KeySettings commands={COMMANDS} query="" />));
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    setPrefs({ keys: DEFAULT_PREFS.keys });
  });
  const start = (label: string) =>
    act(() =>
      [...host.querySelectorAll("tr")]
        .find((r) => r.textContent!.includes(label))!
        .querySelector("button")!
        .click(),
    );
  const press = (code: string, mods: KeyboardEventInit = {}) =>
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true, ...mods })));
  const mod = isMac ? { metaKey: true } : { ctrlKey: true };

  it("키를 받는 동안에만 앱의 단축키를 끈다", () => {
    start("열기");
    expect(keyCapture.active).toBe(true);
    press("Escape");
    expect([keyCapture.active, getPrefs().keys]).toEqual([false, DEFAULT_PREFS.keys]);
    start("열기");
    act(() => root.render(null));
    expect(keyCapture.active).toBe(false);
  });

  it("겹치는 키를 주면 그쪽 키를 끄고 알린다", () => {
    start("열기");
    press("KeyF", { ...mod, shiftKey: true });
    expect(getPrefs().keys).toMatchObject({ open: "Mod+Shift+F", find: "" });
    expect(host.querySelector('[role="status"]')?.textContent).toContain("검색");
  });

  it("Tab 이 든 조합도 줄 수 있다", () => {
    start("검색");
    press("Tab", { ctrlKey: true, shiftKey: true });
    expect(getPrefs().keys.find).toBe(isMac ? "Ctrl+Shift+Tab" : "Mod+Shift+Tab");
  });

  it("영어 화면에서는 낭독기가 읽는 키 이름도 영어다", () => {
    setLanguage("en");
    const symbols = "`\\[],=-.';/".split("").map((key) => command(key, `Run ${key}`, `Mod+${key}`));
    const arrows = ["Left", "Right", "Up", "Down"].map((side) => command(side, `Go ${side}`, `Mod+Arrow${side}`));
    act(() =>
      root.render(
        <UIProvider labels={uiLabels()} toastRegion={false}>
          <KeySettings commands={[...symbols, ...arrows]} query="" />
        </UIProvider>,
      ),
    );
    const names = [...host.querySelectorAll("td button")].map((b) => `${b.getAttribute("aria-label")} ${b.textContent}`);
    expect(names).toHaveLength(15);
    expect(names.filter((n) => /[가-힣]/.test(n))).toEqual([]);
    expect(names.join("\n")).toContain("Comma");
  });
});
