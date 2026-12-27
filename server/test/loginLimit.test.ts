import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issueBrowser, knownBrowser, LoginLimiter, MAX_WAITING, PASSWORD_LIMIT, TooManyAttemptsError } from "../src/loginLimit.js";

const MINUTE = 60_000;
let now: number;
let limiter: LoginLimiter;
beforeEach(() => {
  now = 1_000_000;
  limiter = new LoginLimiter(() => now);
});
afterEach(() => vi.restoreAllMocks());

const attempt = (ok: boolean, bucket = "password", more: { signal?: AbortSignal; compare?: () => boolean | Promise<boolean> } = {}) =>
  limiter.check({ bucket, max: PASSWORD_LIMIT, compare: () => ok, ...more });
const fill = async (bucket?: string) => {
  for (let i = 0; i < PASSWORD_LIMIT; i++) expect(await attempt(false, bucket)).toBe(false);
};

describe("LoginLimiter", () => {
  it("한도만큼 틀리면 맞는 값도 비교하지 않고, 기다릴 시간을 알린다", async () => {
    await fill();
    const compare = vi.fn(() => true);
    const e = await attempt(true, "password", { compare }).catch((x) => x);
    expect(e).toBeInstanceOf(TooManyAttemptsError);
    expect(e).toMatchObject({ code: "too_many_attempts", params: { minutes: 15 }, retryAfter: 900 });
    expect(compare).not.toHaveBeenCalled();
  });

  it("맞은 한 번은 돌려주고, 앞서 틀린 것은 남긴다", async () => {
    for (let i = 0; i < 50; i++) expect(await attempt(true)).toBe(true);
    for (let i = 0; i < PASSWORD_LIMIT - 1; i++) await attempt(false);
    expect(await attempt(true)).toBe(true);
    await attempt(false);
    await expect(attempt(true)).rejects.toBeInstanceOf(TooManyAttemptsError);
  });

  it("틀린 때부터 15분이 지나면 하나씩 풀린다", async () => {
    await attempt(false);
    now += 5 * MINUTE;
    for (let i = 1; i < PASSWORD_LIMIT; i++) await attempt(false);
    await expect(attempt(true)).rejects.toMatchObject({ retryAfter: 600 });
    now += 10 * MINUTE;
    expect(await attempt(false)).toBe(false);
    await expect(attempt(true)).rejects.toMatchObject({ retryAfter: 300 });
    now += 5 * MINUTE;
    expect(await attempt(true)).toBe(true);
  });

  it("칸이 다르면 서로 걸리지 않는다", async () => {
    await fill();
    expect(await attempt(true, "password:다른 브라우저")).toBe(true);
    expect(await attempt(true, "change")).toBe(true);
  });

  it("비교는 한 번에 하나씩이고, 함께 기다리는 수를 넘으면 비교하지 않는다", async () => {
    let running = 0;
    let most = 0;
    let compared = 0;
    const compare = async () => {
      most = Math.max(most, ++running);
      compared++;
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return true;
    };
    const all = await Promise.allSettled(Array.from({ length: MAX_WAITING + 5 }, (_, i) => attempt(true, `칸 ${i}`, { compare })));
    expect(most).toBe(1);
    expect(compared).toBe(MAX_WAITING);
    const refused = all.flatMap((r) => (r.status === "rejected" ? [r.reason] : []));
    expect(refused).toHaveLength(5);
    expect(refused[0]).toMatchObject({ retryAfter: 1 });
    expect(await attempt(true, "칸 24", { compare })).toBe(true);
  });

  it("차례를 기다리다 끊긴 요청은 비교하지 않고 세지도 않는다", async () => {
    const gone = new AbortController();
    const compare = vi.fn(() => false);
    const slow = attempt(true, "password", { compare: () => new Promise((r) => setTimeout(() => r(true), 5)) });
    const waiting = Array.from({ length: PASSWORD_LIMIT - 1 }, () => attempt(false, "password", { signal: gone.signal, compare }));
    gone.abort();
    expect(await slow).toBe(true);
    for (const r of await Promise.allSettled(waiting)) expect(r).toMatchObject({ status: "rejected", reason: { code: "request_gone" } });
    expect(compare).not.toHaveBeenCalled();
    await fill();
  });

  it("비교가 오류로 끝나면 세지 않고, 뒤에 기다리는 것도 이어진다", async () => {
    const broken = attempt(true, "password", {
      compare: () => {
        throw new Error("깨짐");
      },
    });
    const next = attempt(true);
    await expect(broken).rejects.toThrow("깨짐");
    expect(await next).toBe(true);
    await fill();
  });
});

describe("로그인한 적이 있는 브라우저의 표", () => {
  const key = "k".repeat(64);
  it("이 서버가 낸 것만 받고, 서명 키가 바뀌면 못 쓴다", () => {
    const value = issueBrowser(key);
    expect(knownBrowser(key, value)).toBe(value.split(".")[0]);
    expect(knownBrowser("다른 키", value)).toBeNull();
    expect(knownBrowser(null, value)).toBeNull();
    expect(knownBrowser(key, issueBrowser(key).split(".")[0] + "." + value.split(".")[1])).toBeNull();
    for (const bad of [undefined, "", "a.b", `${value}x`]) expect(knownBrowser(key, bad)).toBeNull();
  });
});
