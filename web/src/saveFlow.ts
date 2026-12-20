/**
 * 저장 안 한 글을 지키는 판정 가운데 화면(Workspace)에서 떼어 낸 것. 화면은 여기에 저장소와 저장 함수를 건네고 답만 쓴다.
 * 열린 문서 저장소의 판정(다시 읽기·서버가 쓴 내용 받기)은 openDocs.ts, 대기열 오류 분류는 offline.ts 에 있다
 */

export interface FlushSteps {
  /** 그 문서에 저장 안 한 변경이 있는가(부를 때마다 지금 저장소를 본다) */
  dirty: (path: string) => boolean;
  autosave: boolean;
  save: (path: string) => Promise<unknown>;
}

/**
 * 다른 일(이동·이름 바꾸기·순서 바꾸기·삭제·로그아웃) 전에 문서를 저장한다. 저장 안 한 것이 남았으면 false.
 * 자동 저장을 껐으면 대신 저장하지 않는다(그 사람이 끈 이유다) — 남은 것이 있다고만 답하고, 초안을 덮거나 버리는 일은 부르는 쪽이 그만둔다
 */
export async function flushDocs(paths: string[], s: FlushSteps): Promise<boolean> {
  const list = paths.filter(s.dirty);
  if (!list.length) return true;
  if (!s.autosave) return false;
  for (const p of list) await s.save(p);
  return !list.some(s.dirty);
}

/**
 * 그 노드(노드 노트와 하위) 안의 저장 안 한 문서 하나. dirty: 저장 안 한 문서 경로. 없으면 undefined.
 * 정규화는 맞춰 견준다 — 열린 문서의 경로는 주소에 적힌 대로(NFC), 트리의 노드는 디스크의 이름대로(NFD 일 수 있다)다
 */
export function unsavedInNode(dirty: string[], node: string): string | undefined {
  const inside = node.normalize("NFC");
  return dirty.find((p) => {
    const path = p.normalize("NFC");
    // 앱 밖에서 만든 노트는 확장자가 대문자일 수 있다(`글.MD`)
    return (/\.md$/i.test(path) && path.slice(0, -3) === inside) || path.startsWith(inside + "/");
  });
}

/**
 * 잠금을 푼 뒤 남은 글을 이어서 저장한다. 오프라인 대기분을 먼저 보내고 기다린다: 그 위에 이어 쓴 초안은 대기분이 서버에 있어야
 * 합쳐진다. 함께 보내면 대기분의 자리와 겹쳐, 다른 곳에서 고친 것이 없는데도 충돌이 된다
 */
export async function resumeAfterUnlock(s: { send: () => Promise<unknown>; dirty: () => string[]; save: (path: string) => unknown }): Promise<void> {
  await s.send();
  for (const p of s.dirty()) s.save(p);
}

/** 진행 중인 저장·전송을 기다리는 한도(ms). 저장 요청에는 시간 제한이 없어, 답이 오지 않으면 내보내기·삭제가 영영 묶인다 */
const SETTLE_LIMIT = 10_000;

