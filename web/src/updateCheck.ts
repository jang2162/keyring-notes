import type { Update } from "@tauri-apps/plugin-updater";
import { quitAfterClosing, restartAfterClosing } from "./closeWindow";

/**
 * 실행 때 확인. 「업데이트 자동 확인」 이 꺼졌거나 데스크톱 앱이 아니면 check 를 부르지 않는다 — 밖으로 나가는 요청이 없어야 한다.
 * 찾으면 onFound 로 넘길 뿐 받거나 설치하지 않는다. 실패(오프라인 등)는 화면에 띄우지 않고 콘솔에만 남긴다(설정의 「지금 확인」 이 오류를 보인다).
 */
export async function startupCheck<U>(opts: {
  enabled: boolean;
  supported: boolean;
  check: () => Promise<U | null>;
  onFound: (u: U) => void;
}): Promise<"off" | "none" | "found" | "failed"> {
  if (!opts.supported || !opts.enabled) return "off";
  try {
    const u = await opts.check();
    if (!u) return "none";
    opts.onFound(u);
    return "found";
  } catch (e) {
    console.warn("startup update check failed", e);
    return "failed";
  }
}

/** 찾은 업데이트가 지금 채널의 것인가. checkOnChannel 이 찾은 채널을 붙여 둔다 */
const onItsChannel = new WeakMap<object, () => boolean>();

/**
 * 지금 채널에서 확인한다. 채널은 묻기 직전에 읽고, 기다리는 사이 바뀌었으면 그 답(실패도)을 버리고 다시 묻는다 —
 * 먼저 시작한 확인이 늦게 끝나 앞 채널의 버전을 남기지 않게
 */
export async function checkOnChannel<C, U extends { close: () => Promise<void> }>(channel: () => C, ask: (c: C) => Promise<U | null>): Promise<U | null> {
  for (;;) {
    const c = channel();
    try {
      const u = await ask(c);
      if (channel() === c) {
        if (u) onItsChannel.set(u, () => channel() === c);
        return u;
      }
      void u?.close().catch(() => undefined);
    } catch (e) {
      if (channel() === c) throw e;
    }
  }
}

/**
 * 채널을 바꿨다: 앞 채널에서 찾아 둔 것을 버리고 바로 다시 확인한다. 받거나 설치하는 중이면 그대로 둔다 — 받는 중이던 것은
 * 설치하기 직전에 ChannelChangedError 가 되고, 그때 화면이 이것을 다시 부른다
 */
export async function onChannelChange<U>(o: {
  busy: () => boolean;
  drop: () => void;
  check: () => Promise<U | null>;
  onFound: (u: U) => void;
  onFailed: (e: unknown) => void;
}): Promise<void> {
  if (o.busy()) return;
  o.drop();
  try {
    const u = await o.check();
    if (u) o.onFound(u);
  } catch (e) {
    o.onFailed(e);
  }
}

/**
 * 업데이터 오류의 까닭 → 보일 글의 키. 플러그인은 오류를 종류 없이 영어 글로만 넘기므로(tauri-plugin-updater 2.14 의 error.rs 와
 * 그것이 감싼 minisign-verify·reqwest·std::io) 글로 가른다. 모르는 글이면 null — 판이 올라 글이 바뀌어도 원문이 보일 뿐이다
 */
export function updateErrorKey(raw: string) {
  // 서명을 먼저 본다: 가장 무거운 까닭이고, 글 안에 다른 낱말이 섞여 있어도 가려지지 않아야 한다
  if (/signature|signed for version|minisign/i.test(raw)) return "update.errorSignature";
  // DMG 안이나 「다운로드」 에서 격리된 채 연 앱은 읽기 전용 자리에서 돈다
  if (/read-only file system/i.test(raw)) return "update.errorReadOnly";
  if (/release list answered (403|429)/i.test(raw)) return "update.errorLimit";
  if (/release list/i.test(raw)) return "update.errorNetwork";
  if (/valid release JSON/i.test(raw)) return "update.errorMissing";
  if (/found in the response `platforms`/i.test(raw)) return "update.errorTarget";
  if (/error sending request|response body|operation timed out|download request failed/i.test(raw)) return "update.errorNetwork";
  return null;
}

/**
 * 받기 시간 제한. 확인 때 준 시간 제한(app_update.rs 의 CHECK_TIMEOUT)은 받기에 이어지지 않아(tauri-plugin-updater 는 2.7 부터 찾은
 * 업데이트의 timeout 을 비워 돌려준다) 따로 주지 않으면 제한이 없다. 이 값은 본문을 다 받을 때까지의 전체 시간이다. 30분: 앱 번들(수십 MB)을 256 kbps 에서도 받는 시간(50 MB ≈ 26분)이고,
 * 응답이 아예 없는 망에서도 언젠가는 끝나 「그냥 종료」·「취소」를 다시 고르게 한다
 */
export const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;

/** 이미 받거나 설치하는 중이다(같은 업데이트를 대화상자와 Quit 물음이 겹쳐 설치하지 않는다) */
export class InstallBusyError extends Error {
  constructor() {
    super("An update is already being installed");
  }
}

/** 찾은 뒤에 채널이 바뀌어 설치하지 않았다. 실패가 아니다 */
export class ChannelChangedError extends Error {
  constructor() {
    super("The update channel changed before the update was installed");
  }
}

let installing: Promise<void> | null = null;

