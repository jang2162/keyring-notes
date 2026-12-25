// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ReviewPanel } from "./Curation";
import { setLanguage } from "./i18n";
import { askBox, askButtons, askOk } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = { id: "p1", status: "pending", agent: "봇", message: "정리", createdAt: "2026-01-01T00:00:00Z", files: [], preview: [], ops: [] };
let root: Root;
let el: HTMLElement;
let posts: string[];
beforeEach(async () => {
  setLanguage("ko");
  posts = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, "http://x");
    if (init?.method === "POST") posts.push(`${pathname} ${String(init.body)}`);
    const one = /proposals\/p1$/.test(pathname);
    const body = one ? P : /settings/.test(pathname) ? { reviewPaths: [] } : { data: [P], proposals: [P], nextCursor: null };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () => root.render(<ReviewPanel onClose={() => undefined} onChanged={() => undefined} onOpen={() => undefined} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
});
const press = async (text: string) => {
  const b = [...document.querySelectorAll<HTMLElement>("button, a, [role=button]")].find((x) => x.textContent!.includes(text))!;
  await act(async () => b.click());
};

it("거절은 이유 칸의 Enter 로 되지 않고, 취소는 아무것도 하지 않고, 빨간 버튼을 눌러야 된다", async () => {
  await press("정리");
  await press("거절");
  const input = askBox()!.querySelector("input")!;
  for (const type of ["keydown", "keypress", "keyup"])
    act(() => void input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", keyCode: 13, charCode: 13, bubbles: true, cancelable: true })));
  await act(async () => undefined);
  expect(posts).toEqual([]);
  expect(askBox()!.textContent).toContain("승인할 수 없습니다");
  await act(async () => askButtons()[0].click());
  expect([askBox(), posts]).toEqual([null, []]);
  await press("거절");
  await act(async () => askOk()!.click());
  expect(posts).toHaveLength(1);
  expect(posts[0]).toContain("p1/reject");
});
