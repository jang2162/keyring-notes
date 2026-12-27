import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { RateLimitedError } from "./loginLimit.js";
import { PathError } from "@keyring-notes/core";
import { ForbiddenError, NotFoundError } from "./vault.js";
import type { ConfigStore } from "./config.js";

/**
 * 앱(기기)이 사람의 허락을 받는 일. 기기 토큰은 그 컴퓨터의 다른 프로그램도 읽을 수 있어, 사람만 해야 하는 일에는 토큰으로 충분하지 않다.
 *
 * 1. 앱이 무작위 비밀을 만들어 메모리에만 두고, 그 SHA-256(challenge)으로 요청을 만든다.
 * 2. 사람이 브라우저에서 로그인하고, 앱에 보이는 확인 번호와 견준 뒤 허용한다.
 * 3. 허용하면 challenge 가 그 기기의 허가가 된다. 앱은 비밀을 `APPROVAL_HEADER` 로 함께 보낸다.
 *
 * **서버는 비밀을 만들지도 돌려주지도 않는다.** 토큰만 가진 쪽은 요청의 상태를 보더라도 허가로 쓸 것을 얻지 못한다.
 *
 * - 기기마다 기다리는 요청은 하나다. 새 요청이 앞의 것을 밀어내지 않는다. 거두는 것은 비밀을 가진 쪽만 한다.
 * - 모두 메모리에 있어 서버를 다시 켜면 없어진다. 비밀번호를 바꾸면(명령줄에서도) 저장한 해시가 달라져 듣지 않는다.
 */
export const APPROVAL_HEADER = "x-keyring-approval";
export const APPROVAL_HOURS = 12;
export const REQUEST_MINUTES = 10;
/** 한 기기가 15분에 만드는 요청 */
export const REQUEST_LIMIT = 10;
/** 한 기기가 1분에 상태를 묻는 수. 앱은 2초마다 묻는다 */
export const POLL_LIMIT = 90;

export type ApprovalState = "pending" | "approved" | "denied";

interface Request {
  id: string;
  device: string;
  challenge: string;
  code: string;
  state: ApprovalState;
  expires: number;
  /** 만들 때의 비밀번호 해시 */
  password: string | null;
}
interface Approval {
  challenge: string;
  expires: number;
  password: string | null;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

export class DeviceApprovals {
  private requests = new Map<string, Request>();
  /** 기기마다 하나 */
  private approvals = new Map<string, Approval>();
  private uses = new Map<string, number[]>();

  constructor(private config: ConfigStore) {}

  // ── 앱이 하는 일 ──

  request(device: string, challenge: unknown) {
    if (typeof challenge !== "string" || !/^[0-9a-f]{64}$/.test(challenge)) throw new PathError("field_required", { field: "challenge" });
    const waiting = this.open().find((r) => r.device === device && r.state === "pending");
    if (waiting) throw new ForbiddenError("approval_waiting", { minutes: Math.ceil((waiting.expires - Date.now()) / 60_000) });
    this.count(`request:${device}`, REQUEST_LIMIT, 15 * 60_000);
    const r: Request = {
      id: randomBytes(16).toString("base64url"),
      device,
      challenge,
      code: String(randomInt(1_000_000)).padStart(6, "0"),
      state: "pending",
      expires: Date.now() + REQUEST_MINUTES * 60_000,
      password: this.password(),
    };
    this.requests.set(r.id, r);
    return { id: r.id, code: r.code, expiresAt: iso(r.expires) };
  }

  /** 요청의 상태. 허가로 쓸 수 있는 것은 담지 않는다 */
  state(device: string, id: string) {
    this.count(`poll:${device}`, POLL_LIMIT, 60_000);
    const r = this.open().find((x) => x.id === id && x.device === device);
    if (!r) throw new NotFoundError("approval_missing");
    return { state: r.state, expiresAt: iso(r.state === "approved" ? (this.approvals.get(device)?.expires ?? r.expires) : r.expires) };
  }

  /** 요청을 거둔다. 토큰만 가진 쪽이 기다리는 요청을 치우고 제 것을 넣지 못하게 비밀을 본다 */
  cancel(device: string, id: string, secret: unknown): void {
    const r = this.open().find((x) => x.id === id && x.device === device);
    if (!r || r.state !== "pending" || typeof secret !== "string" || !matches(r.challenge, secret)) throw new NotFoundError("approval_missing");
    this.requests.delete(id);
  }

  /** 이 비밀이 이 기기의 살아 있는 허가인가 */
  allows(device: string, secret: string | undefined): boolean {
    const a = this.approvals.get(device);
    return !!a && secret !== undefined && a.expires > Date.now() && a.password === this.password() && matches(a.challenge, secret);
  }

  // ── 브라우저에 로그인한 사람이 하는 일 ──

  waiting() {
    const { devices } = this.config.get();
    return this.open().flatMap((r) => {
      const device = devices.find((d) => d.id === r.device);
      return device && r.state === "pending" ? [{ id: r.id, device: device.name, code: r.code, expiresAt: iso(r.expires) }] : [];
    });
  }

  /** 한 번만 정한다 */
  decide(id: string, allow: boolean): void {
    const r = this.open().find((x) => x.id === id);
    if (!r || r.state !== "pending") throw new NotFoundError("approval_missing");
    r.state = allow ? "approved" : "denied";
    if (allow) this.approvals.set(r.device, { challenge: r.challenge, expires: Date.now() + APPROVAL_HOURS * 3600_000, password: r.password });
  }

  /** 기기를 끊었다 */
  forget(device: string): void {
    this.approvals.delete(device);
    for (const r of this.requests.values()) if (r.device === device) this.requests.delete(r.id);
  }

  private password = () => this.config.get().owner.passwordHash;
  /** 살아 있는 요청. 끝난 것은 여기서 버린다 */
  private open(): Request[] {
    const password = this.password();
    for (const r of this.requests.values()) if (r.expires <= Date.now() || r.password !== password) this.requests.delete(r.id);
    return [...this.requests.values()];
  }
  private count(key: string, max: number, span: number): void {
    const now = Date.now();
    const used = (this.uses.get(key) ?? []).filter((at) => at > now - span);
    this.uses.set(key, used);
    if (used.length >= max) throw new RateLimitedError(used[0]! + span - now);
    used.push(now);
  }
}

const iso = (at: number) => new Date(at).toISOString();
const matches = (challenge: string, secret: string) => timingSafeEqual(Buffer.from(challenge, "hex"), sha256(secret));
