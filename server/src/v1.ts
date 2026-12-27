import { DEFAULT_ORG_SLUG } from "@sillplate/config";
import { HttpProblem, problems, resolveRequestId, toProblemBody } from "@sillplate/http";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { Principal } from "./access.js";
import { serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { RateLimitedError } from "./loginLimit.js";
import type { ScopedVault } from "./scoped.js";
import { ConflictError, ForbiddenError, KeyedError, NotFoundError } from "./vault.js";

/**
 * API 의 주소. 처리 함수 하나를 두 주소에 건다: 0.15.1 까지의 `/api/…` 와 `/api/v1/orgs/{orgSlug}/…`.
 *
 * 옛 주소는 1.0.0 에서 지운다. 그때까지 응답의 모양까지 그대로다. 새 주소는 오류가 RFC 9457 이고 목록이 `{ data, nextCursor }` 다.
 * 새 API 는 `ApiRoutes.add` 로만 더한다 — 로그인과 조직 확인이 여기서 걸린다.
 */

// 파라미터의 이름은 주소마다 달라 형으로 적지 않는다
// eslint-disable-next-line typescript/no-explicit-any
export type ApiContext = Context<ApiEnv, any>;
export type ApiEnv = { Variables: { scoped: ScopedVault; v1?: true } };
type Handler = (c: ApiContext) => Response | Promise<Response>;
type Method = "get" | "post" | "put" | "delete";

export interface RouteTarget {
  /** 새 주소: `<리소스>/<나머지>`. 리소스는 복수형이고 @sillplate/http 의 RESERVED_ORG_RESOURCES 와 겹치지 않는다 */
  to: string;
  /** JSON 대신 파일의 바이트를 받는다(헤더 x-keyring-upload: 1) */
  upload?: boolean;
  /** 본문의 상한. 기본 10MB. null 이면 처리 함수가 흘려 쓰며 센다 */
  maxMb?: number | null;
  /** 처리 함수 앞에서 확인할 것 */
  guard?: (principal: Principal) => void;
}

const PREFIX = `/api/v1/orgs/:orgSlug`;
/** RFC 9745. 새 주소를 함께 내기 시작한 날 */
const DEPRECATED_AT = "@1798156800";

/** 목록 응답. 옛 주소에서는 `{ [이름]: [...] }` 다 */
export function list(c: ApiContext, name: string, items: readonly unknown[], next: { name: string; cursor: string | null } | null = null): Response {
  if (c.var.v1) return c.json({ data: items, nextCursor: next?.cursor ?? null });
  return c.json({ [name]: items, ...(next ? { [next.name]: next.cursor } : {}) });
}

/** 우리 오류를 ADR-0006 의 모양으로. 화면은 `reason`·`params` 로 번역하고(메시지 키 error.<reason>), `userMessage` 는 서버 언어의 글이다 */
export function toProblem(err: unknown): unknown {
  if (err instanceof HTTPException) return new HttpProblem({ status: err.status, code: "bad_request", title: "Bad request", detail: err.message || undefined });
  const keyed = err instanceof KeyedError ? { reason: err.code, params: err.params } : err instanceof SyntaxError ? { reason: "bad_json" } : null;
  if (!keyed) return err;
  const extra = { ...keyed, userMessage: serverText(`error.${keyed.reason}`, "params" in keyed ? keyed.params : undefined) };
  if (err instanceof ConflictError) return problems.conflict({ ...extra, extensions: { currentHash: err.currentHash } });
  if (err instanceof NotFoundError) return problems.notFound(extra);
  if (err instanceof ForbiddenError) return problems.permissionDenied(extra);
  if (err instanceof RateLimitedError) return new HttpProblem({ status: 429, code: "rate_limited", title: "Too many requests", ...extra });
  return new HttpProblem({ status: 400, code: "bad_request", title: "Bad request", ...extra });
}

function problem(c: Context, err: unknown): Response {
  // 바깥 앱(serve.ts)이 정한 값과 같게 한다. 응답 헤더에도 그 값이 나간다
  const requestId = (c.env as { requestId?: string } | undefined)?.requestId ?? resolveRequestId(c.req.header("x-request-id"));
  const { status, body } = toProblemBody(toProblem(err), { requestId });
  if (status >= 500) console.error(requestId, errorText(err));
  if (err instanceof RateLimitedError) c.header("retry-after", String(err.retryAfter));
  return c.body(JSON.stringify(body), status as 400, { "content-type": "application/problem+json" });
}

export class ApiRoutes {
  private resources = new Map<string, Hono<ApiEnv>>();
  /** 옛 주소마다의 본문 규칙. 옛 주소는 로그인보다 먼저 본문을 보므로 경로로 찾는다 */
  readonly bodies = new Map<string, Pick<RouteTarget, "upload" | "maxMb">>();

  constructor(
    private legacy: Hono<ApiEnv>,
    /** 로그인한 쪽의 볼트. 없으면 null */
    private open: (c: Context) => ScopedVault | null,
  ) {}

  /** path 가 null 이면 옛 주소를 만들지 않는다. 새로 만드는 API 는 그렇게 한다 */
  add(method: Method, path: string | null, target: string | RouteTarget, handler: Handler): void {
    const { to, upload = false, maxMb = 10, guard } = typeof target === "string" ? { to: target } : target;
    const guarded: Handler = (c) => {
      guard?.(c.var.scoped.principal);
      return handler(c);
    };
    const [resource, ...rest] = to.split("/");
    this.resource(resource).on(method.toUpperCase(), `/${rest.join("/")}`, bodyRule(upload, maxMb), guarded);
    if (path === null) return;
    if (upload || maxMb !== 10) this.bodies.set(`/api${path}`, { upload, maxMb });
    this.legacy.on(method.toUpperCase(), path, async (c) => {
      const successor = to.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(c.req.param(name) ?? ""));
      const headers = { deprecation: DEPRECATED_AT, link: `</api/v1/orgs/${DEFAULT_ORG_SLUG}/${successor}>; rel="successor-version"` };
      // 먼저 적어 두면 처리 함수가 던진 오류의 응답에도 남는다. 직접 만든 Response 에는 남지 않아 뒤에서 한 번 더 적는다
      for (const [k, v] of Object.entries(headers)) c.header(k, v);
      const res = await guarded(c);
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      return res;
    });
  }

  private resource(name: string): Hono<ApiEnv> {
    const known = this.resources.get(name);
    if (known) return known;
    const app = new Hono<ApiEnv>();
    app.onError((err, c) => problem(c, err));
    // 로그인을 먼저 본다. 로그인하지 않은 쪽에는 어떤 조직이 있는지 드러내지 않는다
    app.use("*", async (c, next) => {
      const scoped = this.open(c);
      if (!scoped) throw problems.unauthenticated({ reason: "login_required", userMessage: serverText("error.login_required") });
      if (c.req.param("orgSlug") !== DEFAULT_ORG_SLUG) throw problems.notFound({ reason: "org_missing", userMessage: serverText("error.org_missing") });
      c.set("scoped", scoped);
      c.set("v1", true);
      await next();
    });
    this.resources.set(name, app);
    return app;
  }

  /** 새 주소를 붙인다. 라우트를 다 더한 뒤, 옛 주소보다 먼저 부른다 */
  mount(app: Hono<ApiEnv>): void {
    for (const [name, resource] of this.resources) {
      resource.all("*", () => {
        throw problems.notFound({ reason: "route_missing", userMessage: serverText("error.route_missing") });
      });
      app.route(`${PREFIX}/${name}`, resource);
    }
  }
}

/** 다른 사이트의 단순 폼 전송(CSRF)이 preflight 없이 닿지 않게 JSON 이나 사용자 정의 헤더를 요구하고, 크기를 제한한다 */
function bodyRule(upload: boolean, maxMb: number | null): MiddlewareHandler<ApiEnv> {
  const limit = maxMb === null ? null : bodyLimit({ maxSize: maxMb * 1024 * 1024, onError: () => tooLarge(maxMb) });
  return async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    const json = (c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json");
    if (!json && !(upload && c.req.header("x-keyring-upload") === "1")) {
      throw new HttpProblem({
        status: 415,
        code: "bad_request",
        title: "Unsupported media type",
        reason: "json_required",
        userMessage: serverText("error.json_required"),
      });
    }
    return limit ? limit(c, next) : next();
  };
}

function tooLarge(max: number): never {
  throw new HttpProblem({
    status: 413,
    code: "bad_request",
    title: "Payload too large",
    reason: "body_too_large",
    params: { max },
    userMessage: serverText("error.body_too_large", { max }),
  });
}
