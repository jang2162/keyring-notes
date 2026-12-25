import http from "node:http";
import https from "node:https";
import { isIP, type Socket } from "node:net";
import { PathError } from "@keyring-notes/core";
import { guardedLookup, isPrivateAddress, type LookupFn } from "./netGuard.js";

export interface WebhookSendOptions {
  headers: Record<string, string>;
  body: string;
  /** 사설·루프백 주소로 보내도 되는가(KEYRING_WEBHOOK_ALLOW_PRIVATE) */
  allowPrivate: boolean;
  timeoutMs: number;
  /** 시험용: 이름 풀이(기본 시스템 DNS) */
  resolve?: LookupFn;
  /** 시험용: 주소 판정(기본 isPrivateAddress) */
  isPrivate?: (ip: string) => boolean;
}

/**
 * 웹훅 하나를 보내고 응답 상태를 돌려준다. 본문은 읽지 않는다.
 * 리다이렉트는 따라가지 않는다 — 서명한 본문이 소유자가 적지 않은 주소로 가지 않게.
 * 사설 주소를 막을 때의 지킴은 마켓 받기와 같다(docs/guides/marketplace.md 「마켓 받기와 나가는 요청」).
 */
export async function sendWebhook(input: string, opts: WebhookSendOptions): Promise<number> {
  const url = new URL(input);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new PathError("config.webhook_protocol");
  if (url.username || url.password) throw new PathError("url_credentials");
  const isPrivate = opts.isPrivate ?? isPrivateAddress;
  const privateError = () => new PathError("webhook_private_address", { host: url.hostname });
  // IP 글자는 lookup 을 타지 않으므로 접속 전에 본다. IPv6 글자의 hostname 은 대괄호를 품는다
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!opts.allowPrivate && isIP(host) && isPrivate(host)) throw privateError();
  const signal = AbortSignal.timeout(opts.timeoutMs);
  return new Promise<number>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(
      url,
      {
        method: "POST",
        headers: { accept: "*/*", ...opts.headers, "content-length": String(Buffer.byteLength(opts.body)) },
        signal,
        // 막을 때는 전역 agent 를 쓰지 않는다 — 프록시를 타면 lookup 이 불리지 않아 판정이 무의미해진다
        ...(opts.allowPrivate
          ? {}
          : { agent: false, lookup: guardedLookup({ allowPrivate: false, resolve: opts.resolve, isPrivate, privateError }) as http.RequestOptions["lookup"] }),
      },
      (res) => {
        res.on("error", () => undefined);
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    if (!opts.allowPrivate) {
      req.on("socket", (socket: Socket) => {
        // 둘째 줄: 실제로 붙은 주소를 한 번 더 본다
        const guard = (ip: string | undefined) => {
          if (ip && isPrivate(ip)) req.destroy(privateError());
        };
        socket.on("connectionAttempt", (ip: string) => guard(ip));
        socket.on("connect", () => guard(socket.remoteAddress));
      });
    }
    req.on("error", (e) => reject(signal.aborted ? new Error("timeout") : e));
    req.end(opts.body);
  });
}
