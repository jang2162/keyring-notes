import { KeyedError, ORG_API, sha256Hex } from "@keyring-notes/core";
import { useSyncExternalStore } from "react";
import { ApiError, type Send } from "./api";

/**
 * 앱이 브라우저에서 사람의 허락을 받는다(서버의 approvals.ts). 비밀은 이 창의 메모리에만 있고, 서버에는 해시로 요청을 만든다.
 * 허용되면 그 비밀을 함께 보내는 요청만 받는다. **비밀을 디스크, localStorage, 로그, 주소에 두지 않는다.** 앱을 끄면 사라진다.
 */
export const APPROVAL_HEADER = "x-keyring-approval";
const URL_BASE = `${ORG_API}/device-approvals`;
const POLL_MS = 2000;
/** 서버의 10분보다 조금 길게. 서버의 답을 받지 못해도 끝난다 */
const GIVE_UP_MS = 10.5 * 60_000;

/** 기다리는 화면을 사람이 닫았다. 오류로 보이지 않는다 */
export class ApprovalCancelled extends Error {}

interface Pending {
  id: string;
  secret: string;
  code: string;
}

export class BrowserApproval {
  /** 허용된 비밀. 끝났는지는 서버가 정한다(403 approval_required 면 다시 묻는다) */
  private allowed: string | null = null;
  private pending: Pending | null = null;
  private asking: Promise<void> | null = null;
  private stop = new AbortController();
  private subs = new Set<() => void>();

  constructor(
    private send: Send,
    /** 연결한 서버의 확인 화면을 기본 브라우저로 연다 */
    private open: () => Promise<void>,
  ) {}

  get secret(): string | null {
    return this.allowed;
  }
  /** 기다리는 요청의 확인 번호. 기다리지 않으면 null */
  code = (): string | null => this.pending?.code ?? null;
  subscribe = (fn: () => void): (() => void) => (this.subs.add(fn), () => void this.subs.delete(fn));
  private set(p: Pending | null) {
    this.pending = p;
    for (const fn of this.subs) fn();
  }

  /** 허용될 때까지 기다린다. 거부, 만료, 취소는 던진다. 두 번 불러도 요청은 하나다 */
  ask(): Promise<void> {
    if (!this.asking) {
      this.stop = new AbortController();
      this.asking = this.wait(this.stop.signal).finally(() => (this.asking = null));
    }
    return this.asking;
  }

  private async wait(stop: AbortSignal): Promise<void> {
    this.allowed = null;
    const secret = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const { id, code } = await this.send<{ id: string; code: string }>("POST", URL_BASE, { challenge: await sha256Hex(secret) });
    this.set({ id, secret, code });
    // 만드는 사이에 취소했다
    if (stop.aborted) await this.cancel();
    // 브라우저를 열지 못해도 기다린다. 화면에 다시 여는 버튼이 있다
    if (!stop.aborted) await this.open().catch(() => undefined);
    try {
      const until = Date.now() + GIVE_UP_MS;
      while (Date.now() < until && !stop.aborted) {
        await pause(POLL_MS, stop);
        if (stop.aborted) break;
        const state = await this.state(id);
        if (stop.aborted) break;
        if (state === "denied") throw new KeyedError("approval_denied");
        if (state === "approved") {
          this.allowed = secret;
          return;
        }
      }
      throw stop.aborted ? new ApprovalCancelled() : new KeyedError("approval_expired");
    } finally {
      this.set(null);
    }
  }

  private async state(id: string): Promise<string> {
    try {
      return (await this.send<{ state: string }>("GET", `${URL_BASE}/${id}`)).state;
    } catch (e) {
      if (e instanceof ApiError && e.key === "approval_missing") throw new KeyedError("approval_expired");
      if (e instanceof ApiError && e.status < 500 && e.status !== 429) throw e;
      // 잠깐 끊긴 것이면 계속 기다린다
      return "pending";
    }
  }

  reopen = (): Promise<void> => this.open();

  /** 기다리던 요청을 거둔다. 거두지 못하면 서버에서 10분 뒤에 끝난다 */
  cancel = async (): Promise<void> => {
    this.stop.abort();
    const p = this.pending;
    if (!p) return;
    await this.send("POST", `${URL_BASE}/${p.id}/cancel`, { secret: p.secret }).catch(() => undefined);
  };

  /** 서버 연결이 바뀌었다 */
  forget(): void {
    this.allowed = null;
    this.stop.abort();
  }
}

/** 기다리는 요청의 확인 번호 */
export const useApprovalCode = (a: BrowserApproval | null): string | null =>
  useSyncExternalStore(
    (fn) => a?.subscribe(fn) ?? (() => undefined),
    () => a?.code() ?? null,
  );

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal.aborted) return done();
    const end = () => (clearTimeout(timer), signal.removeEventListener("abort", end), done());
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end);
  });
}
