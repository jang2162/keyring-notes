import { sha256Hex } from "@keyring-notes/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ApiError, type Send } from "./api";
import { ApprovalCancelled, BrowserApproval } from "./approval";

/** 허락의 요청을 받는 서버. 시험이 state 를 정한다 */
let state: string | Error;
let sent: { method: string; url: string; body: unknown }[];
let refuse: Error | null;
const open = vi.fn(async () => undefined);
const send: Send = async <T>(method: string, url: string, body?: unknown) => {
  sent.push({ method, url: url.replace("/api/v1/orgs/default/device-approvals", ""), body });
  if (method === "POST" && refuse) throw refuse;
  if (method === "POST") return { id: "r1", code: "123456", expiresAt: "" } as T;
  if (state instanceof Error) throw state;
  return { state, expiresAt: "" } as T;
};
let a: BrowserApproval;
beforeEach(() => {
  vi.useFakeTimers();
  state = "pending";
  sent = [];
  refuse = null;
  open.mockClear();
  a = new BrowserApproval(send, open);
});
afterEach(() => vi.useRealTimers());
/** 해시 계산은 진짜 시간이 든다. 요청이 나갈 때까지 기다린다 */
const asked = (n = 1) => vi.waitFor(() => expect(sent.filter((x) => x.method === "POST")).toHaveLength(n));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** 끝난 결과를 글로. 기다리는 중이면 null */
const watch = (p: Promise<void>) => {
  const out: { end: string | null; error?: unknown } = { end: null };
  p.then(
    () => (out.end = "허용"),
    (e) => ((out.end = (e as { code?: string }).code ?? (e as Error).constructor.name), (out.error = e)),
  );
  return out;
};

it("해시만 보내고, 허용되면 그 비밀을 쥔다. 두 번 불러도 요청은 하나다", async () => {
  const one = watch(a.ask());
  const two = watch(a.ask());
  await asked();
  await pass(3000);
  expect(open).toHaveBeenCalledTimes(1);
  expect(a.code()).toBe("123456");
  expect(a.secret).toBeNull();
  state = "approved";
  await pass(3000);
  expect([one.end, two.end, a.code()]).toEqual(["허용", "허용", null]);
  const posts = sent.filter((x) => x.method === "POST");
  expect(posts).toEqual([{ method: "POST", url: "", body: { challenge: await sha256Hex(a.secret!) } }]);
  expect(JSON.stringify(sent)).not.toContain(a.secret);
});

it("비밀은 요청마다 새로 만든다", async () => {
  state = "approved";
  const seen = new Set<string>();
  for (let i = 0; i < 3; i++) {
    void a.ask();
    await asked(i + 1);
    await pass(3000);
    seen.add(a.secret!);
  }
  expect(seen.size).toBe(3);
});

it.each([
  ["거부", "denied", "approval_denied"],
  ["서버에서 끝남", new ApiError(404, "not_found", "", null, "approval_missing"), "approval_expired"],
])("%s 는 까닭을 던지고 비밀을 남기지 않는다", async (_, next, code) => {
  const w = watch(a.ask());
  await asked();
  await pass(100);
  state = next;
  await pass(3000);
  expect([w.end, a.secret, a.code()]).toEqual([code, null, null]);
});

it("잠깐 끊기거나 서버가 바쁘면 계속 기다리고, 답이 끝내 없으면 끝난다", async () => {
  const w = watch(a.ask());
  await asked();
  for (const e of [new TypeError("fetch failed"), new ApiError(502, "error", ""), new ApiError(429, "rate_limited", "", null, "too_many_requests")]) {
    state = e;
    await pass(3000);
    expect(w.end).toBeNull();
  }
  await pass(11 * 60_000);
  expect(w.end).toBe("approval_expired");
});

it("취소하면 비밀을 내고 거두고, 만드는 사이에 취소해도 요청을 남기거나 브라우저를 열지 않는다", async () => {
  const w = watch(a.ask());
  await asked();
  await pass(100);
  await a.cancel();
  await pass(10);
  expect(w.error).toBeInstanceOf(ApprovalCancelled);
  const last = sent.at(-1)!;
  expect(last.url).toBe("/r1/cancel");
  expect(await sha256Hex((last.body as { secret: string }).secret)).toBe((sent[0]!.body as { challenge: string }).challenge);

  sent = [];
  open.mockClear();
  const early = watch(a.ask());
  void a.cancel();
  await asked(2);
  await pass(3000);
  expect(early.error).toBeInstanceOf(ApprovalCancelled);
  expect(sent.map((x) => x.url)).toEqual(["", "/r1/cancel"]);
  expect(open).not.toHaveBeenCalled();
});

it("요청을 만들지 못하면 브라우저를 열지 않고, 연결을 바꾸면 쥔 비밀을 버린다", async () => {
  refuse = new ApiError(403, "forbidden", "", null, "approval_waiting", { minutes: 9 });
  const w = watch(a.ask());
  await asked();
  await pass(100);
  expect(w.error).toBe(refuse);
  expect(open).not.toHaveBeenCalled();
  refuse = null;
  state = "approved";
  void a.ask();
  await asked(2);
  await pass(3000);
  expect(a.secret).not.toBeNull();
  a.forget();
  expect(a.secret).toBeNull();
});
