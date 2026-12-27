// @vitest-environment jsdom
import type { SyncReport } from "@keyring-notes/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, shares } from "../api";
import { setLanguage } from "../i18n";
import { loadShares, shareOrigin, urlOf, useShares } from "../shareList";
import { setShareOpener } from "../shareLink";
import { AppShares } from "./appShares";
import type { SyncController, SyncStatus } from "./syncController";

const NOTE = "W/모임.md";
let settings: SyncStatus["settings"];
let lastError: string | null;
let report: Partial<SyncReport> | null;
let left: string[];
let changed: () => void;
let answers: ((req: { method: string; url: string; headers: Record<string, string> }) => [number, unknown] | null)[];
const calls: { method: string; url: string; headers: Record<string, string> }[] = [];
/** 앱의 HTTP 명령이 쓰는 함수 */
const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
  const req = { method: init.method!, url: url.replace("https://n.example", ""), headers: init.headers as Record<string, string> };
  calls.push(req);
  const [status, body] = answers.map((a) => a(req)).find((x) => x !== null) ?? [200, { data: [], nextCursor: null }];
  return new Response(JSON.stringify(body), { status });
});
const webFetch = vi.fn();
let app: AppShares;
beforeEach(() => {
  setLanguage("ko");
  vi.stubGlobal("fetch", webFetch);
  settings = { server: "https://n.example", token: "kd_token", device: "맥", auto: true };
  lastError = null;
  report = { conflicts: [] };
  left = [];
  calls.length = 0;
  answers = [];
  setShareOpener(async () => undefined);
  const sync = {
    get: () => ({ settings, lastError }),
    subscribe: (fn: () => void) => ((changed = fn), () => undefined),
    run: async () => report,
    unsynced: async () => left,
  };
  app = new AppShares(sync as unknown as SyncController, fetchFn as unknown as typeof fetch);
});
afterEach(() => {
  setShareOpener(null);
  vi.unstubAllGlobals();
  expect(webFetch).not.toHaveBeenCalled();
});
const ready = vi.fn(async () => undefined);
/** 요청이 n 번 만들어지고 허용될 때까지. 해시 계산은 진짜 시간이 든다 */
const allowedNow = async (n = 1) => {
  await vi.waitFor(() => expect(calls.filter((c) => c.method === "POST" && c.url.endsWith("/device-approvals"))).toHaveLength(n));
  await vi.advanceTimersByTimeAsync(2500);
};
const approve = () => {
  vi.useFakeTimers();
  answers.push((r) =>
    r.url.endsWith("/device-approvals") ? [201, { id: "r", code: "1" }] : r.url.endsWith("/device-approvals/r") ? [200, { state: "approved" }] : null,
  );
};

it("공유의 요청은 앱의 요청 함수로 연결한 서버에만 가고, 허락의 머리는 바꾸는 요청에만 붙는다", async () => {
  approve();
  const p = app.allowed(ready, () => shares.stop("x"));
  await allowedNow();
  await p;
  await loadShares();
  vi.useRealTimers();
  expect(calls.every((c) => c.headers.authorization === "Bearer kd_token")).toBe(true);
  const secret = app.approval.secret!;
  expect(calls.filter((c) => c.headers["x-keyring-approval"] === secret).map((c) => `${c.method} ${c.url}`)).toEqual([
    "POST /api/v1/orgs/default/shares/x/stop",
  ]);
});

it("서버가 허락이 없다고 하면 한 번 더 받고, 받기 전과 받은 뒤에 동기화를 확인한다", async () => {
  approve();
  let refused = 0;
  const work = vi.fn(async () => {
    if (refused++ === 0) throw new ApiError(403, "forbidden", "", null, "approval_required");
    return "됨";
  });
  const first = app.allowed(ready, async () => "처음");
  await allowedNow();
  expect(await first).toBe("처음");
  ready.mockClear();
  const second = app.allowed(ready, work);
  await allowedNow(2);
  expect(await second).toBe("됨");
  vi.useRealTimers();
  expect(work).toHaveBeenCalledTimes(2);
  expect(ready).toHaveBeenCalledTimes(2);
});

it("동기화하지 못했으면 브라우저를 열지 않는다", async () => {
  await expect(
    app.allowed(
      () => Promise.reject(new Error("동기화 실패")),
      async () => 1,
    ),
  ).rejects.toThrow("동기화 실패");
  expect(calls).toEqual([]);
});

it("실패, 충돌, 서버와 다른 것을 이유와 함께 던지고, 다른 노트의 충돌은 막지 않는다", async () => {
  await app.upToDate(NOTE);
  report = { conflicts: [{ path: "W/다른 노트.md", copy: "" }] };
  await app.upToDate(NOTE);
  report = { conflicts: [{ path: "W/모임/준비물.md", copy: "" }] };
  await expect(app.upToDate(NOTE)).rejects.toThrow("‘준비물’의 변경이 서버와 충돌해");
  lastError = "서버에 연결할 수 없습니다.";
  await expect(app.upToDate(NOTE)).rejects.toThrow("동기화하지 못해 공유할 수 없습니다. 서버에 연결할 수 없습니다.");
  await app.matches([NOTE]);
  left = [NOTE];
  await expect(app.matches([NOTE])).rejects.toThrow("서버와 내용이 달라 공유하지 않았습니다: 모임.");
});

it("연결을 끊거나 다른 서버에 연결하면 허락을 버리고, 주소는 연결한 서버의 것을 쓴다", async () => {
  approve();
  void app.allowed(ready, async () => 1);
  await allowedNow();
  vi.useRealTimers();
  expect(app.approval.secret).not.toBeNull();
  changed();
  expect(app.approval.secret).not.toBeNull();
  expect(shareOrigin()).toBe("https://n.example");
  expect(urlOf({ url: null, address: "/s/x" } as Parameters<typeof urlOf>[0])).toBe("https://n.example/s/x");
  settings = { ...settings!, token: "kd_other" };
  changed();
  expect(app.approval.secret).toBeNull();
  settings = null;
  changed();
  expect(shareOrigin()).toBe(location.origin);
  await expect(shares.list()).rejects.toMatchObject({ code: "sync_not_connected" });
});

it.each([
  ["0.18.0-preview.2", 403, { status: 403, code: "permission_denied", reason: "share_person_only" }, { on: false, old: true }],
  ["0.17.1", 404, { status: 404, code: "not_found" }, { on: false, old: true }],
  ["0.17.1(화면이 받음)", 404, {}, { on: false, old: true }],
  ["공유를 끈 서버", 404, { status: 404, code: "not_found", reason: "share_off" }, { on: false, old: false }],
  ["DB 가 끊긴 서버", 400, { status: 400, code: "bad_request", reason: "share_unavailable" }, { on: true }],
])("%s 를 알아본다", async (_, status, body, expected) => {
  const { createRoot } = await import("react-dom/client");
  const { act, createElement } = await import("react");
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let seen: unknown;
  const Probe = () => ((seen = useShares()), null);
  const root = createRoot(document.createElement("div"));
  await loadShares();
  answers = [() => [status, body]];
  await act(async () => root.render(createElement(Probe)));
  await act(async () => void (await loadShares().catch(() => undefined)));
  expect(seen).toMatchObject(expected);
  await act(async () => root.unmount());
});
