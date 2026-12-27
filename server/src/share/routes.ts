import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { Readable } from "node:stream";
import type { ZipSource } from "@keyring-notes/core";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { errorText } from "../logText.js";
import { TooManyAttemptsError } from "../loginLimit.js";
import type { ApiEnv } from "../v1.js";
import { goneHtml, noteHtml, passwordHtml, type Lang } from "./page.js";
import { PASS_HOURS, type ShareService } from "./service.js";

/**
 * 링크로 공유한 노트의 바깥 화면(`/s/…`). 로그인 없이 연다.
 *
 * **앱과 나눈다.** 앱의 로그인 쿠키를 읽지 않고, 앱의 API 를 부르지 않는다. 화면은 `sandbox` 안에서 출처 없이 돌아 앱의 쿠키와 저장소에
 * 닿지 못하고, 스크립트는 nonce 가 있는 우리 파일만 돈다. 노트의 HTML 은 그 전에 clean.ts 가 거른다 — 둘 중 하나가 뚫려도 하나가 남는다.
 *
 * **열 수 없는 까닭을 알려 주지 않는다.** 모두 같은 404 다(goneHtml). 던진 오류도 같다.
 */

const langOf = (c: Context): Lang => (/^\s*ko\b/i.test(c.req.header("accept-language") ?? "") ? "ko" : "en");

/** 중간 캐시와 검색 엔진에 남지 않고, 바깥 링크로 주소가 새지 않게 한다 */
const COMMON = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "cross-origin-opener-policy": "same-origin",
};
const csp = (...extra: string[]) =>
  ["default-src 'none'", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", ...extra].join("; ");
const html = (c: Context, status: 200 | 401 | 404 | 429, body: string, policy: string, extra: Record<string, string> = {}) =>
  c.body(body, status, { ...COMMON, "content-type": "text/html; charset=utf-8", "content-security-policy": policy, ...extra });
const gone = (c: Context) => html(c, 404, goneHtml(langOf(c)), csp("img-src data:", "sandbox"));

/** 이미지로 보일 수 있는 첨부. 나머지는 내려받는다 */
const IMAGE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
};

export function mountShare(app: Hono<ApiEnv>, shares: ShareService | null, secure: (c: Context) => boolean): void {
  if (!shares) {
    app.all("/s", gone);
    app.all("/s/*", gone);
    return;
  }
  mountAssets(app);

  const cookieOf = (id: string) => `kn_share_${id.slice(0, 8)}`;
  const passwordPage = (
    c: Context,
    address: string,
    status: 200 | 401 | 429 = 200,
    error?: Parameters<typeof passwordHtml>[2],
    extra?: Record<string, string>,
  ) => html(c, status, passwordHtml(langOf(c), address, error), csp("img-src data:", "form-action 'self'", "sandbox allow-forms"), extra);

  const guard = (work: (c: Context) => Promise<Response>) => async (c: Context) => {
    try {
      return await work(c);
    } catch (e) {
      console.error("share page failed", errorText(e));
      return gone(c);
    }
  };

  const open = (keyed: boolean) =>
    guard(async (c) => {
      const token = c.req.param("token")!;
      const s = await shares.find(token);
      if (!s) return gone(c);
      const address = `/s/${token}`;
      if (s.password && !shares.passed(s, "page", getCookie(c, cookieOf(s.id)))) return passwordPage(c, address);
      const p = await shares.page(s, keyed ? c.req.param("key")! : null);
      if (!p) return gone(c);
      const nonce = randomBytes(16).toString("base64");
      const body = noteHtml(langOf(c), address, nonce, p);
      return html(
        c,
        200,
        p.share.password ? body.replaceAll(shares.signSlot, shares.pass(p.share, "file")) : body,
        // allow-same-origin 을 주지 않는다. 주면 이 화면이 앱과 같은 출처가 된다
        csp(
          `script-src 'nonce-${nonce}'`,
          "img-src 'self' data:",
          "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals",
        ),
      );
    });
  app.get("/s/:token", open(false));
  app.get("/s/:token/:key", open(true));

  app.post(
    "/s/:token",
    bodyLimit({ maxSize: 4096, onError: gone }),
    guard(async (c) => {
      const token = c.req.param("token")!;
      const s = await shares.find(token);
      if (!s?.password) return gone(c);
      const { password } = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
      let ok: boolean;
      try {
        ok = await shares.checkPassword(s, typeof password === "string" ? password : "", c.req.raw.signal);
      } catch (e) {
        if (!(e instanceof TooManyAttemptsError)) throw e;
        return passwordPage(c, `/s/${token}`, 429, { key: "wait", minutes: Math.ceil(e.retryAfter / 60) }, { "retry-after": String(e.retryAfter) });
      }
      if (!ok) return passwordPage(c, `/s/${token}`, 401, { key: "wrong" });
      setCookie(c, cookieOf(s.id), shares.pass(s, "page"), {
        httpOnly: true,
        // 메일이나 메신저에서 연 링크에도 보낸다. 이 쿠키로는 읽기만 한다
        sameSite: "Lax",
        secure: secure(c),
        path: `/s/${token}`,
        maxAge: PASS_HOURS * 3600,
      });
      return c.body(null, 303, { ...COMMON, location: `/s/${token}` });
    }),
  );

  app.get(
    "/s/:token/f/:key",
    guard(async (c) => {
      const s = await shares.find(c.req.param("token")!);
      if (!s) return gone(c);
      // 출처가 없는 화면의 이미지 요청에는 브라우저가 쿠키를 보내지 않는다. 주소에 짧게 사는 서명을 붙인다
      if (s.password && !shares.passed(s, "file", c.req.query("t"))) return gone(c);
      const f = await shares.file(s, c.req.param("key")!);
      if (!f) return gone(c);
      const ext = f.path.split(".").pop()!.toLowerCase();
      const type = IMAGE[ext];
      const name = encodeURIComponent(f.path.split("/").pop()!.normalize("NFC")).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
      return c.body(bytes(f.data), 200, {
        ...COMMON,
        // 이미지 요청의 출처가 비어 있어 same-origin 이면 막힌다
        "cross-origin-resource-policy": "cross-origin",
        "content-type": type ?? "application/octet-stream",
        "content-length": String(f.data instanceof Uint8Array ? f.data.byteLength : f.data.size),
        // SVG 를 주소로 열면 문서로 돈다. 이미지로 보일 때는 이 헤더를 보지 않는다
        "content-disposition": `${type && ext !== "svg" ? "inline" : "attachment"}; filename*=UTF-8''${name}`,
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      });
    }),
  );
  app.all("/s", gone);
  app.all("/s/*", gone);
}

