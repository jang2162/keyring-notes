import { HttpRemote, pairDevice, SyncEngine, UnauthorizedError, type LocalVault, type SyncReport } from "@keyring-notes/core";
import { t } from "../i18n";
import { errorText } from "../toast";

/** 이 기기의 서버 연결 정보. 볼트 폴더가 아니라 앱 설정(localStorage)에 둔다. */
export interface SyncSettings {
  server: string;
  token: string;
  device: string;
  /** 자동 동기화(열 때·저장 뒤·5분마다) */
  auto: boolean;
}

export interface SyncStatus {
  settings: SyncSettings | null;
  running: boolean;
  lastReport: SyncReport | null;
  lastError: string | null;
  lastSync: string | null;
}

const KEY = "keyring:sync";
const AUTO_INTERVAL = 5 * 60_000;
const AFTER_SAVE_DELAY = 10_000;
/** 창에 돌아올 때(focus·다시 보임·online) 받기를 건너뛰는 간격 — 직전 동기화가 끝난 지 이만큼 안이면 돌지 않는다 */
const RETURN_SKIP_WINDOW = 15_000;

function load(): SyncSettings | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SyncSettings) : null;
  } catch {
    return null;
  }
}

function save(s: SyncSettings | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
}

export function defaultDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  if (/Linux/.test(ua)) return "Linux PC";
  return t("device.mine");
}

/**
 * 선택 동기화. 연결하지 않아도 앱은 그대로 쓸 수 있고, 연결을 끊어도 기기의 문서는 남는다.
 * 자동 동기화는 앱을 열 때, 저장하고 잠시 뒤, 창이 숨겨질 때(보낼 변경이 있으면), 창에 돌아올 때, 5분마다 돈다(모바일은 앱이 열려 있을 때만).
 * 실행은 한 번에 하나다. 도는 중에 또 부르면 끝난 뒤 한 번만 더 돈다 — 두 실행이 같은 동기화 상태 파일을 번갈아 덮지 않게.
 */
export class SyncController {
  private status: SyncStatus;
  private listeners = new Set<(s: SyncStatus) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private current: Promise<SyncReport | null> | null = null;
  private queued: Promise<SyncReport | null> | null = null;
  /** 직전 실행이 끝난 시각(성공·실패 모두). 0 이면 아직 돈 적이 없다 */
  private lastEnd = 0;

  /**
   * passive: 노트 하나만 띄운 새 창. 동기화를 돌리지 않는다(저장 뒤·자동·수동 모두) — 원래 창 하나가 맡는다.
   * 창마다 엔진이 돌면 같은 동기화 상태 파일을 번갈아 덮고, 한 창의 반영이 다른 창의 저장과 겹친다.
   * 새 창의 저장은 원래 창의 다음 동기화(창에 돌아올 때·5분마다)가 올린다
   */
  constructor(
    private vault: LocalVault,
    private fetchFn: typeof fetch,
    private opts: { passive?: boolean } = {},
  ) {
    this.status = { settings: load(), running: false, lastReport: null, lastError: null, lastSync: null };
    if (!opts.passive)
      vault.onChange((_paths, source) => {
        if (source !== "local" || !this.status.settings?.auto) return;
        if (this.saveTimer) clearTimeout(this.saveTimer);
        this.saveTimer = null;
        // 숨겨진 창은 바로 보낸다 — 웹뷰가 백그라운드에서 타이머를 멈추면 10초 뒤가 다시 열 때까지 미뤄진다.
        // 숨김 때 Workspace 가 비우는 저장도 숨김 이벤트 뒤에 비동기로 끝나므로 여기로 와서 바로 나간다
        if (isHidden()) return void this.run();
        this.saveTimer = setTimeout(() => {
          this.saveTimer = null;
          void this.run();
        }, AFTER_SAVE_DELAY);
      });
    void this.engine()
      ?.state()
      .then((s) => this.set({ lastSync: s.lastSync }));
  }

  get(): SyncStatus {
    return this.status;
  }

  subscribe(fn: (s: SyncStatus) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l(this.status);
  }

