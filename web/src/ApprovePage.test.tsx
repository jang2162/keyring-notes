// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApprovePage } from "./ApprovePage";
import { setLanguage } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let el: HTMLElement;
let root: Root;
let waiting: { id: string; device: string; code: string }[];
let posted: string[];
let gone: boolean;
beforeEach(() => {
  setLanguage("ko");
  vi.useFakeTimers();
  waiting = [{ id: "a", device: "작업실 맥북", code: "048213" }];
  posted = [];
  gone = false;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (init?.method !== "POST") return json({ data: waiting, nextCursor: null });
    posted.push(url.split("/device-approvals/")[1]!);
    return gone ? json({ status: 404, code: "not_found", reason: "approval_missing" }, 404) : json({ ok: true });
  });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const show = () => act(async () => root.render(<ApprovePage />));
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (label: string, at = 0) => [...el.querySelectorAll("button")].filter((b) => b.textContent === label)[at]!;

it("번호와 기기를 보이고, 뜬 직후에는 허용할 수 없으며 초점도 버튼에 없다. 거부는 바로 된다", async () => {
  await show();
  for (const text of ["‘작업실 맥북’에서 노트를 공유하도록", "048 213", "같은 번호가 보일 때만 허용하세요"]) expect(el.textContent).toContain(text);
  expect(button("허용").disabled).toBe(true);
  expect(button("거부").disabled).toBe(false);
  expect(document.activeElement?.tagName).toBe("DIV");
  await act(async () => button("허용").click());
  expect(posted).toEqual([]);
  await pass(1600);
  await act(async () => button("허용").click());
  expect(posted).toEqual(["a/approve"]);
  expect(el.textContent).toContain("허용했습니다");
});

it("저절로 새로 받지 않는다. 보던 요청이 다른 것으로 바뀌지 않는다", async () => {
  await show();
  waiting = [{ id: "b", device: "작업실 맥북", code: "999999" }];
  await pass(60_000);
  expect(el.textContent).toContain("048 213");
  await act(async () => button("허용").click());
  expect(posted).toEqual(["a/approve"]);
});

it("여럿이면 기기마다 따로 정하고, 없으면 없다고 하고, 끝난 것을 누르면 알린다", async () => {
  waiting.push({ id: "b", device: "거실 아이맥", code: "111222" });
  await show();
  await act(async () => button("거부", 1).click());
  expect(posted).toEqual(["b/deny"]);
  expect(el.textContent).toContain("작업실 맥북");
  expect(el.textContent).not.toContain("거실 아이맥");
  gone = true;
  waiting = [];
  await act(async () => button("거부").click());
  expect(el.textContent).toContain("요청이 끝났습니다");
  expect(el.textContent).toContain("기다리는 요청이 없습니다");
});

it("거둔 요청을 누른 뒤 같은 자리에 온 다른 요청은 다시 기다려야 허용할 수 있다", async () => {
  await show();
  await pass(1600);
  gone = true;
  waiting = [{ id: "b", device: "작업실 맥북", code: "999999" }];
  await act(async () => button("허용").click());
  expect(el.textContent).toContain("999 999");
  expect(button("허용").disabled).toBe(true);
  expect(document.activeElement?.tagName).toBe("DIV");
  await act(async () => button("허용").click());
  expect(posted).toEqual(["a/approve"]);
  await pass(1400);
  expect(button("허용").disabled).toBe(true);
  await pass(200);
  expect(button("허용").disabled).toBe(false);
});

it("여럿 가운데 하나를 정해 아래 것이 올라와도 다시 기다린다", async () => {
  waiting.push({ id: "b", device: "거실 아이맥", code: "111222" });
  await show();
  await pass(1600);
  await act(async () => button("허용").click());
  expect(posted).toEqual(["a/approve"]);
  expect(el.textContent).toContain("거실 아이맥");
  expect(button("허용").disabled).toBe(true);
  expect(document.activeElement?.tagName).toBe("DIV");
  await pass(1600);
  expect(button("허용").disabled).toBe(false);
});
