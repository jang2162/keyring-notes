// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShareInfo, SharePreview } from "./api";
import { setLanguage } from "./i18n";
import { ShareDialog, SharesView } from "./Share";
import { askOk } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (path: string, o = {}) => ({
  path,
  title: path.split("/").pop()!.replace(".md", ""),
  depth: path.split("/").length - 2,
  broken: false,
  files: [],
  links: [],
  hiddenLinks: [],
  hiddenEmbeds: [],
  external: [],
  widgets: 0,
  ...o,
});
const shared = (o: Partial<ShareInfo> = {}): ShareInfo => ({
  id: "s1",
  path: "W/a.md",
  title: "a",
  address: "/s/TOKEN",
  url: "https://notes.example.com/s/TOKEN",
  pinned: false,
  pinnedAt: null,
  access: "link",
  expiresAt: null,
  expired: false,
  paused: null,
  notes: ["W/a.md"],
  differs: false,
  added: [],
  exists: true,
  ...o,
});

let root: Root;
let el: HTMLElement;
let preview: SharePreview;
let listed: ShareInfo[];
/** 이 요청은 실패한다: `POST …/stop` 처럼 방법과 주소의 끝 */
let failing: { at: string; status: number; reason: string } | null;
const closed = vi.fn();
let sent: { method: string; path: string; body: Record<string, unknown> }[];
beforeEach(() => {
  setLanguage("ko");
  sent = [];
  listed = [];
  failing = null;
  closed.mockClear();
  preview = {
    path: "W/a.md",
    notes: [
      note("W/a.md", { files: [{ path: "W/바다.jpg", size: 2048, location: true }], links: ["W/a/b.md"], hiddenLinks: ["비공개"] }),
      note("W/a/b.md"),
      note("W/a/c.md"),
    ],
    agents: 2,
    devices: 1,
    base: "https://notes.example.com",
    share: null,
  };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url, "http://x");
    const method = init?.method ?? "GET";
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const body = method === "GET" ? null : (JSON.parse(String(init!.body)) as Record<string, unknown>);
    if (body) sent.push({ method, path: pathname, body });
    if (failing && `${method} ${pathname}`.endsWith(failing.at)) return json({ status: failing.status, code: "x", reason: failing.reason }, failing.status);
    if (pathname.endsWith("/preview")) return json(preview);
    if (method === "GET") return json({ data: listed, nextCursor: null });
    if (/stop(-all)?$/.test(pathname)) return json({ ok: true });
    const share = shared({ notes: ["W/a.md", ...(body!.notes as string[])], access: body!.access as "link" });
    preview = { ...preview, share };
    return json(share);
  });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
});
const open = () => act(async () => root.render(<ShareDialog path="W/a.md" title="a" onClose={closed} />));
const all = () => document.body.textContent!;
const button = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label);
const press = (label: string) => act(async () => button(label)!.click());
const nameOf = (i: HTMLInputElement) =>
  [...(i.labels ?? [])].map((l) => l.textContent).join("") +
  (i.getAttribute("aria-labelledby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join("");
const toggle = (label: string) =>
  act(async () => [...document.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].find((i) => nameOf(i).includes(label))!.click());
const select = (value: string) =>
  act(async () => {
    const s = [...document.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === value))!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(s, value);
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });

it("공유하기 전에 나가는 것과 빠지는 것을 모두 보이고, 하위 노트는 고르기 전에 들지 않는다", async () => {
  await open();
  for (const text of ["노트 1개, 첨부 1개", "바다.jpg", "촬영 위치 포함", "사진 1장에 촬영 위치", "비공개, b", "에이전트 2개", "동기화하는 앱에서"])
    expect(all()).toContain(text);
  await press("공유 시작");
  expect(sent).toEqual([
    { method: "POST", path: "/api/v1/orgs/default/shares", body: { path: "W/a.md", notes: [], pinned: false, access: "link", days: null } },
  ]);
  expect(document.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe("https://notes.example.com/s/TOKEN");
});

it("하위 노트를 켜면 모두 고르고, 하나씩 뺄 수 있다", async () => {
  await open();
  await toggle("하위 노트 포함");
  expect(all()).toContain("노트 3개");
  await toggle("c");
  expect(all()).toContain("노트 2개");
  await press("공유 시작");
  expect(sent[0]!.body.notes).toEqual(["W/a/b.md"]);
});

it("비밀번호를 정하지 않으면 시작할 수 없고, 정한 값은 저장한 뒤 이 창에서만 보인다", async () => {
  await open();
  await select("password");
  expect(button("공유 시작")!.disabled).toBe(true);
  await press("자동 생성");
  await press("공유 시작");
  const { password } = sent[0]!.body as { password: string };
  expect(password).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  expect([...document.querySelectorAll<HTMLInputElement>("input[readonly]")].map((i) => i.value)).toContain(password);
  expect(all()).toContain("이 창을 닫으면 다시 볼 수 없습니다");
});

it("멈춘 공유와 끝난 공유는 까닭을 알리고, 고정한 것이 다르면 다시 고정한다", async () => {
  preview.share = shared({ paused: "agent" });
  await open();
  expect(all()).toContain("에이전트가 공유한 노트를 수정해");
  await press("다시 공유");
  expect(sent[0]).toMatchObject({ method: "PUT", path: "/api/v1/orgs/default/shares/s1" });
  await act(async () => root.unmount());

  root = createRoot(el);
  preview.share = shared({ pinned: true, pinnedAt: "2026-12-01T00:00:00Z", differs: true });
  await open();
  expect(all()).toContain("다시 고정하면 공유되는 내용");
  // 고정한 것은 앱에서 이름을 바꿔도, 에이전트가 고쳐도 달라지지 않는다
  expect(all()).not.toMatch(/동기화하는 앱|에이전트 2개/);
  await press("현재 버전으로 다시 고정");
  expect(sent[1]).toMatchObject({ method: "POST", path: "/api/v1/orgs/default/shares/s1/pin" });
});

const OFF = { status: 503, reason: "share_unavailable" };
const confirmStop = async (label: string) => {
  await press(label);
  await act(async () => askOk()!.click());
};

it("중지가 실패하면 창과 오류가 남고, 성공했을 때만 닫힌다", async () => {
  preview.share = shared();
  await open();
  failing = { at: "POST /api/v1/orgs/default/shares/s1/stop", ...OFF };
  await confirmStop("공유 중지");
  expect(closed).not.toHaveBeenCalled();
  expect(all()).toContain("데이터베이스에 연결하지 못해");
  expect(button("공유 중지")!.disabled).toBe(false);
  // 답을 받지 못해 다시 눌렀는데 이미 닫혀 있으면 닫힌 것이다
  failing = { ...failing, status: 404, reason: "share_missing" };
  await confirmStop("공유 중지");
  expect(closed).toHaveBeenCalledTimes(1);
});

it("중지는 됐는데 목록을 받지 못해도 창은 닫힌다", async () => {
  preview.share = shared();
  await open();
  failing = { at: "GET /api/v1/orgs/default/shares", ...OFF };
  await confirmStop("공유 중지");
  expect(closed).toHaveBeenCalledTimes(1);
});

it.each(["/shares/preview", "/shares"])("저장은 됐는데 GET %s 를 받지 못하면 저장했다고 알리고, 다시 눌러도 새로 만들지 않는다", async (at) => {
  await open();
  failing = { at: `GET /api/v1/orgs/default${at}`, ...OFF };
  await press("공유 시작");
  expect(all()).toContain("저장했지만 최신 상태를 불러오지 못했습니다");
  expect(document.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe("https://notes.example.com/s/TOKEN");
  expect(button("공유 시작")).toBeUndefined();
  await toggle("현재 버전으로 고정");
  await press("저장");
  expect(sent.map((x) => x.method)).toEqual(["POST", "PUT"]);
});

it("저장이 실패하면 저장했다고 하지 않고, 이미 공유한 노트면 그 공유를 보인다", async () => {
  await open();
  failing = { at: "POST /api/v1/orgs/default/shares", ...OFF };
  await press("공유 시작");
  expect(all()).not.toContain("저장했지만");
  expect(button("공유 시작")).toBeDefined();
  failing = { ...failing, status: 409, reason: "share_exists" };
  preview = { ...preview, share: shared() };
  await press("공유 시작");
  expect(all()).toContain("이미 공유한 노트입니다");
  expect(button("공유 중지")).toBeDefined();
});

it.each([
  ["공유 중지", "/shares/s1/stop"],
  ["모두 중지", "/shares/stop-all"],
])("목록의 %s 가 실패하면 목록이 그대로 보이면서 오류가 나온다", async (label, at) => {
  listed = [shared(), shared({ id: "s2", title: "둘째" })];
  await act(async () => root.render(<SharesView />));
  failing = { at: `POST /api/v1/orgs/default${at}`, ...OFF };
  await confirmStop(label);
  for (const text of ["데이터베이스에 연결하지 못해", "둘째", "주소 복사"]) expect(all()).toContain(text);
  failing = null;
  listed = [];
  await confirmStop(label);
  expect(all()).toContain("공유한 노트가 없습니다");
  expect(all()).not.toContain("데이터베이스");
});

it("목록과 공유 창이 같은 주소를 준다. PUBLIC_URL 이 없으면 지금 접속한 주소다", async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  listed = [shared()];
  await act(async () => root.render(<SharesView />));
  await press("주소 복사");
  expect(writeText).toHaveBeenLastCalledWith("https://notes.example.com/s/TOKEN");
  await act(async () => root.unmount());
  root = createRoot(el);
  listed = [shared({ url: null })];
  await act(async () => root.render(<SharesView />));
  await press("주소 복사");
  expect(writeText).toHaveBeenLastCalledWith(`${location.origin}/s/TOKEN`);
  delete (navigator as { clipboard?: unknown }).clipboard;
});
