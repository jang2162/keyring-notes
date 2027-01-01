import { timingSafeEqual } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseDocEdits, PLUGIN_NAME_RE, WIDGET_FRAME_SCRIPT_HASH, zipChunks, type LockEntry } from "@keyring-notes/core";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Level, Principal } from "./access.js";
import { SESSION_COOKIE, validDeviceName, type ConfigStore } from "./config.js";
import { adminRoutes, type AdminDeps } from "./admin.js";
import { PasskeyError, PasskeyService } from "./passkeys.js";
import type { ChangeFeed } from "./events.js";
import { handleMcpRequest } from "./mcp.js";
import type { Ingestor } from "./ingest.js";
import type { MarketCache } from "./marketCache.js";
import type { NoteIndex } from "./noteindex.js";
import type { ReviewQueue } from "./review.js";
import type { SemanticIndex } from "./embeddings.js";
import type { Wiki } from "./wiki.js";
import { PathError } from "./paths.js";
import { ScopedVault } from "./scoped.js";
import { SyncManifest } from "./sync.js";
import { ConflictError, ForbiddenError, KeyedError, NotFoundError, type Op, type Vault } from "./vault.js";
import { serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { llmsTxt } from "./llmsTxt.js";
import { BROWSER_COOKIE, BROWSER_DAYS, issueBrowser, knownBrowser, LoginLimiter, PASSWORD_LIMIT, SETUP_LIMIT, TooManyAttemptsError } from "./loginLimit.js";
import { APPROVAL_HEADER, DeviceApprovals } from "./approvals.js";
import { mountShare } from "./share/routes.js";
import type { ShareInput, ShareService } from "./share/service.js";
import { ApiRoutes, list, type ApiContext, type ApiEnv } from "./v1.js";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
};

export interface AppOptions {
  vault: Vault;
  index: NoteIndex;
  config: ConfigStore;
  wiki: Wiki;
  ingestor: Ingestor;
  /** 관리 콘솔(백업·업데이트·보안 설정). vault·index·wiki·config는 위와 같은 것을 쓴다. */
  admin: Omit<AdminDeps, "vault" | "index" | "wiki" | "config" | "limiter" | "approvals">;
  /**
   * 위젯 플러그인 폴더(<이름>.js). 볼트 밖에 두며 API·에이전트로는 쓸 수 없다.
   * 플러그인은 브라우저에서 소유자 권한으로 돌아가므로 믿을 수 있는 코드만 넣는다.
   */
  pluginsDir?: string;
  /** 의미 검색(설정했을 때만) */
  semantic?: SemanticIndex;
  /** 변경 검토 대기열(없으면 모든 변경을 바로 반영) */
  review?: ReviewQueue;
  /** 비밀번호가 없을 때 웹에서 처음 설정하는 데 쓰는 일회용 코드(서버 로그에만 나온다). */
  setupCode?: () => string | null;
  /** 마켓 패키지 캐시(없으면 /api/market/* 은 404) */
  market?: MarketCache;
  /** 볼트 변경 알림(없으면 /api/events 는 404) */
  feed?: ChangeFeed;
  /** 링크로 공유(없으면 꺼진 서버다) */
  shares?: ShareService | null;
}

/** 앱 페이지에 거는 보안 헤더. 첨부 파일(/api/raw)은 자기 CSP(sandbox)를 따로 건다. */
const APP_CSP = [
  "default-src 'self'",
  // keyring-widget iframe(srcdoc)이 이 CSP 를 물려받는다 — 부트스트랩 해시와 그것이 붙이는 blob: 위젯 코드(core widgetFrame.ts)
  `script-src 'self' ${WIDGET_FRAME_SCRIPT_HASH} blob:`,
  // CodeMirror가 <style>을 넣고, 차트 툴팁이 style 속성을 쓴다
  "style-src 'self' 'unsafe-inline'",
  // 클립한 문서의 원격 이미지
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

type Env = ApiEnv;

function requirePath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0) throw new PathError("field_required", { field: "path" });
  return value;
}

function optionalHash(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) throw new PathError("base_hash_invalid");
  return value;
}

/** 0 이상의 정수 쿼리 값(없거나 빈 글이면 undefined). `1e3`·`2.9`·음수·글자는 거절한다 */
function optionalCount(value: string | undefined, field: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^\d+$/.test(value)) throw new PathError("integer_required", { field });
  return Number(value);
}

/** 켜고 끄는 옵션(없으면 기본값) */
function optionalBool(value: unknown): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new PathError("boolean_required");
  return value;
}

/** 첨부 바이트 응답(/raw·/trash/raw) */
function rawResponse(c: ApiContext, path: string, data: Uint8Array) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const type = MIME[ext] ?? "application/octet-stream";
  return c.body(new Uint8Array(data), 200, {
    "content-type": type,
    // SVG 등에 섞인 스크립트가 앱 출처로 실행되지 않게 한다.
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "x-content-type-options": "nosniff",
  });
}

/** 받는 쪽이 끊으면 stop 으로 알리고(조각을 내지 않고 CRC 를 세는 중일 수 있다) chunks 도 끝내 열어 둔 파일을 닫는다. 도중에 던지면 연결이 끊겨, 받는 쪽이 잘린 파일을 다 받은 것으로 알지 않는다 */
function streamOf(make: (stop: AbortSignal) => AsyncGenerator<Uint8Array, void>): ReadableStream<Uint8Array<ArrayBuffer>> {
  const stop = new AbortController();
  const chunks = make(stop.signal);
  const source: UnderlyingDefaultSource<Uint8Array<ArrayBuffer>> = {
    async pull(controller) {
      const step = await chunks.next();
      if (step.done) controller.close();
      else controller.enqueue(step.value as Uint8Array<ArrayBuffer>);
    },
    async cancel() {
      stop.abort();
      await chunks.return();
    },
  };
  // 받는 쪽이 당길 때만 읽는다 — HEAD 요청은 본문을 버리므로 첫 파일도 열지 않는다
  return new ReadableStream(source, { highWaterMark: 0 });
}

