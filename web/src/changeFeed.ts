/**
 * 서버의 볼트 변경 알림(GET /api/events)을 듣는다. 보이는 동안에만 잇는다 — HTTP/1.1 은 한 호스트에 여섯 연결뿐이라
 * 숨은 탭이 쥐고 있으면 다른 요청이 멈춘다. 보이는 창이 많으면 서버가 오래된 것을 끊고(full), 끊긴 창은 사람이 돌아올 때까지 쉰다. 이을 수 없는 환경에서는 간격을 늘려 다시 해 볼 뿐 아무것도 알리지 않는다.
 */
export interface FeedChange {
  /** 바뀐 경로. 모르거나 너무 많으면 null */
  paths: string[] | null;
  /** 열린 노트의 해시만 견주면 된다(트리·목록은 그대로다) */
  notesOnly: boolean;
}

export interface FeedSource {
  addEventListener(type: string, fn: (e: { data?: string }) => void): void;
  close(): void;
}

export interface FeedEnv {
  connect(): FeedSource;
  visible(): boolean;
  random(): number;
  /** 이 창이 만든 커밋인가 */
  own(rev: string): boolean;
}

const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;
/** 서버는 25초마다 신호를 보낸다. 두 번 넘게 안 오면 죽은 연결이다(잠자기·네트워크 바뀜) */
const SILENT_MS = 60_000;

export class ChangeFeed {
  private source: FeedSource | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private fails = 0;
  /** 마지막으로 안 커밋. undefined 면 아직 한 번도 잇지 못했다 */
  private rev: string | null | undefined = undefined;
  /** 자리가 차서 끊겼다. 스스로 다시 이으면 창들이 서로를 끝없이 밀어낸다 */
  private resting = false;
  /** 이 창이 열린 뒤 듣지 못한 때가 있었다 */
  private gap = false;

  constructor(
    private onChange: (c: FeedChange) => void,
    private env: FeedEnv,
  ) {}

  /** 보이면 잇고 숨으면 끊는다. 보이기·숨기기·온라인이 바뀔 때 부른다 */
  sync(): void {
    if (!this.env.visible()) {
      this.gap = true;
      return this.stop();
    }
    if (this.source) return;
    this.fails = 0;
    this.open();
  }

  /** 사람이 이 창으로 돌아왔다 */
  focus(): void {
    if (this.resting) this.sync();
  }

  stop(): void {
    this.source?.close();
    this.source = null;
    for (const t of [this.retry, this.watchdog]) if (t) clearTimeout(t);
    this.retry = this.watchdog = null;
  }

  private open(): void {
    this.stop();
    this.resting = false;
    const source = this.env.connect();
    this.source = source;
    const on = (type: string, fn: (data: Record<string, unknown>) => void) =>
      source.addEventListener(type, (e) => {
        if (this.source !== source) return;
        this.listen();
        let data: unknown;
        try {
          data = JSON.parse(e.data ?? "{}");
        } catch {
          return;
        }
        if (data && typeof data === "object") fn(data as Record<string, unknown>);
      });
    on("hello", (d) => {
      this.fails = 0;
      const rev = typeof d.rev === "string" ? d.rev : null;
      // 듣지 못한 때가 있었으면 마지막 커밋이 내 것이어도 그 앞에 남의 커밋이 있을 수 있다
      const same = this.rev === undefined ? !this.gap : this.rev === rev || (!this.gap && rev !== null && this.env.own(rev));
      this.rev = rev;
      this.gap = false;
      // 서버 밖에서 고친 파일은 커밋이 그대로여도 다르다. 이을 때마다 열린 노트는 견준다
      this.onChange({ paths: null, notesOnly: same });
    });
    on("change", (d) => {
      const revs = Array.isArray(d.revs) ? d.revs.filter((r): r is string => typeof r === "string") : [];
      if (revs.length) this.rev = revs[revs.length - 1];
      if (revs.length && d.all !== true && revs.every((r) => this.env.own(r))) return;
      this.onChange({ paths: d.all === true || !Array.isArray(d.paths) ? null : d.paths.filter((p): p is string => typeof p === "string"), notesOnly: false });
    });
    on("ping", () => undefined);
    on("full", () => {
      this.stop();
      this.gap = this.resting = true;
    });
    source.addEventListener("error", () => this.source === source && this.failed());
    this.listen();
  }

  private listen(): void {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.failed(), SILENT_MS);
  }

  private failed(): void {
    this.stop();
    this.gap = true;
    const wait = Math.min(RETRY_MIN_MS * 2 ** this.fails++, RETRY_MAX_MS);
    // 서버를 다시 켰을 때 모든 창이 한꺼번에 붙지 않게
    this.retry = setTimeout(() => this.open(), wait * (0.75 + this.env.random() * 0.5));
  }
}

/** 이 창에서 변경 알림을 듣는다. 돌려준 함수로 그만 듣는다 */
export function followVault(onChange: (c: FeedChange) => void, own: (rev: string) => boolean): () => void {
  if (typeof EventSource === "undefined") return () => undefined;
  const feed = new ChangeFeed(onChange, {
    // 옛 주소를 쓴다. 운영자가 프록시에 이 주소로 버퍼링과 시간 제한을 풀어 뒀을 수 있어, 1.0.0 에서 옛 주소를 지울 때 함께 옮긴다
    connect: () => new EventSource("/api/events") as unknown as FeedSource,
    visible: () => document.visibilityState === "visible",
    random: Math.random,
    own,
  });
  const sync = () => feed.sync();
  const focus = () => feed.focus();
  // 열린 연결은 뒤로 가기 캐시를 막는다
  const leave = () => feed.stop();
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("focus", focus);
  window.addEventListener("online", sync);
  window.addEventListener("pageshow", sync);
  window.addEventListener("pagehide", leave);
  sync();
  return () => {
    document.removeEventListener("visibilitychange", sync);
    window.removeEventListener("focus", focus);
    window.removeEventListener("online", sync);
    window.removeEventListener("pageshow", sync);
    window.removeEventListener("pagehide", leave);
    feed.stop();
  };
}