  private engine(): SyncEngine | null {
    const s = this.status.settings;
    return s ? new SyncEngine(this.vault, new HttpRemote(s.server, s.token, this.fetchFn)) : null;
  }

  async connect(server: string, password: string, device: string): Promise<SyncReport | null> {
    const paired = await pairDevice(server, password, device, this.fetchFn);
    const settings: SyncSettings = { server: paired.server, token: paired.token, device: paired.device, auto: true };
    save(settings);
    this.set({ settings, lastError: null, lastReport: null });
    this.startAuto();
    return this.run();
  }

  /** 서버 연결만 잊는다. 기기의 문서·이력은 그대로. */
  disconnect() {
    save(null);
    this.stopAuto();
    this.set({ settings: null, lastReport: null, lastError: null });
  }

  setAuto(auto: boolean) {
    if (!this.status.settings) return;
    const settings = { ...this.status.settings, auto };
    save(settings);
    this.set({ settings });
    if (auto) this.startAuto();
    else this.stopAuto();
  }

  /** 도는 중이면 끝난 뒤 한 번 더 돌고(여러 번 불러도 한 번으로 합친다), 그 결과를 돌려준다. */
  run(): Promise<SyncReport | null> {
    if (this.opts.passive) return Promise.resolve(null);
    if (this.current) {
      // 앞 실행이 실패로 끝나도(reject) 줄을 비우고 돈다 — 낡은 queued 가 남으면 그 뒤 부른 것이 모두 그 실패만 받는다
      const next = () => {
        this.queued = null;
        return this.run();
      };
      return (this.queued ??= this.current.then(next, next));
    }
    this.current = this.runOnce().finally(() => {
      this.current = null;
      this.lastEnd = Date.now();
    });
    return this.current;
  }

  private async runOnce(): Promise<SyncReport | null> {
    const engine = this.engine();
    if (!engine) return null;
    this.set({ running: true });
    try {
      const report = await engine.run();
      this.set({ running: false, lastReport: report, lastError: null, lastSync: report.finishedAt });
      return report;
    } catch (e) {
      const offline = e instanceof TypeError;
      const message = e instanceof UnauthorizedError ? t("sync.unauthorized") : offline ? t("sync.offline") : e instanceof Error ? errorText(e) : String(e);
      this.set({ running: false, lastError: message });
      return null;
    }
  }

  /**
   * 이 기기와 서버가 마지막으로 같았던 때의 것이 아닌 경로. 동기화한 뒤에 부르면 보내지 못한 것과 그 사이 고친 것이 남는다.
   * 새 창(passive)도 볼 수 있다 — 기준점은 원래 창이 디스크에 적는다
   */
  async unsynced(paths: readonly string[]): Promise<string[]> {
    const base = (await this.engine()?.state())?.base ?? {};
    const local = await this.vault.snapshot();
    return paths.filter((p) => base[p] === undefined || local.get(p)?.hash !== base[p]);
  }

  startAuto() {
    this.stopAuto();
    if (this.opts.passive || !this.status.settings?.auto) return;
    this.timer = setInterval(() => void this.run(), AUTO_INTERVAL);
    window.addEventListener("focus", this.onReturn);
    window.addEventListener("online", this.onReturn);
    window.addEventListener("pagehide", this.onHide);
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  private stopAuto() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    // 자동을 끄면 저장 뒤 기다리던 동기화도 돌지 않는다
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    window.removeEventListener("focus", this.onReturn);
    window.removeEventListener("online", this.onReturn);
    window.removeEventListener("pagehide", this.onHide);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  private onVisibility = () => (isHidden() ? this.onHide() : this.onReturn());

  /** 숨겨질 때: 저장 뒤 기다리던 동기화가 있으면 기다리지 않고 바로 보낸다 */
  private onHide = () => {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    void this.run();
  };

  /** 창에 돌아올 때 받는다. 도는 중이거나 직전 실행이 끝난 지 얼마 안 됐으면 건너뛴다(창 전환마다 돌지 않게) */
  private onReturn = () => {
    if (this.current || Date.now() - this.lastEnd < RETURN_SKIP_WINDOW) return;
    void this.run();
  };
}

function isHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}