/** 받기·설치가 진행 중인가 */
export const installBusy = (): boolean => installing !== null;

type Installable = Pick<Update, "download" | "install">;
type OnProgress = Parameters<Update["download"]>[0];

/**
 * 받기·설치는 한 번에 하나만. 진행 중이면 InstallBusyError(받지 않는다). 설치 직전에 채널을 견줘, 찾은 때와 다르면 설치하지 않는다.
 * 설치가 시작된 뒤에 바뀐 것은 끝까지 한다
 */
async function downloadAndInstallOnce(update: Installable, onProgress: OnProgress) {
  if (installing) throw new InstallBusyError();
  const sameChannel = () => {
    if (onItsChannel.get(update)?.() === false) throw new ChannelChangedError();
  };
  const run = (async () => {
    sameChannel();
    try {
      // 서명 검증은 플러그인이 받은 뒤와 설치 전에 한다(tauri.conf.json 의 pubkey)
      await update.download(onProgress, { timeout: DOWNLOAD_TIMEOUT_MS });
    } finally {
      // 받기가 실패했어도 앞 채널의 실패는 알리지 않는다
      sameChannel();
    }
    await update.install();
  })();
  installing = run;
  try {
    await run;
  } finally {
    installing = null;
  }
}

/**
 * 받아 설치하고 다시 시작한다. 다시 시작은 창마다 닫기 물음을 거친다(저장 안 한 초안을 묻지 않고 버리지 않는다 — closeWindow.ts).
 * process 플러그인의 relaunch 는 쓰지 않는다(의존성에서도 뺐다): 창에 닫기 요청 없이 곧바로 끝난다.
 * 다 닫히면 앱이 다시 시작하므로 돌아오지 않는다. 누가 닫지 않기로 하면 "cancelled"(업데이트는 설치된 채 다음 실행 때 적용된다)
 */
export async function installAndRestart(
  update: Installable,
  onProgress: OnProgress,
  onRestart: () => void,
  restart: () => Promise<"cancelled"> = restartAfterClosing,
): Promise<"cancelled"> {
  await downloadAndInstallOnce(update, onProgress);
  onRestart();
  return restart();
}

/**
 * 받아 설치하고 끈다(Quit 앞의 업데이트 물음에서 「설치하고 종료」). 다시 시작하지 않는다 — 다음 실행 때 새 버전으로 뜬다.
 * 끄는 길은 Quit 차례다(창마다 저장 안 한 변경을 묻는다). 누가 닫지 않기로 하면 업데이트는 설치된 채 남는다
 */
export async function installAndQuit(
  update: Installable,
  onProgress: OnProgress,
  onInstalled: () => void,
  quit: () => Promise<void> = quitAfterClosing,
): Promise<void> {
  await downloadAndInstallOnce(update, onProgress);
  onInstalled();
  await quit();
}

/**
 * 앱의 Quit 물음 요청(quit-ask) 처리기. 먼저 받았다고 답하고(답이 늦으면 앱이 묻지 않고 Quit 차례로 간다) 새로 물어야 할 때만 묻는다.
 * 받기·설치가 진행 중이면 묻지 않고 물음을 끝낸다(done(false)) — 같은 업데이트를 두 번 설치하지 않게. 앱은 다음 Quit 에 다시 묻는다.
 * 새 버전 상태가 이미 비었으면 묻지 않고 Quit 차례로 간다
 */
export function quitAskHandler<U>(s: {
  ack: (id: number) => Promise<boolean>;
  busy: () => boolean;
  pending: () => U | null;
  ask: (u: U) => void;
  done: (quit: boolean) => void;
  /** 진행 중이라 묻지 않았다는 알림 */
  onBusy: () => void;
}) {
  return async (id: number): Promise<void> => {
    if (!(await s.ack(id))) return;
    if (s.busy()) {
      s.done(false);
      s.onBusy();
      return;
    }
    const u = s.pending();
    if (u) s.ask(u);
    else s.done(true);
  };
}

/** 「새 버전이 있다」 상태(알림 점, Quit 앞의 물음) */
export interface Available<U> {
  get: () => U | null;
  /** 새 버전을 찾았다(u), 설치했거나 다시 확인해 없었다(null) */
  set: (u: U | null) => void;
  subscribe: (l: (u: U | null) => void) => () => void;
}

/**
 * 「새 버전이 있다」 상태. 실행 때 확인과 「업데이트 확인」이 넣고, 설치가 끝나거나 다시 확인해 없으면 비운다 — 정보 화면을 열거나
 * 대화상자에서 「나중에」를 눌러도 그대로 둔다. 있고 없음이 바뀔 때마다 report 로 앱에 알린다(메뉴의 Quit 이 먼저 묻는다).
 * 갈아 끼운 업데이트는 놓는다(close) — 대화상자가 쥐고 있는 것(inUse)만 대화상자가 닫힐 때 놓는다
 */
export function availableUpdate<U extends { close: () => Promise<void> }>(opts: {
  report: (pending: boolean) => void;
  inUse: (u: U) => boolean;
}): Available<U> {
  let cur: U | null = null;
  const listeners = new Set<(u: U | null) => void>();
  return {
    get: () => cur,
    set: (u) => {
      if (u === cur) return;
      const prev = cur;
      cur = u;
      if (prev && !opts.inUse(prev)) void prev.close().catch(() => undefined);
      if (!prev !== !u) opts.report(!!u);
      for (const l of listeners) l(u);
    },
    subscribe: (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}
