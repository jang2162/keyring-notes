import { KeyedError, type ServerErrorBody } from "@keyring-notes/core";
import { apiErrorOf, ApiError, setShareBackend, type Send } from "../api";
import { APPROVAL_HEADER, ApprovalCancelled, BrowserApproval } from "../approval";
import { t } from "../i18n";
import { setShareOrigin } from "../shareList";
import { approveHref, openServerPage } from "../shareLink";
import { errorText } from "../toast";
import type { SyncController } from "./syncController";

const TIMEOUT_MS = 60_000;
const nameOf = (p: string) => p.split("/").pop()!.replace(/\.md$/i, "");

/**
 * 데스크톱 앱에서 하는 공유. 공유되는 것은 **서버의 글**이므로, 열기 전과 저장하기 전에 동기화를 끝내고 공유할 것이 서버와 같은지 본다.
 * 여는 일(시작, 바꾸기, 다시 고정)은 기기 토큰만으로 되지 않고 브라우저에서 사람이 허용해야 한다(approval.ts).
 */
export class AppShares {
  readonly approval: BrowserApproval;

  constructor(
    private sync: SyncController,
    /** 앱의 요청 함수(tauri-plugin-http). 웹뷰의 fetch 로는 CORS 때문에 허락의 머리를 보낼 수 없고, 서버도 열어 두지 않는다 */
    private fetchFn: typeof fetch,
  ) {
    this.approval = new BrowserApproval(this.send, async () => {
      const { settings } = this.sync.get();
      if (settings) await openServerPage(approveHref(settings.server));
    });
    setShareBackend(this.send);
    let linked: string | null = null;
    const follow = () => {
      const { settings } = sync.get();
      const now = settings && `${settings.server}\0${settings.token}`;
      if (now === linked) return;
      linked = now;
      this.approval.forget();
      setShareOrigin(settings ? new URL(settings.server).origin : null);
    };
    follow();
    sync.subscribe(follow);
  }

  private send: Send = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const { settings } = this.sync.get();
    if (!settings) throw new KeyedError("sync_not_connected");
    const { secret } = this.approval;
    const res = await this.fetchFn(settings.server + url, {
      method,
      headers: {
        authorization: `Bearer ${settings.token}`,
        ...(secret && method !== "GET" ? { [APPROVAL_HEADER]: secret } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = (await res.json().catch(() => ({}))) as ServerErrorBody;
    if (res.status === 401) throw new Error(t("sync.unauthorized"));
    if (!res.ok) throw apiErrorOf(res.status, data, res.statusText);
    return data as T;
  };

  /** 동기화한다. 하지 못했거나 root 와 그 아래에서 충돌이 났으면 던진다. 새 창(solo)은 돌리지 않고, 원래 창이 한 것을 ready 가 본다 */
  async upToDate(root: string): Promise<void> {
    const report = await this.sync.run();
    const { lastError } = this.sync.get();
    if (lastError) throw new Error(t("share.syncFailed", { message: lastError }));
    const under = `${root.replace(/\.md$/i, "")}/`;
    const hit = report?.conflicts.find((c) => c.path === root || c.path.startsWith(under));
    if (hit) throw new Error(t("share.syncConflict", { name: nameOf(hit.path) }));
  }

  /** 공유할 노트와 첨부가 이 기기에서 보는 것과 같은 것으로 서버에 있는가 */
  async matches(paths: readonly string[]): Promise<void> {
    const left = await this.sync.unsynced(paths);
    if (left.length > 0) throw new Error(t("share.notSynced", { names: left.slice(0, 3).map(nameOf).join(", ") }));
  }

  /**
   * 동기화를 확인하고(ready) 허락을 받아 work 를 한다. 허락이 없거나 끝났으면 브라우저에서 받는다. 기다리는 사이에 노트가 바뀌었을 수
   * 있어, 받은 뒤에 한 번 더 확인하고 바로 보낸다
   */
  async allowed<T>(ready: () => Promise<void>, work: () => Promise<T>): Promise<T> {
    const ask = async () => {
      await this.approval.ask();
      await ready();
    };
    await ready();
    const fresh = this.approval.secret === null;
    if (fresh) await ask();
    try {
      return await work();
    } catch (e) {
      if (fresh || !(e instanceof ApiError && e.key === "approval_required")) throw e;
      await ask();
      return work();
    }
  }
}

/** 화면에 보일 글. 사람이 취소한 것이면 null */
export const shareErrorText = (e: unknown): string | null => (e instanceof ApprovalCancelled ? null : errorText(e));
