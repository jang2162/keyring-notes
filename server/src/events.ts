/**
 * 볼트가 바뀐 것을 열린 화면에 알리는 SSE(GET /api/events). 소유자만 받는다(app.ts).
 * 내용은 커밋과 경로뿐이다 — 받은 화면이 열어 둔 노트만 다시 읽는다.
 *
 *   hello   {rev}                이어졌다. rev 는 지금 커밋 — 끊긴 동안 바뀐 것이 있는지 화면이 견준다
 *   change  {revs, paths, all?}  바뀌었다. all 이면 경로를 다 싣지 않았다(너무 많거나 모른다): 연 노트를 모두 견준다
 *   full                         자리가 차서 이 연결을 끊는다. 화면은 스스로 다시 잇지 않는다(서로 밀어내지 않게)
 *   ping                         조용할 때. 프록시가 끊지 않게 하고, 화면이 죽은 연결을 알아챈다
 */
export interface VaultChange {
  /** 방금 커밋(커밋이 남지 않은 변경이면 null) */
  rev: string | null;
  /** 바뀐 경로. 어디가 바뀌었는지 모르면(백업 복원) null */
  paths: string[] | null;
  /** 서버 밖에서 바뀐 것을 커밋했다. Vault.onChange 는 이것을 듣지 않는다 */
  outside?: true;
}

interface Client {
  /** 세션 쿠키 값(한 브라우저의 창들이 함께 쓴다). 기기 토큰이면 없다. 로그아웃하면 같은 세션의 연결을 끊는다 */
  session: string | undefined;
  /** 아직 받아도 되는가. 세션이 끝나거나 비밀번호·기기 토큰이 바뀌면 false */
  allowed: () => boolean;
  stream: ReadableStreamDefaultController<Uint8Array>;
}

export interface ChangeFeedOptions {
  /** 이만큼 조용하면 모은 것을 보낸다 */
  quietMs?: number;
  /** 쓰기가 이어져도 이보다 오래 모으지 않는다 */
  maxWaitMs?: number;
  maxPaths?: number;
  pingMs?: number;
  maxClients?: number;
  /** 한 세션이 함께 쥐는 연결. HTTP/1.1 브라우저는 한 호스트에 여섯만 이으므로 저장 같은 다른 요청의 몫을 남긴다 */
  maxPerSession?: number;
}

/** 받는 쪽이 읽지 않아 이만큼 밀리면 끊는다. 다시 이으면 hello 의 rev 로 따라잡는다 */
const MAX_QUEUED = 64;

const encoder = new TextEncoder();
const message = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

export class ChangeFeed {
  private clients = new Set<Client>();
  private revs = new Set<string>();
  private paths = new Set<string>();
  private all = false;
  private since: number | null = null;
  private flushTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private closed = false;
  private readonly o: Required<ChangeFeedOptions>;

  constructor(opts: ChangeFeedOptions = {}) {
    this.o = { quietMs: 150, maxWaitMs: 1000, maxPaths: 200, pingMs: 25_000, maxClients: 50, maxPerSession: 4, ...opts };
  }

  get size(): number {
    return this.clients.size;
  }

  publish(change: VaultChange): void {
    if (this.clients.size === 0) return;
    if (change.rev) this.revs.add(change.rev);
    if (change.paths === null) this.all = true;
    else for (const p of change.paths) this.paths.add(p);
    const now = Date.now();
    this.since ??= now;
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => this.flush(), Math.max(0, Math.min(this.o.quietMs, this.since + this.o.maxWaitMs - now)));
    this.flushTimer.unref();
  }

  private flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    const all = this.all || this.paths.size > this.o.maxPaths || this.revs.size > this.o.maxPaths;
    const data = { revs: all ? [...this.revs].slice(-1) : [...this.revs], paths: all ? [] : [...this.paths], ...(all ? { all: true } : {}) };
    this.revs.clear();
    this.paths.clear();
    this.all = false;
    this.since = null;
    this.recheck();
    for (const c of this.clients) this.send(c, message("change", data));
  }

  /**
   * 연결 하나. 한도(같은 세션, 전체)를 넘으면 가장 오래된 것에 알리고 끊는다 — 새 연결을 거절하면 죽은 연결이 자리를 쥔 동안 지금 보는 화면이 막힌다.
   * head: 지금 커밋
   */
  open(c: { session?: string; allowed: () => boolean; head: () => Promise<string | null> }): Response {
    let client: Client | null = null;
    const body = new ReadableStream<Uint8Array>({
      start: (stream) => {
        if (this.closed) return stream.close();
        client = { session: c.session, allowed: c.allowed, stream };
        this.clients.add(client);
        if (c.session !== undefined)
          this.trim(
            [...this.clients].filter((x) => x.session === c.session),
            this.o.maxPerSession,
          );
        this.trim([...this.clients], this.o.maxClients);
        this.pingTimer ??= setInterval(() => this.ping(), this.o.pingMs).unref();
        // 받는 쪽에 든 뒤에 읽는다. 먼저 읽으면 그 사이의 커밋을 hello 도 change 도 알리지 않는다
        const added = client;
        void c.head().then(
          (rev) => this.send(added, message("hello", { rev })),
          () => this.drop(added),
        );
      },
      cancel: () => {
        if (client) this.forget(client);
      },
    });
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        // nginx 는 이 헤더가 있으면 응답을 모으지 않는다
        "x-accel-buffering": "no",
      },
    });
  }

  /** 오래된 것부터 max 개만 남긴다 */
  private trim(clients: Client[], max: number): void {
    for (const c of clients.slice(0, Math.max(0, clients.length - max))) {
      this.send(c, message("full", {}));
      this.drop(c);
    }
  }

  /** 더는 받으면 안 되는 연결을 끊는다. 보내기 전, 신호마다, 설정(비밀번호·기기)이 바뀔 때 본다 */
  recheck(): void {
    for (const c of this.clients) if (!c.allowed()) this.drop(c);
  }

  /** 로그아웃한 세션의 연결을 끊는다 */
  endSession(session: string): void {
    for (const c of this.clients) if (c.session === session) this.drop(c);
  }

  /** 서버를 끌 때. 열린 응답이 남으면 서버가 닫히지 않는다 */
  close(): void {
    this.closed = true;
    for (const c of this.clients) this.drop(c);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
  }

  private ping(): void {
    this.recheck();
    for (const c of this.clients) this.send(c, message("ping", {}));
  }

  private send(c: Client, data: Uint8Array): void {
    if (!this.clients.has(c)) return;
    if ((c.stream.desiredSize ?? 0) < -MAX_QUEUED) return this.drop(c);
    c.stream.enqueue(data);
  }

  private drop(c: Client): void {
    if (!this.clients.has(c)) return;
    this.forget(c);
    c.stream.close();
  }

  private forget(c: Client): void {
    this.clients.delete(c);
    if (this.clients.size > 0 || !this.pingTimer) return;
    clearInterval(this.pingTimer);
    this.pingTimer = null;
  }
}