const bytes = (data: Uint8Array | ZipSource): Uint8Array<ArrayBuffer> | ReadableStream =>
  data instanceof Uint8Array ? new Uint8Array(data) : (Readable.toWeb(Readable.from(data.read())) as ReadableStream);

/** 스타일, 글꼴, 스크립트. 비밀이 없는 고정 파일이라 캐시한다 */
function mountAssets(app: Hono<ApiEnv>): void {
  const need = createRequire(import.meta.url);
  const own = path.resolve(import.meta.dirname, "../../assets/share");
  const katex = path.dirname(need.resolve("katex/dist/katex.min.css"));
  // 빌드한 서버는 이 파일 하나만 갖는다(server/scripts/assets.mjs)
  const bundled = path.join(import.meta.dirname, "mermaid.min.js");
  const mermaid = existsSync(bundled) ? bundled : path.join(path.dirname(need.resolve("mermaid")), "mermaid.min.js");
  const css =
    readFileSync(path.join(own, "reader.css"), "utf8") + readFileSync(path.join(katex, "katex.min.css"), "utf8").replaceAll("url(fonts/", "url(/s/_/fonts/");
  const files = new Map<string, [type: string, read: () => Promise<string | Buffer>]>([
    ["reader.css", ["text/css; charset=utf-8", async () => css]],
    ["reader.js", ["text/javascript; charset=utf-8", () => readFile(path.join(own, "reader.js"))]],
    ["mermaid.js", ["text/javascript; charset=utf-8", () => readFile(mermaid)]],
  ]);
  app.get("/s/_/:file{.+}", async (c) => {
    const name = c.req.param("file");
    const font = /^fonts\/([\w-]+\.woff2)$/.exec(name)?.[1];
    const [type, read] = font ? ["font/woff2", () => readFile(path.join(katex, "fonts", font))] : (files.get(name) ?? []);
    const data = await read?.().catch(() => null);
    if (!type || !data) return gone(c);
    return c.body(typeof data === "string" ? data : new Uint8Array(data), 200, {
      "content-type": type,
      "cache-control": "public, max-age=86400",
      // sandbox 안의 화면은 출처가 없어 글꼴을 CORS 로 받는다
      "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin",
    });
  });
}
