import { describe, expect, it } from "vitest";
import { comboKeys, eventCombo, formatCombo, isMac, normalizeCombo, pressCombo } from "./shortcuts";

const NONE = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };

describe("단축키 입력칸이 받은 키", () => {
  // 설정에서 받은 글과 누를 때 견주는 글이 다르면 바꾼 단축키가 듣지 않는다
  it.each([
    ["KeyK", "k", { ctrlKey: true, metaKey: true }],
    ["KeyK", "ㅏ", { altKey: true }],
    ["Digit1", "!", { shiftKey: true, altKey: true }],
    ["Numpad5", "5", { altKey: true }],
    ["BracketRight", "]", { altKey: true }],
    ["ArrowLeft", "ArrowLeft", { altKey: true, shiftKey: true }],
    ["F2", "F2", {}],
    ["Tab", "Tab", { ctrlKey: true, shiftKey: true }],
    ["Enter", "Enter", { ctrlKey: true, metaKey: true }],
    ["Space", " ", { altKey: true }],
    ["Backspace", "Backspace", { altKey: true }],
  ])("%s(%s)는 누를 때와 같은 글이 된다", (code, key, mods) => {
    const e = { ...NONE, ...mods, code, key, isComposing: false, keyCode: 0 } as KeyboardEvent;
    expect(pressCombo({ ...NONE, ...mods, code, isMac })).toBe(normalizeCombo(eventCombo(e)!));
  });

  it("자리와 이름이 다른 키는 받지 않는다", () => {
    expect(pressCombo({ ...NONE, code: "NumpadAdd", isMac })).toBeUndefined();
    expect(pressCombo({ ...NONE, code: "IntlBackslash", isMac })).toBeUndefined();
  });

  it("키마다 나눈 것을 이으면 보여 주던 글이다", () => {
    for (const combo of ["Mod+Shift+F", "Alt+ArrowLeft", "Ctrl+Tab", "Delete", "Mod+\\"])
      expect(comboKeys(combo).join(isMac ? "" : "+")).toBe(formatCombo(combo));
    expect([comboKeys(undefined), formatCombo("")]).toEqual([[], ""]);
  });
});