/** 한글 등 ASCII 밖의 이름은 filename* 로 준다(RFC 6266) */
function attachmentNamed(name: string): string {
  const encoded = encodeURIComponent(name.normalize("NFC")).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename*=UTF-8''${encoded}`;
}

function requireHash(value: unknown): string {
  const h = optionalHash(value);
  if (h === null) throw new PathError("field_required", { field: "baseHash" });
  return h;
}

function bearer(c: Context): string | undefined {
  const h = c.req.header("authorization");
  const m = h && /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : undefined;
}

function isHttps(c: Context): boolean {
  return new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";
}

export function createApp({ vault, index, config, wiki, ingestor, admin, setupCode, review, semantic, pluginsDir, market, feed, shares = null }: AppOptions) {
  const app = new Hono<Env>();
  const limiter = new LoginLimiter();
  const approvals = new DeviceApprovals(config);
  const passkeys = new PasskeyService(config, admin.publicUrl);
  const secureCookies = (c: Context) => isHttps(c) || (admin.publicUrl ?? "").startsWith("https:");
  const allowedHosts = admin.allowedHosts?.map((h) => h.toLowerCase());

  // DNS 리바인딩 방지: 허용한 호스트 이름으로 온 요청만 받는다(설정했을 때). 컨테이너 헬스체크용 localhost는 늘 허용.
  app.use("*", async (c, next) => {
    if (allowedHosts && allowedHosts.length > 0) {
      // node 서버는 Host 헤더로 요청 URL을 만들므로 URL의 호스트 이름이 곧 Host 헤더다
      const host = new URL(c.req.url).hostname.toLowerCase().replace(/^\[|\]$/g, "");
      if (!allowedHosts.includes(host) && !["localhost", "127.0.0.1", "::1"].includes(host)) {
        return c.text(serverText("error.host_not_allowed"), 421);
      }
    }
    await next();
    const h = c.res.headers;
    if (!h.has("content-security-policy")) h.set("content-security-policy", APP_CSP);
    h.set("x-content-type-options", "nosniff");
    h.set("x-frame-options", "DENY");
    if (!h.has("referrer-policy")) h.set("referrer-policy", "same-origin");
    h.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (c.req.path.startsWith("/api/")) h.set("cache-control", h.get("cache-control") ?? "no-store");
  });

  // 데스크톱·모바일 앱은 출처(origin)가 달라 CORS가 필요하다. 쿠키가 아니라 Authorization 헤더(기기 토큰)로
  // 인증하는 요청과 기기 등록에만 응답을 열어 준다. 쿠키 로그인 응답은 다른 출처에서 읽을 수 없다.
  app.use("/api/*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && c.req.method === "OPTIONS") {
      return c.body(null, 204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, PUT, DELETE",
        "access-control-allow-headers": "authorization, content-type, x-keyring-upload",
        "access-control-max-age": "600",
      });
    }
    await next();
    if (origin && (bearer(c) !== undefined || c.req.path === "/api/auth/device" || c.req.path === "/api/health")) {
      c.res.headers.set("access-control-allow-origin", "*");
    }
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  /** 오류 응답: error(종류)·code(메시지 키 error.<code>)·params(끼워 넣을 값)·message(서버 언어의 글). 화면은 code로 번역한다 */
  const fail = (
    c: Context,
    status: 400 | 401 | 403 | 404 | 409 | 415 | 429 | 500,
    error: string,
    code: string,
    params: Record<string, string | number> = {},
    extra: Record<string, unknown> = {},
  ) => c.json({ error, code, params, message: serverText(`error.${code}`, params), ...extra }, status);
  const keyed = (err: KeyedError) => ({ code: err.code, params: err.params as Record<string, string | number> });

  app.onError((err, c) => {
    if (err instanceof TooManyAttemptsError) {
      c.header("retry-after", String(err.retryAfter));
      return fail(c, 429, "too_many_attempts", err.code, keyed(err).params);
    }
    if (err instanceof ConflictError) return fail(c, 409, "conflict", err.code, keyed(err).params, { currentHash: err.currentHash });
    if (err instanceof NotFoundError) return fail(c, 404, "not_found", err.code, keyed(err).params);
    if (err instanceof ForbiddenError) return fail(c, 403, "forbidden", err.code, keyed(err).params);
    if (err instanceof PathError) return fail(c, 400, "bad_request", err.code, keyed(err).params);
    if (err instanceof PasskeyError) return fail(c, 400, "passkey", err.code, keyed(err).params);
    if (err instanceof KeyedError) return fail(c, 400, "bad_request", err.code, keyed(err).params);
    if (err instanceof SyntaxError) return fail(c, 400, "bad_request", "bad_json");
    console.error(errorText(err));
    return fail(c, 500, "internal", "internal");
  });

  /** 요청한 쪽: 에이전트·기기 토큰(Authorization: Bearer) 또는 소유자 로그인 쿠키. */
  const principalOf = (c: Context): Principal | null => {
    const token = bearer(c);
    if (token !== undefined) return config.deviceByToken(token) ?? config.agentByToken(token);
    if (config.verifySession(getCookie(c, SESSION_COOKIE))) return config.ownerPrincipal();
    return null;
  };

  // ── 위젯 플러그인 모듈: 소유자 로그인 필요 ──
  app.get("/plugins/:file", async (c) => {
    if (!config.verifySession(getCookie(c, SESSION_COOKIE))) return c.text(serverText("error.login_required"), 401);
    const m = /^(.+)\.js$/.exec(c.req.param("file"));
    if (!pluginsDir || !m || !PLUGIN_NAME_RE.test(m[1])) return c.text(serverText("error.plugin_missing"), 404);
    try {
      const code = await readFile(path.join(pluginsDir, `${m[1]}.js`), "utf8");
      return c.body(code, 200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache" });
    } catch {
      return c.text(serverText("error.plugin_missing"), 404);
    }
  });

  // ── /llms.txt: 인증 없이 여는 정적 안내. 앱 페이지의 SPA 대체 경로(index.ts)보다 먼저 등록되므로 가로채이지 않는다. ──
  app.get("/llms.txt", (c) => c.body(llmsTxt(admin.publicUrl), 200, { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" }));

  // ── MCP: 에이전트 토큰만 받는다 ──
  app.all("/mcp", async (c) => {
    const principal = config.agentByToken(bearer(c));
    if (!principal) {
      c.header("www-authenticate", 'Bearer realm="keyring-notes"');
      return fail(c, 401, "unauthorized", "agent_token_required");
    }
    const lang = config.get().agentLanguage;
    const scoped = new ScopedVault(vault, principal, index, wiki, review, semantic, config);
    scoped.agentLang = lang;
    return handleMcpRequest(c.req.raw, scoped, ingestor, lang, admin.publicUrl ?? "");
  });

  /** 로그인한 쪽이 볼 수 있는 볼트. 로그인하지 않았으면 null */
  const open = (c: Context): ScopedVault | null => {
    const p = principalOf(c);
    if (!p) return null;
    const scoped = new ScopedVault(vault, p, index, wiki, review, semantic, config);
    scoped.agentLang = config.get().agentLanguage;
    return scoped;
  };

  const api = new Hono<Env>();
  const routes = new ApiRoutes(api, open);

  // 변경 요청은 JSON만 받는다. 다른 사이트의 단순 폼 전송(CSRF)이 preflight 없이 닿는 것을 막는다.
  // 파일 업로드는 원본 바이트를 받되, 사용자 정의 헤더(x-keyring-upload)를 요구해 같은 효과를 낸다.
  api.use("*", async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const ct = c.req.header("content-type") ?? "";
      const upload = routes.bodies.get(c.req.path)?.upload && c.req.header("x-keyring-upload") === "1";
      if (!upload && !ct.toLowerCase().startsWith("application/json")) {
        return fail(c, 415, "bad_request", "json_required");
      }
    }
    await next();
  });
  api.use("*", async (c, next) => {
    // 업로드·웹 클립(페이지 HTML 전체)·일괄 쓰기(노드 되살리기의 첨부 base64)는 크게 받는다. 값은 라우트에 적는다
    const max = routes.bodies.get(c.req.path)?.maxMb ?? (routes.bodies.has(c.req.path) ? null : 10);
    // 백업 업로드는 디스크로 바로 흘려 쓰며 크기를 따로 센다
    if (max === null) return next();
    return bodyLimit({ maxSize: max * 1024 * 1024 })(c, next);
  });

  // ── 로그인 ──
  /** 로그인한 브라우저를 적어 두어, 다음 로그인에서 비밀번호의 한도를 따로 센다(loginLimit.ts) */
  const rememberBrowser = (c: Context) => {
    const key = config.get().sessionKey;
    if (key === null || knownBrowser(key, getCookie(c, BROWSER_COOKIE)) !== null) return;
    setCookie(c, BROWSER_COOKIE, issueBrowser(key), {
      httpOnly: true,
      sameSite: "Strict",
      secure: secureCookies(c),
      path: "/api/auth",
      maxAge: BROWSER_DAYS * 86400,
    });
  };

  api.get("/auth/status", (c) => {
    const p = principalOf(c);
    // 이 표가 생기기 전부터 로그인해 있던 브라우저와, 비밀번호를 바꿔 표가 풀린 브라우저
    if (config.verifySession(getCookie(c, SESSION_COOKIE))) rememberBrowser(c);
    return c.json({
      authenticated: p !== null,
      principal: p ? { name: p.name, kind: p.kind } : null,
      passwordSet: config.get().owner.passwordHash !== null,
      // 이 주소로 등록한 패스키가 있으면 로그인 화면에 "패스키로 로그인"을 보인다
      passkey: (() => {
        try {
          return passkeys.available((c.req.header("x-forwarded-host") ? new URL(`http://${c.req.header("x-forwarded-host")}`) : new URL(c.req.url)).hostname);
        } catch {
          return false;
        }
      })(),
    });
  });

  const signIn = (c: Context) => {
    const s = config.issueSession();
    setCookie(c, SESSION_COOKIE, s.value, { httpOnly: true, sameSite: "Strict", secure: secureCookies(c), path: "/", maxAge: s.maxAge });
    rememberBrowser(c);
    return c.json({ ok: true });
  };
  const passwordOk = async (c: Context, password: unknown): Promise<boolean> => {
    if (typeof password !== "string") return false;
    const browser = knownBrowser(config.get().sessionKey, getCookie(c, BROWSER_COOKIE));
    return limiter.check({
      bucket: browser === null ? "password" : `password:${browser}`,
      max: PASSWORD_LIMIT,
      signal: c.req.raw.signal,
      compare: () => config.checkPassword(password),
    });
  };

  api.post("/auth/login", async (c) => {
    const { password } = await c.req.json();
    if (!(await passwordOk(c, password))) return fail(c, 401, "unauthorized", "wrong_password");
    return signIn(c);
  });

  // 패스키 로그인: 서버가 낸 일회용 도전값에 인증기가 서명하면 비밀번호와 같은 세션을 준다. 서명은 맞혀 볼 수 있는 값이 아니라 횟수를
  // 세지 않는다 — 비밀번호의 한도가 찬 동안에도 주인이 들어오는 길이다
  api.post("/auth/passkey/options", async (c) =>
    c.json(await passkeys.authenticationOptions(passkeys.origin(c.req.header("origin"), new URL(c.req.url).host, c.req.header("x-forwarded-host")))),
  );
  api.post("/auth/passkey/login", async (c) => {
    const { id, response } = await c.req.json();
    if (!(await passkeys.verifyAuthentication(id, response))) return fail(c, 401, "unauthorized", "passkey_failed");
    return signIn(c);
  });

  // 처음 설치: 비밀번호가 아직 없을 때만, 서버 로그에 찍힌 일회용 코드로 웹에서 비밀번호를 정한다.
  api.post("/auth/setup", async (c) => {
    const { code, password } = await c.req.json();
    const expected = setupCode?.() ?? null;
    if (config.get().owner.passwordHash !== null || !expected) {
      return fail(c, 403, "forbidden", "already_set_up");
    }
    const norm = (v: string) => v.replace(/[^0-9a-z]/gi, "").toUpperCase();
    const given = Buffer.from(typeof code === "string" ? norm(code) : "");
    const want = Buffer.from(norm(expected));
    const compare = () => given.length === want.length && timingSafeEqual(given, want);
    if (!(await limiter.check({ bucket: "setup", max: SETUP_LIMIT, signal: c.req.raw.signal, compare }))) {
      return fail(c, 401, "unauthorized", "wrong_setup_code");
    }
    if (typeof password !== "string" || password.length < 8) throw new PathError("password_short");
    // 차례를 기다리는 동안 다른 요청이 먼저 정했을 수 있다
    if (config.get().owner.passwordHash !== null) return fail(c, 403, "forbidden", "already_set_up");
    config.setPassword(password);
    return signIn(c);
  });

  // 앱(데스크톱·모바일) 연결: 비밀번호로 이 기기용 토큰을 받는다. 관리 콘솔에서 기기별로 끊을 수 있다.
  api.post("/auth/device", async (c) => {
    const { password, name } = await c.req.json();
    let ok: boolean;
    try {
      ok = await passwordOk(c, password);
    } catch (e) {
      if (!(e instanceof TooManyAttemptsError)) throw e;
      // 앱은 서버보다 오래된 버전일 수 있고, 모르는 코드는 글로 바꾸지 못한다. 코드 없이 글만 보내면 어느 버전이든 그대로 보인다
      c.header("retry-after", String(e.retryAfter));
      return c.json({ error: "too_many_attempts", message: serverText(`error.${e.code}`, e.params as Record<string, number>) }, 429);
    }
    if (!ok) return fail(c, 401, "unauthorized", "wrong_password");
    let device: string;
    try {
      device = validDeviceName(name);
    } catch (e) {
      throw e instanceof KeyedError ? e : new PathError("invalid", { message: e instanceof Error ? e.message : String(e) });
    }
    const d = config.issueDeviceToken(device);
    return c.json({ id: d.id, name: d.name, token: d.token });
  });

  api.post("/auth/logout", (c) => {
    const session = getCookie(c, SESSION_COOKIE);
    if (session) feed?.endSession(session);
    deleteCookie(c, SESSION_COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // ── 여기부터는 인증 필요. 모든 경로가 ScopedVault(권한 계층)를 지난다 ──
  api.use("*", async (c, next) => {
    const scoped = open(c);
    if (!scoped) return fail(c, 401, "unauthorized", "login_required");
    c.set("scoped", scoped);
    await next();
  });

  routes.add("get", "/whoami", "principals/current", (c) => c.json(c.var.scoped.whoami()));

  // ── 하위 토큰 발급(에이전트 토큰만 — 소유자는 /api/admin/agents). 발급 자체는 볼트 변경이 아니라 검토를 거치지 않는다 ──
  const publicBase = admin.publicUrl ?? "";
  routes.add("get", "/tokens", "agent-tokens", (c) => list(c, "tokens", c.var.scoped.issuedTokens()));
  routes.add("post", "/tokens", "agent-tokens", async (c) => {
    // 소유자 거부가 본문 파싱보다 먼저다(본문 오류로 소유자에게 이 API 의 형식을 알려 주지 않는다)
    if (c.var.scoped.principal.kind !== "agent") throw new ForbiddenError("issue_agent_only");
    // 깨진 JSON·객체가 아닌 본문(null·숫자·배열)은 구조 분해에서 500 이 나지 않게 이름 누락으로 본다
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new PathError("field_required", { field: "name" });
    const { name, rules } = body as { name?: unknown; rules?: unknown };
    if (typeof name !== "string") throw new PathError("field_required", { field: "name" });
    if (!rules || typeof rules !== "object" || Array.isArray(rules)) throw new PathError("rules_invalid");
    return c.json(c.var.scoped.issueToken(name, rules as Record<string, Level>, publicBase));
  });
  routes.add("post", "/tokens/:name/rotate", "agent-tokens/:name/rotate", (c) => c.json(c.var.scoped.rotateIssued(c.req.param("name")!, publicBase)));
  routes.add("delete", "/tokens/:name", "agent-tokens/:name", (c) => c.json(c.var.scoped.revokeIssued(c.req.param("name")!)));

  // ── 앱 동기화: 파일 목록과 해시(소유자만). 내용은 /file·/raw, 쓰기는 /file(baseHash)로 한다 ──
  const manifest = new SyncManifest(vault, (rel) => wiki.isGenerated(rel));
  routes.add("get", "/sync/manifest", "sync-manifests/current", async (c) => {
    if (c.var.scoped.principal.kind !== "owner") throw new ForbiddenError("sync_owner_only");
    return list(c, "files", await manifest.files());
  });

  // ── 볼트 변경 알림(소유자만). 화면이 열어 둔 노트를 다시 읽을 때를 안다 ──
  routes.add("get", "/events", "events", (c) => {
    if (c.var.scoped.principal.kind !== "owner") throw new ForbiddenError("events_owner_only");
    if (!feed) return c.notFound();
    const token = bearer(c);
    const session = token === undefined ? getCookie(c, SESSION_COOKIE) : undefined;
    return feed.open({
      session,
      allowed: () => (token !== undefined ? config.deviceByToken(token) !== null : config.verifySession(session)),
      head: () => vault.git.head(),
    });
  });
  routes.add("post", "/file/state", "files/states", async (c) => {
    const { paths } = await c.req.json();
    if (!Array.isArray(paths)) throw new PathError("field_required", { field: "paths" });
    if (paths.length > 500) throw new PathError("ops_too_many", { max: 500 });
    return list(c, "files", await c.var.scoped.fileStates(paths.map(requirePath)));
  });

  // ── 마켓(소유자만 — 쿠키 로그인 또는 기기 토큰). 설치 API 는 따로 없다: 공통 설정의 잠금을 쓰는 것이 설치다 ──
  const marketOf = (c: ApiContext): MarketCache => {
    if (c.var.scoped.principal.kind !== "owner") throw new ForbiddenError("market_owner_only");
    if (!market) throw new NotFoundError("market_unavailable");
    return market;
  };
  const queryOf = (c: ApiContext, field: string): string => {
    const v = c.req.query(field);
    if (!v) throw new PathError("field_required", { field });
    return v;
  };
  routes.add("get", "/market/index", "packages/index", async (c) =>
    c.json(await marketOf(c).index(queryOf(c, "repo"), { fresh: c.req.query("fresh") === "1" })),
  );
  routes.add("get", "/market/status", "packages/status", (c) => c.json(marketOf(c).status()));
  routes.add("post", "/market/ensure", "packages/ensure", async (c) => {
    const m = marketOf(c);
    const body = (await c.req.json()) as { id?: unknown; entry?: unknown; sizes?: unknown };
    if (typeof body.id !== "string") throw new PathError("field_required", { field: "id" });
    const sizes =
      body.sizes && typeof body.sizes === "object" && Object.values(body.sizes).every((n) => typeof n === "number")
        ? (body.sizes as Record<string, number>)
        : undefined;
    await m.ensure(body.id, body.entry as LockEntry, sizes);
    return c.json({ ok: true });
  });
  // 같은 출처에서 제3자 frame.js 를 내므로 실행할 수 없는 꼴로만 — 앱 페이지 CSP 가 script-src 'self' 라 JS 타입으로 내면
  // HTML 주입 하나로 그 코드가 앱 권한으로 돈다. 화면은 바이트로 받아 iframe 에 글로 건넨다
  routes.add("get", "/market/file", "packages/file", async (c) => {
    const bytes = await marketOf(c).read(queryOf(c, "id"), queryOf(c, "version"), queryOf(c, "path"), queryOf(c, "sha256"));
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": "application/octet-stream",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "attachment",
    });
  });

  routes.add("get", "/tree", "nodes/tree", async (c) => list(c, "tree", await c.var.scoped.tree(c.req.query("folder"))));

  // 노드의 바로 아래 노드(노드 = 노트 A.md + 하위 A/). path가 없으면 워크스페이스 목록
  routes.add("get", "/children", "nodes", async (c) => list(c, "children", await c.var.scoped.children(c.req.query("path") || undefined)));

  routes.add("get", "/documents", "documents", async (c) => list(c, "documents", await c.var.scoped.documents(c.req.query("folder"))));

  routes.add("get", "/file", "files/content", async (c) => c.json(await c.var.scoped.read(requirePath(c.req.query("path")))));

  routes.add("get", "/outline", "files/outline", async (c) => c.json(await c.var.scoped.outline(requirePath(c.req.query("path")))));

  routes.add("get", "/section", "files/section", async (c) => {
    const num = (v: string | undefined) => (v === undefined ? undefined : Number.parseInt(v, 10) || undefined);
    return c.json(
      await c.var.scoped.section(requirePath(c.req.query("path")), {
        heading: c.req.query("heading"),
        startLine: num(c.req.query("start")),
        endLine: num(c.req.query("end")),
      }),
    );
  });

  routes.add("get", "/frontmatter", "documents/frontmatter", async (c) => {
    const fields = c.req
      .query("fields")
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return list(c, "documents", await c.var.scoped.frontmatterList(c.req.query("folder"), fields));
  });

  routes.add("get", "/search", "documents/search", async (c) => {
    const limit = Number.parseInt(c.req.query("limit") ?? "", 10);
    const hits = await c.var.scoped.search(c.req.query("q") ?? "", {
      folder: c.req.query("folder"),
      tags: c.req.queries("tag") ?? [],
      limit: Number.isFinite(limit) ? limit : undefined,
      lines: optionalCount(c.req.query("lines"), "lines"),
    });
    return list(c, "hits", hits);
  });

  routes.add("get", "/topics", "topics", async (c) => list(c, "topics", await c.var.scoped.topics()));

  routes.add("post", "/topics", "topics", async (c) => {
    const body = await c.req.json();
    if (typeof body.name !== "string") throw new PathError("field_required", { field: "name" });
    return c.json(await c.var.scoped.createTopic(body.name));
  });

  routes.add("post", "/ingest", { to: "ingestions", maxMb: 25 }, async (c) => {
    const b = await c.req.json();
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    if (typeof b.topic !== "string") throw new PathError("field_required", { field: "topic" });
    switch (b.kind) {
      case "url":
        if (typeof b.url !== "string") throw new PathError("field_required", { field: "url" });
        return c.json(await ingestor.ingest(c.var.scoped, { kind: "url", topic: b.topic, url: b.url, title: str(b.title) }));
      case "html":
        if (typeof b.html !== "string") throw new PathError("field_required", { field: "html" });
        return c.json(
          await ingestor.ingest(c.var.scoped, {
            kind: "html",
            topic: b.topic,
            html: b.html,
            url: str(b.url),
            selectionHtml: str(b.selectionHtml),
            title: str(b.title),
          }),
        );
      case "text":
        if (typeof b.text !== "string" || typeof b.title !== "string") throw new PathError("field_required", { field: "text, title" });
        return c.json(await ingestor.ingest(c.var.scoped, { kind: "text", topic: b.topic, text: b.text, title: b.title, url: str(b.url) }));
      default:
        throw new PathError("ingest_kind");
    }
  });

  // 첨부 파일 올리기(붙여넣기·끌어놓기, 앱 동기화): 새 파일만(이미 있으면 409). 원본 바이트, 헤더 x-keyring-upload: 1
  routes.add("post", "/attachment", { to: "attachments", upload: true, maxMb: 50 }, async (c) => {
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (data.byteLength === 0) throw new PathError("file_empty");
    return c.json(await c.var.scoped.putAttachment(requirePath(c.req.query("path")), data));
  });

  // 첨부 내용 교체: 같은 경로에 새 바이트(링크가 그대로 이어진다). baseHash 는 지금 내용 해시 — 다르면 409
  routes.add("put", "/attachment", { to: "attachments", upload: true, maxMb: 50 }, async (c) => {
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (data.byteLength === 0) throw new PathError("file_empty");
    return c.json(await c.var.scoped.replaceAttachment(requirePath(c.req.query("path")), data, requireHash(c.req.query("baseHash"))));
  });

  routes.add("post", "/ingest/file", { to: "ingestions/file", upload: true, maxMb: 50 }, async (c) => {
    const topic = c.req.query("topic");
    const name = c.req.query("name");
    if (!topic || !name) throw new PathError("field_required", { field: "topic, name" });
    const data = new Uint8Array(await c.req.arrayBuffer());
    if (data.byteLength === 0) throw new PathError("file_empty");
    return c.json(await ingestor.ingest(c.var.scoped, { kind: "file", topic, filename: name, data, title: c.req.query("title") }));
  });

  routes.add("get", "/backlinks", "documents/backlinks", async (c) => list(c, "backlinks", await c.var.scoped.backlinks(requirePath(c.req.query("path")))));
  routes.add("get", "/properties", "documents/properties", (c) => list(c, "properties", c.var.scoped.properties()));
  routes.add("get", "/mentions", "documents/mentions", async (c) => c.json(await c.var.scoped.mentions(requirePath(c.req.query("path")))));

  routes.add("get", "/plugins", "plugins", async (c) => {
    const files = pluginsDir ? await readdir(pluginsDir).catch(() => [] as string[]) : [];
    const names = files.map((f) => /^(.+)\.js$/.exec(f)?.[1]).filter((n): n is string => !!n && PLUGIN_NAME_RE.test(n));
    return list(c, "plugins", names.sort());
  });

  routes.add("get", "/semantic/status", "documents/semantic-search/status", (c) => {
    if (!semantic) return c.json({ enabled: false });
    const status = semantic.status();
    // 오류 글에 임베딩 주소가 든다
    return c.json({ ...status, lastError: admin.cloud && status.lastError ? serverText("server.hidden_error") : status.lastError });
  });
  routes.add("get", "/semantic", "documents/semantic-search", async (c) => {
    const limit = Number.parseInt(c.req.query("limit") ?? "", 10);
    const hits = await c.var.scoped.semantic(c.req.query("q") ?? "", { folder: c.req.query("folder"), limit: Number.isFinite(limit) ? limit : undefined });
    return list(c, "hits", hits);
  });

  routes.add("get", "/graph", "documents/graph", async (c) => c.json(await c.var.scoped.graph(c.req.query("folder"))));

  routes.add("get", "/lint", "documents/lint", async (c) => {
    const days = Number.parseInt(c.req.query("staleDays") ?? "", 10);
    return c.json(await c.var.scoped.lint({ folder: c.req.query("folder"), staleDays: Number.isFinite(days) && days > 0 ? days : undefined }));
  });

  routes.add("get", "/sources", "documents/sources", async (c) => c.json(await c.var.scoped.sources(requirePath(c.req.query("path")))));

  routes.add("get", "/tags", "documents/tags", async (c) => list(c, "tags", await c.var.scoped.tags(c.req.query("folder"))));

  // 위젯은 읽기 전용이지만 YAML 본문이 길 수 있어 POST로 받는다.
  routes.add("post", "/widget", "widget-queries", async (c) => {
    const body = await c.req.json();
    if (typeof body.source !== "string") throw new PathError("field_required", { field: "source" });
    return c.json(await c.var.scoped.widget(body.source));
  });

  routes.add("post", "/task", "tasks", async (c) => {
    const body = await c.req.json();
    if (!Number.isInteger(body.line) || typeof body.done !== "boolean") throw new PathError("field_required", { field: "line, done" });
    return c.json(await c.var.scoped.setTask(requirePath(body.path), body.line, body.done, requireHash(body.baseHash)));
  });

  routes.add("put", "/file", "files/content", async (c) => {
    const body = await c.req.json();
    if (typeof body.content !== "string") throw new PathError("field_required", { field: "content" });
    return c.json(await c.var.scoped.write(requirePath(body.path), body.content, optionalHash(body.baseHash), { coalesce: optionalBool(body.coalesce) }));
  });

  routes.add("post", "/append", "files/append", async (c) => {
    const body = await c.req.json();
    if (typeof body.content !== "string") throw new PathError("field_required", { field: "content" });
    const base = body.baseHash === undefined ? undefined : optionalHash(body.baseHash);
    return c.json(await c.var.scoped.append(requirePath(body.path), body.content, base));
  });

  // 문서 일부만 고치기: edits 는 { oldText, newText } 또는 { heading, action, content? }
  routes.add("post", "/edit", "files/edit", async (c) => {
    const body = await c.req.json();
    return c.json(await c.var.scoped.edit(requirePath(body.path), parseDocEdits(body.edits), requireHash(body.baseHash)));
  });

  routes.add("delete", "/file", "files/content", async (c) => {
    const body = await c.req.json();
    return c.json(await c.var.scoped.delete(requirePath(body.path), requireHash(body.baseHash)));
  });

  routes.add("post", "/move", "files/move", async (c) => {
    const body = await c.req.json();
    // 노드 옮기기: 노드 노트와 하위 문서·첨부를 한 커밋으로(baseHash 없이, 지금 내용 기준)
    if (body.node === true)
      return c.json(await c.var.scoped.moveNode(requirePath(body.from), requirePath(body.to), { updateLinks: optionalBool(body.updateLinks) }));
    return c.json(
      await c.var.scoped.move(requirePath(body.from), requirePath(body.to), requireHash(body.baseHash), { updateLinks: optionalBool(body.updateLinks) }),
    );
  });

  // 노드 삭제: 노드 노트와 하위 전체를 한 커밋으로. files(지우기 전에 읽은 경로·해시)를 주면 그 사이 바뀌었을 때 409
  routes.add("post", "/node/delete", "nodes/delete", async (c) => {
    const body = await c.req.json();
    const files = Array.isArray(body.files)
      ? body.files.map((f: Record<string, unknown>) => ({ path: requirePath(f?.path), baseHash: requireHash(f?.baseHash) }))
      : undefined;
    return c.json(await c.var.scoped.deleteNode(requirePath(body.path), files));
  });

  routes.add("post", "/batch", { to: "files/batch", maxMb: 50 }, async (c) => {
    const body = await c.req.json();
    if (!Array.isArray(body.operations)) throw new PathError("array_required", { field: "operations" });
    const ops: Op[] = body.operations.map((o: Record<string, unknown>): Op => {
      switch (o?.op) {
        case "write":
          if (typeof o.content !== "string") throw new PathError("field_required", { field: "content" });
          return { op: "write", path: requirePath(o.path), content: o.content, baseHash: optionalHash(o.baseHash) };
        case "append":
          if (typeof o.content !== "string") throw new PathError("field_required", { field: "content" });
          return {
            op: "append",
            path: requirePath(o.path),
            content: o.content,
            baseHash: o.baseHash === undefined ? undefined : optionalHash(o.baseHash),
          };
        case "edit":
          return { op: "edit", path: requirePath(o.path), edits: parseDocEdits(o.edits), baseHash: requireHash(o.baseHash) };
        case "delete":
          return { op: "delete", path: requirePath(o.path), baseHash: requireHash(o.baseHash) };
        case "move":
          return { op: "move", from: requirePath(o.from), to: requirePath(o.to), baseHash: requireHash(o.baseHash) };
        case "put":
          // 첨부 새로 만들기(노드 삭제 되돌리기), baseHash 를 주면 같은 경로의 내용 교체: data는 base64
          if (typeof o.data !== "string") throw new PathError("field_required", { field: "data (base64)" });
          return {
            op: "put",
            path: requirePath(o.path),
            data: new Uint8Array(Buffer.from(o.data, "base64")),
            ...(o.baseHash === undefined ? {} : { baseHash: requireHash(o.baseHash) }),
          };
        default:
          throw new PathError("op_unknown", { op: String(o?.op) });
      }
    });
    const message = typeof body.message === "string" ? body.message : undefined;
    return c.json(await c.var.scoped.batch(ops, message, { updateLinks: optionalBool(body.updateLinks) }));
  });

  routes.add("get", "/raw", "files/raw", async (c) => {
    const { path, data } = await c.var.scoped.readRaw(requirePath(c.req.query("path")));
    return rawResponse(c, path, data);
  });

  // 노드를 ZIP 으로(노트·하위·첨부와 가리키는 노드 밖 첨부). 내용은 읽는 대로 흘려보낸다
  routes.add("get", "/node/zip", "nodes/zip", async (c) => {
    const { node, entries } = await c.var.scoped.exportNode(requirePath(c.req.query("path")));
    return c.body(
      streamOf((stop) => zipChunks(entries, stop)),
      200,
      {
        "content-type": "application/zip",
        "content-disposition": attachmentNamed(`${node.split("/").pop()}.zip`),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    );
  });

  // 휴지통(소유자만): 지운 노트 목록(folder: 워크스페이스, cursor: 앞 쪽의 next)·지우기 직전 내용·되살리기
  routes.add("get", "/trash", "trash-items", async (c) => {
    const page = await c.var.scoped.trash({ folder: c.req.query("folder"), cursor: c.req.query("cursor") || undefined });
    return list(c, "items", page.items, { name: "next", cursor: page.next });
  });
  routes.add("get", "/trash/preview", "trash-items/preview", async (c) => {
    const id = c.req.query("id");
    if (!id) throw new PathError("field_required", { field: "id" });
    return c.json(await c.var.scoped.trashPreview(id, requirePath(c.req.query("path"))));
  });
  routes.add("get", "/trash/raw", "trash-items/raw", async (c) => {
    const id = c.req.query("id");
    if (!id) throw new PathError("field_required", { field: "id" });
    const { path, data } = await c.var.scoped.trashRaw(id, requirePath(c.req.query("path")));
    return rawResponse(c, path, data);
  });
  routes.add("post", "/trash/restore", "trash-items/restore", async (c) => {
    const body = await c.req.json();
    if (typeof body.id !== "string") throw new PathError("field_required", { field: "id" });
    const paths = Array.isArray(body.paths) ? body.paths.map((p: unknown) => requirePath(p)) : undefined;
    return c.json(await c.var.scoped.restoreTrash(body.id, paths));
  });

  // 안 쓰는 첨부(소유자만): 찾기와, 화면이 본 것(경로·크기·시각)을 다시 판정해 지우기
  routes.add("get", "/unused-attachments", "attachments/unused", async (c) => c.json(await c.var.scoped.unusedAttachments({ folder: c.req.query("folder") })));
  routes.add("post", "/unused-attachments/delete", "attachments/unused/delete", async (c) => {
    const body = await c.req.json();
    if (!Array.isArray(body.files)) throw new PathError("array_required", { field: "files" });
    const files = body.files.map((f: Record<string, unknown>) => {
      if (typeof f?.size !== "number" || typeof f.mtime !== "number") throw new PathError("field_required", { field: "size, mtime" });
      return { path: requirePath(f.path), size: f.size, mtime: f.mtime, restorable: f.restorable !== false };
    });
    return c.json(await c.var.scoped.deleteUnusedAttachments(files));
  });

  routes.add("get", "/history", "revisions", async (c) => list(c, "commits", await c.var.scoped.history(requirePath(c.req.query("path")))));

  routes.add("get", "/revision", "revisions/content", async (c) => {
    const rev = c.req.query("rev");
    if (!rev) throw new PathError("field_required", { field: "rev" });
    return c.json(await c.var.scoped.revision(requirePath(c.req.query("path")), rev));
  });

  routes.add("get", "/revision/previous", "revisions/previous", async (c) => {
    const rev = c.req.query("rev");
    if (!rev) throw new PathError("field_required", { field: "rev" });
    return c.json(await c.var.scoped.previousRevision(requirePath(c.req.query("path")), rev));
  });

  routes.add("post", "/rollback", "revisions/rollback", async (c) => {
    const body = await c.req.json();
    if (typeof body.rev !== "string") throw new PathError("field_required", { field: "rev" });
    return c.json(await c.var.scoped.rollback(requirePath(body.path), body.rev, optionalHash(body.baseHash)));
  });

  // ── 변경 검토 대기열(소유자만) ──
  const ownerOnly = (c: ApiContext) => {
    if (c.var.scoped.principal.kind !== "owner") throw new ForbiddenError("review_owner_only");
    if (!review) throw new PathError("review_off");
    return review;
  };
  routes.add("get", "/review/settings", "proposals/settings", (c) => {
    ownerOnly(c);
    return c.json({ reviewPaths: config.get().reviewPaths });
  });
  routes.add("put", "/review/settings", "proposals/settings", async (c) => {
    ownerOnly(c);
    const { reviewPaths } = await c.req.json();
    if (!Array.isArray(reviewPaths) || reviewPaths.some((p) => typeof p !== "string")) throw new PathError("review_paths_invalid");
    try {
      config.update((cfg) => {
        cfg.reviewPaths = reviewPaths;
      });
    } catch (e) {
      throw e instanceof KeyedError ? e : new PathError("invalid", { message: e instanceof Error ? e.message : String(e) });
    }
    return c.json({ reviewPaths: config.get().reviewPaths });
  });
  routes.add("get", "/review", "proposals", async (c) => {
    const q = ownerOnly(c);
    const status = c.req.query("status");
    return list(c, "proposals", await q.list(status === "pending" || status === "approved" || status === "rejected" ? { status } : {}));
  });
  routes.add("get", "/review/:id", "proposals/:id", async (c) => c.json(await ownerOnly(c).open(c.req.param("id")!, (rel) => c.var.scoped.canRead(rel))));
  routes.add("post", "/review/:id/approve", "proposals/:id/approve", async (c) => {
    const q = ownerOnly(c);
    // seen: 화면이 보인 변경. 보내지 않는 옛 앱은 연산의 baseHash 로만 견준다(ReviewQueue.approve)
    const body = await c.req.json().catch(() => ({}));
    return c.json(await q.summarize(await q.approve(c.req.param("id")!, c.var.scoped.principal.name, body?.seen)));
  });
  routes.add("post", "/review/:id/reject", "proposals/:id/reject", async (c) => {
    const q = ownerOnly(c);
    const body = await c.req.json().catch(() => ({}));
    return c.json(
      await q.summarize(await q.reject(c.req.param("id")!, c.var.scoped.principal.name, typeof body.reason === "string" ? body.reason : undefined)),
    );
  });

  // ── 앱이 사람의 허락을 받기(approvals.ts). 만들고 묻는 것은 기기, 정하는 것은 브라우저에 로그인한 사람만 한다 ──
  const approval = (method: "get" | "post", at: string, who: "device" | "person", run: (c: ApiContext, device: string) => Promise<Response> | Response) =>
    routes.add(
      method,
      null,
      {
        to: `device-approvals${at}`,
        guard: (p) => {
          if (p.kind !== "owner" || (p.device !== undefined) !== (who === "device")) throw new ForbiddenError(`approval_${who}_only`);
        },
      },
      (c) => run(c, (c.var.scoped.principal as { device?: string }).device ?? ""),
    );
  /** 다른 사이트가 대신 누르지 못하게 한다. 쿠키의 SameSite 와 JSON 만 받는 규칙에 더한 것이다 */
  const fromHere = (c: ApiContext) => void passkeys.origin(c.req.header("origin"), new URL(c.req.url).host, c.req.header("x-forwarded-host"));
  approval("post", "", "device", async (c, device) =>
    c.json(approvals.request(device, ((await c.req.json()) as { challenge?: unknown } | null)?.challenge), 201),
  );
  approval("get", "/:id", "device", (c, device) => c.json(approvals.state(device, c.req.param("id")!)));
  approval("post", "/:id/cancel", "device", async (c, device) => {
    approvals.cancel(device, c.req.param("id")!, ((await c.req.json()) as { secret?: unknown } | null)?.secret);
    return c.json({ ok: true });
  });
  approval("get", "", "person", (c) => list(c, "requests", approvals.waiting()));
  for (const [at, allow] of [
    ["approve", true],
    ["deny", false],
  ] as const)
    approval("post", `/:id/${at}`, "person", (c) => {
      fromHere(c);
      approvals.decide(c.req.param("id")!, allow);
      return c.json({ ok: true });
    });

  // ── 링크로 공유: 사람만 한다. 에이전트의 토큰으로는 볼 수도 바꿀 수도 없다 ──
  const person = (p: Principal) => {
    if (p.kind !== "owner") throw new ForbiddenError("share_person_only");
    if (!shares) throw new NotFoundError("share_off");
  };
  /**
   * opens: 바깥에 보이는 것을 만들거나 바꾸는 일. 앱(기기)은 토큰만으로 하지 못하고 사람의 허락이 있어야 한다.
   * 닫는 일은 토큰만으로 된다. 모두 중지도 그렇다 — 하나씩 중지할 수 있으므로 따로 막아도 막히는 것이 없고, 급히 닫을 때 걸림돌이 된다
   */
  const share = (method: "get" | "post" | "put", at: string, run: (s: ShareService, c: ApiContext) => Promise<Response>, opens = false) =>
    routes.add(method, null, { to: `shares${at}`, guard: person }, (c) => {
      const p = c.var.scoped.principal;
      if (opens && !(p.kind === "owner" && (p.device === undefined || approvals.allows(p.device, c.req.header(APPROVAL_HEADER)))))
        throw new ForbiddenError("approval_required");
      return run(shares!, c);
    });
  const shareInput = async (c: ApiContext): Promise<ShareInput> => {
    const b = (await c.req.json()) as Record<string, unknown> | null;
    if (!Array.isArray(b?.notes)) throw new PathError("array_required", { field: "notes" });
    if (typeof b.pinned !== "boolean") throw new PathError("field_required", { field: "pinned" });
    if (b.access !== "link" && b.access !== "password") throw new PathError("field_required", { field: "access" });
    if (b.password !== undefined && typeof b.password !== "string") throw new PathError("field_required", { field: "password" });
    if (b.days !== undefined && b.days !== null && b.days !== 1 && b.days !== 7 && b.days !== 30) throw new PathError("field_required", { field: "days" });
    return { path: requirePath(b.path), notes: b.notes.map(requirePath), pinned: b.pinned, access: b.access, password: b.password, days: b.days };
  };
  const idOf = (c: ApiContext): string => c.req.param("id")!;
  share("get", "", async (s, c) => list(c, "shares", await s.list()));
  share("get", "/preview", async (s, c) => c.json(await s.preview(requirePath(c.req.query("path")))));
  share("post", "", async (s, c) => c.json(await s.save(await shareInput(c)), 201), true);
  share("post", "/stop-all", async (s, c) => (await s.stopAll(), c.json({ ok: true })));
  share("put", "/:id", async (s, c) => c.json(await s.save(await shareInput(c), idOf(c))), true);
  share("post", "/:id/pin", async (s, c) => c.json(await s.save({ ...(await shareInput(c)), pinned: true }, idOf(c), true)), true);
  share("post", "/:id/stop", async (s, c) => (await s.stop(idOf(c)), c.json({ ok: true })));

  api.route("/admin", adminRoutes({ vault, index, wiki, config, ...admin, passkeys, limiter, approvals }, routes));

  routes.mount(app);
  app.route("/api", api);
  mountShare(app, shares, secureCookies);
  return app;
}
