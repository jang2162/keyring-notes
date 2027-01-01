// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { Palette } from "./Palette";
import { Menu } from "./ui";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let coarse = false;
beforeEach(() => {
  setLanguage("ko");
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: coarse && q.includes("coarse"), addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView ??= () => undefined;
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it.each([
  [false, true],
  [true, false],
])("터치가 %s 이면 메뉴와 고르는 창에 단축키가 보이는 것은 %s", async (touch, shown) => {
  coarse = touch;
  await act(async () => root.render(<Menu at={{ x: 0, y: 0 }} items={[{ label: "저장", keys: "Mod+S", run: () => undefined }]} onClose={() => undefined} />));
  const item = document.querySelector('[role="menuitem"]')!;
  expect(item.textContent).toContain("저장");
  expect(item.textContent !== "저장").toBe(shown);
  await act(async () => root.render(<Palette placeholder="찾기" items={[]} hint="↑↓ 선택" onClose={() => undefined} />));
  expect(!!document.querySelector(".palette-hint")).toBe(shown);
});
