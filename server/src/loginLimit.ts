import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { KeyedError } from "./vault.js";

/**
 * 비밀번호와 설정 코드를 비교하는 횟수의 한도. 비교하는 자리는 모두 `LoginLimiter.check` 를 지난다.
 *
 * - **비교하기 전에 센다.** 맞으면 그 한 번만 돌려준다. 앞서 틀린 것은 그대로 남는다. 비교하지 못하고 끝난 것도 돌려준다.
 * - **한도에 닿으면 맞는 값도 비교하지 않는다**(429 와 Retry-After). 맞을 때만 받아 주면 그 답이 곧 맞혀 보는 창구가 된다.
 * - **비교는 한 번에 하나씩** 하고, 기다리는 수에도 한도가 있다. 기다리는 동안 연결이 끊기면 비교하지 않는다.
 *
 * 세는 자리(칸)는 요청의 IP 로 나누지 않는다. 믿을 프록시를 정하는 설정이 없어, 프록시 뒤에서는 모두 한 주소로 보이고
 * X-Forwarded-For 는 보내는 쪽이 적은 값이다. 대신 **전에 로그인한 브라우저는 따로 센다**(knownBrowser). 그래서 모르는 쪽이 한도를
 * 채워도 주인은 쓰던 브라우저에서 비밀번호로 들어온다. 세션, 기기와 에이전트의 토큰, 패스키는 비밀번호를 비교하지 않아 걸리지 않는다.
 * 처음 쓰는 브라우저에서 비밀번호로만 들어오려는 주인은 한도가 풀릴 때까지 기다린다.
 *
 * 기록은 프로세스 메모리에 있고 서버를 다시 켜면 비워진다. 서버는 한 프로세스다(orgLock.ts).
 */
const WINDOW_MS = 15 * 60_000;
/** 칸 하나가 15분에 비교하는 수. 비밀번호는 여덟 글자가 최소고, 이 한도면 하루 960번이다 */
export const PASSWORD_LIMIT = 10;
/** 설정 코드는 48비트 무작위라 맞혀 볼 수 없다. 로그의 코드를 잘못 옮겨 적은 사람을 막지 않게 넉넉히 둔다 */
export const SETUP_LIMIT = 100;
/** 함께 기다리는 비교의 수(하나에 수십 ms) */
export const MAX_WAITING = 20;

/** 429 와 Retry-After 로 답한다 */
export class RateLimitedError extends KeyedError {
  readonly retryAfter: number;
  constructor(waitMs: number, code: "too_many_attempts" | "too_many_requests" = "too_many_requests") {
    const seconds = Math.max(1, Math.ceil(waitMs / 1000));
    super(code, { minutes: Math.ceil(seconds / 60) });
    this.retryAfter = seconds;
  }
}
export class TooManyAttemptsError extends RateLimitedError {
  constructor(waitMs: number) {
    super(waitMs, "too_many_attempts");
  }
}

/** 기다리는 동안 요청이 끊겨 비교하지 않았다. 받을 사람이 없는 답이다 */
export class GoneError extends KeyedError {
  constructor() {
    super("request_gone");
  }
}

export interface Attempt {
  /** 이 칸에 센다. 이름이 다르면 서로 걸리지 않는다 */
  bucket: string;
  max: number;
  /** 요청이 끊겼는지 */
  signal?: AbortSignal;
  compare: () => boolean | Promise<boolean>;
}

export class LoginLimiter {
  /** 칸 → 창 안에서 비교했거나 비교할 것의 시각(오래된 것부터) */
  private buckets = new Map<string, number[]>();
  private queue: Promise<unknown> = Promise.resolve();
  private waiting = 0;

  constructor(private now: () => number = () => performance.now()) {}

  async check({ bucket, max, signal, compare }: Attempt): Promise<boolean> {
    const at = this.now();
    this.prune(at);
    const used = this.buckets.get(bucket) ?? [];
    if (used.length >= max) throw new TooManyAttemptsError(used[0]! + WINDOW_MS - at);
    if (this.waiting >= MAX_WAITING) throw new TooManyAttemptsError(1000);
    used.push(at);
    this.buckets.set(bucket, used);
    const giveBack = () => {
      const i = used.indexOf(at);
      if (i >= 0) used.splice(i, 1);
    };
    this.waiting++;
    const turn = this.queue.then(async () => {
      if (signal?.aborted) throw new GoneError();
      return compare();
    });
    this.queue = turn.catch(() => undefined);
    try {
      const ok = await turn;
      if (ok) giveBack();
      return ok;
    } catch (e) {
      giveBack();
      throw e;
    } finally {
      this.waiting--;
    }
  }

  /** 창을 벗어난 기록을 뺀다. 칸의 배열은 그대로 쓴다(비교 중인 요청이 쥐고 있다) */
  private prune(at: number): void {
    for (const [key, used] of this.buckets) {
      while (used.length > 0 && used[0]! <= at - WINDOW_MS) used.shift();
      if (used.length === 0) this.buckets.delete(key);
    }
  }
}

/** 전에 비밀번호나 패스키로 로그인한 브라우저의 표. 로그인을 대신하지 않고 세는 칸만 나눈다 */
export const BROWSER_COOKIE = "keyring_browser";
export const BROWSER_DAYS = 400;

const browserSig = (key: string, id: string) => createHmac("sha256", key).update(`known-browser\0${id}`).digest();

/** 표의 값. 로그인 쿠키의 서명 키를 쓰므로 비밀번호를 바꾸면 함께 못 쓴다 */
export function issueBrowser(key: string): string {
  const id = randomBytes(16).toString("base64url");
  return `${id}.${browserSig(key, id).toString("base64url")}`;
}

/** 이 서버가 낸 표면 그 id, 아니면 null. 지어낸 표로는 새 칸을 얻지 못한다 */
export function knownBrowser(key: string | null, value: string | undefined): string | null {
  const m = /^([\w-]{22})\.([\w-]{43})$/.exec(value ?? "");
  if (!m || key === null) return null;
  const got = Buffer.from(m[2], "base64url");
  const want = browserSig(key, m[1]);
  return got.length === want.length && timingSafeEqual(got, want) ? m[1] : null;
}
