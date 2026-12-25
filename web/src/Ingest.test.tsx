// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IngestDialog } from "./Ingest";
import { setLanguage } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLElement;
beforeEach(() => {
  setLanguage("ko");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ data: [], nextCursor: null }), { headers: { "content-type": "application/json" } }));
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
});

it("파일 칸은 Tab 으로 닿는 버튼이고, 누르면 파일 고르기를 연다", async () => {
  await act(async () => root.render(<IngestDialog workspace="W" onClose={() => undefined} onDone={() => undefined} />));
  const tab = [...document.querySelectorAll<HTMLElement>('button, [role="radio"], input[type="radio"], label')].find((b) => b.textContent === "파일")!;
  await act(async () => tab.click());
  const zone = document.querySelector<HTMLElement>(".dropzone")!;
  expect(zone.tagName).toBe("BUTTON");
  expect(zone.tabIndex).toBe(0);
  const choose = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => undefined);
  await act(async () => zone.click());
  expect(choose).toHaveBeenCalledOnce();
  choose.mockRestore();
});