/** work 를 limit 까지만 기다린다. work 에 건네는 until 은 조건이 참이 되면 true, 그 전에 한도가 지나면 false 다(그 뒤의 일은 시작하지 않는다) */
async function settle(limit: number, work: (until: (done: () => boolean) => Promise<boolean>) => Promise<void>): Promise<void> {
  let late = false;
  const until = async (done: () => boolean) => {
    while (!late && !done()) await new Promise((r) => setTimeout(r, 50));
    return !late;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<void>((r) => {
    timer = setTimeout(() => {
      late = true;
      r();
    }, limit);
  });
  try {
    await Promise.race([work(until), over]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 노드를 지우거나 내보내기 전: 그 안의 문서를 저장해 보고, 그래도 저장 안 한 문서 하나(없으면 undefined).
 * 메뉴를 열면 편집기가 포커스를 잃어 저장이 먼저 시작된다. 그동안 부른 저장은 바로 돌아오므로 끝나기를 기다려야 한다
 */
export async function unsavedAfterSaving(
  node: string,
  s: { dirty: () => string[]; saving: () => string[]; flush: (paths: string[]) => Promise<unknown> },
  limit = SETTLE_LIMIT,
): Promise<string | undefined> {
  const idle = () => unsavedInNode(s.saving(), node) === undefined;
  await settle(limit, async (until) => {
    if (!(await until(idle))) return;
    await s.flush(s.dirty().filter((p) => unsavedInNode([p], node) !== undefined));
    // 저장하는 사이 자동 저장이 이어서 시작했을 수 있다
    await until(idle);
  });
  return unsavedInNode(s.dirty(), node);
}

/** 그 노드의 글이 오프라인 대기열(pending)에 있으면 보내 보고, 그래도 남은 문서 하나(없으면 undefined) */
export async function unsentAfterSending(
  node: string,
  s: { pending: () => Promise<string[]>; sending: () => boolean; send: () => Promise<unknown> },
  limit = SETTLE_LIMIT,
): Promise<string | undefined> {
  const left = async () => unsavedInNode(await s.pending(), node);
  if (!(await left())) return undefined;
  await settle(limit, async (until) => {
    if ((await until(() => !s.sending())) && (await left())) await s.send();
  });
  return left();
}

export interface ExportSteps {
  notes: Parameters<typeof unsavedAfterSaving>[1];
  /** 그림(데이터 파일). unsaved: 저장 안 한 파일과 그것을 연 노트들 */
  drawings: { flush: () => Promise<unknown>; unsaved: () => { path: string; owners: string[] }[] };
  /** 오프라인 대기열. 기기 볼트는 null */
  outbox: Parameters<typeof unsentAfterSending>[1] | null;
}

/**
 * 노드를 내보내거나 잠그기 전: 노트와 그림을 저장하고 대기열을 보낸 뒤, 옛 내용으로 담길 파일 하나와 그 까닭(없으면 undefined).
 * 그림은 노드 안에 있거나 노드 안의 노트가 연 것만 막는다 — 다른 노트의 그림이 저장되지 않아도 이 ZIP 은 온전하다
 */
export async function exportBlocker(node: string, s: ExportSteps, limit = SETTLE_LIMIT): Promise<{ path: string; why: "unsaved" | "unsent" } | undefined> {
  const note = await unsavedAfterSaving(node, s.notes, limit);
  if (note) return { path: note, why: "unsaved" };
  await settle(limit, async () => void (await s.drawings.flush()));
  const drawing = s.drawings.unsaved().find((f) => unsavedInNode([f.path, ...f.owners], node) !== undefined);
  if (drawing) return { path: drawing.path, why: "unsaved" };
  const unsent = s.outbox ? await unsentAfterSending(node, s.outbox, limit) : undefined;
  return unsent ? { path: unsent, why: "unsent" } : undefined;
}

/**
 * 노드마다 저장을 기다리는 일(check)을 한 번에 하나만 받는다. 이미 기다리는 노드면 check 를 부르지 않고 true(그만둔다)다 —
 * 두 번 누른 삭제가 확인 창을 둘 띄우지 않게. slow(ms) 넘게 걸리면 notice 로 알리고, 끝나면 notice 가 준 함수로 걷는다
 */
export function settleGate(notice: () => () => void, slow = 1000): (node: string, check: () => Promise<boolean>) => Promise<boolean> {
  const busy = new Set<string>();
  return async (node, check) => {
    const key = node.normalize("NFC");
    if (busy.has(key)) return true;
    busy.add(key);
    let close = () => {};
    const timer = setTimeout(() => (close = notice()), slow);
    try {
      return await check();
    } finally {
      clearTimeout(timer);
      close();
      busy.delete(key);
    }
  };
}

/**
 * 로그아웃하면 이 기기에서 사라질 것: 저장 안 한 노트(뒤 탭 포함)·그림과, 오프라인에서 저장해 아직 서버로 못 보낸 것(queued).
 * 없으면 null — 묻지 않고 로그아웃한다
 */
export function logoutLoss(o: { dirty: string[]; files: string[]; queued: number }): { unsaved: string[]; queued: number } | null {
  const unsaved = [...o.dirty, ...o.files];
  return unsaved.length || o.queued > 0 ? { unsaved, queued: o.queued } : null;
}
