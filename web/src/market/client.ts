import { KeyedError, noSuchRoute, ORG_API, serverErrorOf, type LockEntry, type RepoIndexResult, type ServerErrorBody } from "@keyring-notes/core";

/**
 * 서버 마켓 API(packages) 클라이언트. 서버 모드는 같은 출처 쿠키(base ""), 기기 볼트 + 동기화는 동기화와 같은 기기 토큰.
 * 실패는 서버 응답의 code·params 그대로의 KeyedError(HTTP 상태를 status 로 붙인다 — 401 이면 대신 받기를 고른다).
 */
export class MarketHttpError extends KeyedError {
  constructor(
    code: string,
    params: Record<string, string | number>,
    readonly status: number,
  ) {
    super(code, params);
  }
}

export interface MarketStatus {
  state: "ready" | "fetching" | "error";
  version: string;
  error?: { code: string; params: Record<string, string | number> };
}

export function marketClient(base: string, fetchFn: typeof fetch, token?: string) {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => (token ? { ...extra, authorization: `Bearer ${token}` } : extra);
  /** 새 주소가 없는 서버(0.15.1 까지)면 옛 주소로 다시 부른다. 기기 앱은 서버보다 새 버전일 수 있다 */
  let prefix = `${ORG_API}/packages`;
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const res = await fetchFn(`${base}${prefix}/${path}`, { ...init, headers: headers(init.headers as Record<string, string>) });
    if (res.ok) return res;
    // 본문이 JSON 이 아니면 상태만
    const body = ((await res.json().catch(() => null)) ?? {}) as ServerErrorBody;
    if (prefix.startsWith(ORG_API) && noSuchRoute(res.status, body)) {
      prefix = "/api/market";
      return call(path, init);
    }
    const { code, params } = serverErrorOf(body);
    throw new MarketHttpError(
      code ?? (res.status === 401 ? "device_unauthorized" : "market_fetch_failed"),
      params ?? { reason: `http_${res.status}` },
      res.status,
    );
  };
  return {
    /** fresh: 서버의 5분 캐시를 건너뛴다(저장소마다 10초에 한 번까지 — 서버가 지킨다) */
    async index(repo: string, opts: { fresh?: boolean } = {}): Promise<RepoIndexResult> {
      return (await (await call(`index?repo=${encodeURIComponent(repo)}${opts.fresh ? "&fresh=1" : ""}`)).json()) as RepoIndexResult;
    },
    async ensure(id: string, entry: LockEntry, sizes?: Record<string, number>): Promise<void> {
      await call("ensure", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, entry, sizes }) });
    },
    async file(id: string, version: string, path: string, sha256: string): Promise<Uint8Array> {
      const q = new URLSearchParams({ id, version, path, sha256 });
      return new Uint8Array(await (await call(`file?${q}`)).arrayBuffer());
    },
    async status(): Promise<Record<string, MarketStatus>> {
      return (await (await call("status")).json()) as Record<string, MarketStatus>;
    },
  };
}
