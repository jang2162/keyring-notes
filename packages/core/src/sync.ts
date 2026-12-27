import { ConflictError, KeyedError, NotFoundError, UnauthorizedError } from "./errors.js";

/** 서버 오류 응답(code·params가 있으면 그것으로 번역한다) */
function remoteError(status: number, data: ServerErrorBody): { code: string; params: Record<string, string | number> } {
  const { code, params, message } = serverErrorOf(data);
  if (code) return { code, params: params ?? {} };
  if (message) return { code: "server_message", params: { message } };
  return { code: "server_status", params: { status } };
}
import { noSuchRoute, ORG_API, serverErrorOf, type ServerErrorBody } from "./orgApi.js";
import { sha256Hex, utf8 } from "./hash.js";
import type { LocalVault } from "./local.js";
import { alignEdited } from "./edited.js";
import { merge3 } from "./merge.js";
import { setLocked } from "./noteLock.js";
import { isMarkdown } from "./paths.js";
import { isVaultSettingsPath, replaceSettingsObject, settingsObject, vaultLanguage, parseVaultSettings } from "./settings.js";
import { mergeSettingsObjects, type SettingsKeyConflict } from "./settingsMerge.js";

export interface RemoteFile {
  path: string;
  hash: string;
  size: number;
}

/** 동기화 상대(보통 자체 호스팅 서버). 쓰기는 baseHash가 맞을 때만 되고, 아니면 ConflictError. */
export interface RemoteVault {
  /** 기준점을 서버별로 따로 두기 위한 이름(서버 주소) */
  readonly id: string;
  manifest(): Promise<RemoteFile[]>;
  read(path: string): Promise<{ content: string; hash: string }>;
  readRaw(path: string): Promise<Uint8Array>;
  write(path: string, content: string, baseHash: string | null): Promise<{ hash: string }>;
  remove(path: string, baseHash: string): Promise<void>;
  /** 새 첨부 올리기(이미 있으면 ConflictError). 없으면 기기에서 만든 첨부는 올리지 않는다 */
  putRaw?(path: string, data: Uint8Array): Promise<{ hash: string }>;
  /** 첨부 지우기(baseHash가 맞을 때만). 없으면 기기에서 지운 첨부는 서버에 남는다 */
  removeRaw?(path: string, baseHash: string): Promise<void>;
  /** 첨부 내용 교체(baseHash가 맞을 때만, 아니면 ConflictError). 없으면 기기에서 바꾼 첨부는 보내지 않는다 */
  replaceRaw?(path: string, data: Uint8Array, baseHash: string): Promise<{ hash: string }>;
  /** 노트를 옮긴다. 하나라도 baseHash 가 다르거나 자리가 찼으면 아무것도 옮기지 않고 던진다. 없으면 지우기와 만들기로 보낸다 */
  move?(moves: RemoteMove[]): Promise<void>;
}
export interface RemoteMove {
  from: string;
  to: string;
  baseHash: string;
}
/** 한 번에 옮기는 수. 서버의 일괄 쓰기 한도다 */
const MOVE_BATCH = 500;

export interface SyncReport {
  startedAt: string;
  finishedAt: string;
  /** 서버에서 받아 이 기기에 쓴 문서·첨부 */
  pulled: string[];
  /** 이 기기에서 서버로 보낸 문서 */
  pushed: string[];
  deletedLocal: string[];
  deletedRemote: string[];
  /** 양쪽에서 바뀌었지만 서로 다른 곳이라 자동으로 합친 문서(양쪽 모두 합친 내용이 됨) */
  merged: string[];
  /** 양쪽에서 같은 곳을 다르게 바뀜: path는 서버 버전, copy에 이 기기의 내용 */
  conflicts: { path: string; copy: string }[];
  /**
   * 공통 설정 파일에서 양쪽이 다르게 바꾼 키(서버 값을 따랐다). 충돌 사본은 만들지 않는다.
   * 화면이 기기 값(local)을 "이 기기에서만 다르게"로 남길지 묻는다.
   */
  settingsConflicts: SettingsKeyConflict[];
  /**
   * 이번에 건너뛴 것(다음 동기화에서 다시 본다). reason: attachment-taken(같은 이름의 첨부가 서버에 생김),
   * attachment-changed(지우거나 교체하는 사이 서버에서 바뀜), attachment-local(기기와 서버가 둘 다 바꾼 첨부는 보내지 않음),
   * attachment-unsupported(서버가 첨부 교체를 모르는 옛 판이라 기기에서 바꾼 첨부를 보내지 못함),
   * local-changed(받는 사이 기기에서 바뀜), settings-changed(설정 파일을 합치는 사이 서버에서 또 바뀜)
   */
  skipped: {
    path: string;
    reason: "attachment-taken" | "attachment-changed" | "attachment-local" | "attachment-unsupported" | "local-changed" | "settings-changed";
  }[];
  errors: { path: string; message: string }[];
}

export interface SyncState {
  server: string;
  /** 경로 → 마지막으로 양쪽이 같았던 때의 해시(기준점) */
  base: Record<string, string>;
  lastSync: string | null;
  /**
   * 노트마다 「base 가 이 기기의 그 자리에 있던 노트의 것인 때」 를 변경 기록의 id 로 적는다(followNotes). marks 에 없는 것은
   * 모두 mark 다. null 이면 모른다
   */
  mark?: string;
  marks?: Record<string, string | null>;
  /** mark 를 적은 때의 lastSync. 다르면 이것을 모르는 옛 버전이 그 뒤에 동기화한 것이라 mark 를 믿지 않는다 */
  marked?: string;
}

const STATE = "sync.json";
/** STATE 를 덮어쓰다 꺼졌을 때 읽는 것. 먼저 쓴다 */
const STATE_NEXT = "sync.next.json";

/** 파일 이름에 적는 시각(YYYYMMDD-HHmmss). 이 기기의 시간대다 */
export function localStamp(at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
}

/**
 * ext(기본 ".md") 앞에 ` (label stamp[ n])` 를 넣는다. ext 는 대소문자를 가리지 않고 원래 글자를 지킨다.
 * stamp 는 이 기기의 시간대다. 사본은 만든 기기가 이름을 한 번만 정하므로 다른 기기나 서버와 맞출 일이 없다
 */
export function conflictCopyPath(path: string, label: string, exists: (p: string) => boolean, now = new Date(), ext = ".md"): string {
  const stamp = localStamp(now).slice(0, 13);
  const cut = path.toLowerCase().endsWith(ext.toLowerCase()) ? path.length - ext.length : path.length;
  for (let i = 1; ; i++) {
    const p = `${path.slice(0, cut)} (${label} ${stamp}${i > 1 ? ` ${i}` : ""})${path.slice(cut)}`;
    if (!exists(p)) return p;
  }
}

/** 상대 서버에 조직의 API 주소(ORG_API)가 없다 — 0.15.1 까지의 서버. 파일이 없다는 뜻(NotFoundError)으로 읽히면 안 된다 */
export class OldServerError extends KeyedError {
  constructor() {
    super("server_status", { status: 404 });
  }
}

/** 상대 서버가 첨부 교체(PUT /api/attachment)를 모른다 — 이 기능 전의 서버. 동기화 안에서만 쓴다 */
export class ReplaceUnsupportedError extends Error {}

/**
 * 요청이 시간 안에 끝나지 않아 끊었다. 네트워크 실패로 보고 그 동기화를 멈춘다 — 서버가 응답하지 않는데
 * 남은 파일마다 시간 제한을 다시 기다리지 않게. 다음 동기화가 다시 시도한다.
 */
export class RequestTimeoutError extends KeyedError {
  constructor() {
    super("sync_timeout");
  }
}

/** 요청을 보내고 응답 머리를 받을 때까지 기다리는 기본 시간 */
export const REQUEST_TIMEOUT_MS = 60_000;
/**
 * 보내는 본문은 이 속도(바이트/초)로도 끝날 만큼 더 기다린다 — 올리는 진행은 fetch 로 볼 수 없어 크기로 잡는다.
 * 첨부는 50MB 까지라(서버 bodyLimit) 고정 60초로는 느린 모바일 회선(약 7Mbps 아래)에서 큰 첨부가 끊긴다. 64KiB/s 면 50MB 에 약 14분이다
 */
export const REQUEST_MIN_RATE = 64 * 1024;
/** 응답 본문은 총 시간 대신 이만큼 바이트가 하나도 오지 않을 때 끊는다 — 느려도 오고 있으면 끝까지 받는다 */
export const RESPONSE_IDLE_TIMEOUT_MS = 60_000;
/** 응답 본문을 스트림으로 읽지 못하는 환경에서는 첨부 최대 크기(서버 bodyLimit 50MB)를 받을 만큼 총 시간으로 기다린다 */
const RESPONSE_FALLBACK_BYTES = 50 * 1024 * 1024;

/** 본문 크기를 넣은 시간 제한 */
export function requestTimeout(bytes: number): number {
  return REQUEST_TIMEOUT_MS + Math.ceil((bytes / REQUEST_MIN_RATE) * 1000);
}

/** 연결 자체가 안 됨(오프라인·서버 꺼짐). 이때는 동기화를 멈추고 다음에 다시 한다. */
function isNetworkFailure(e: unknown): boolean {
  return e instanceof TypeError || e instanceof UnauthorizedError || e instanceof RequestTimeoutError || e instanceof OldServerError;
}

/**
 * 로컬 볼트 ↔ 서버 동기화. 문서마다 기준점 B(마지막으로 같았던 해시)와 로컬 L·서버 S를 비교한다.
 *
 *   L = S            → 같음. 기준점만 맞춘다.
 *   서버만 바뀜       → 받는다(서버에서 지웠으면 이 기기에서도 지운다).
 *   기기만 바뀜       → 보낸다(baseHash=B라 그 사이 서버가 바뀌었으면 409 → 아래 "둘 다 바뀜").
 *   둘 다 바뀜        → 기준점 내용으로 3방향 병합해 서로 다른 곳이면 합친 내용을 양쪽에 둔다.
 *                       같은 곳을 다르게 고쳤으면 원래 경로는 서버 버전, 이 기기 내용은 충돌 사본으로 새로 만들어 양쪽에 둔다.
 *                       한쪽이 지우고 다른 쪽이 고쳤으면 고친 쪽을 살린다.
 *
 * 공통 설정 파일(keyring-settings.md)만은 줄 대신 키 단위로 합친다(settingsMerge.ts): 충돌 사본을 만들지 않고,
 * 양쪽이 다르게 바꾼 키는 서버 값을 따른 뒤 settingsConflicts로 알린다. 처음 연결해 기준점이 없을 때도 같다.
 *
 * 마크다운은 양방향, 첨부는 서버 → 기기에 더해 기기에서 새로 만든 첨부(붙여넣은 이미지 등)는 올리고,
 * 기기에서 지운 첨부(폴더 이동으로 옮긴 원래 자리 포함)는 서버가 기준점 그대로일 때만 서버에서도 지운다.
 * 기기에서 바꾼 첨부(교체·앱 밖 편집)는 서버가 기준점 그대로일 때만 같은 경로에 교체해 올리고, 서버도 바뀌었으면 보내지 않는다.
 * 어떤 경우에도 상대의 변경을 덮어쓰지 않는다.
 *
 * 이 기기에서 옮긴 노트는 먼저 이동으로 보낸다. 지우기와 만들기로 보내면 서버가 다른 노트로 알아 링크로 공유한 것이 닫힌다.
 * 앱이 적은 기록만 믿는다 — 내용이 같다고 이동으로 짐작하면, 지운 노트의 공유가 다른 노트로 이어질 수 있다.
 *
 * **서버의 한 노트는 언제나 이 기기의 같은 노트다.** 자리가 같다고 같은 노트로 보지 않는다. 마지막으로 같았던 때부터 기록을 따라가,
 * 옮기거나 지운 뒤 같은 이름으로 새로 만든 것은 고친 것이 아니라 지우고 만든 것으로 보낸다. 고친 것으로 보내면 옛 노트를 공유한 링크에
 * 새 노트가 보인다. 어디까지 같았는지 모르면 이동으로 보내지 않는다. 공유가 닫히는 편이 다른 노트가 보이는 것보다 낫다.
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null;

  constructor(
    private vault: LocalVault,
    private remote: RemoteVault,
  ) {}

  async state(): Promise<SyncState> {
    const read = async (name: string): Promise<SyncState | null | "broken"> => {
      const raw = await this.vault.store.readMeta(name);
      if (raw === null) return null;
      try {
        return JSON.parse(raw) as SyncState;
      } catch {
        return "broken";
      }
    };
    let s = await read(STATE);
    if (s === "broken") s = await read(STATE_NEXT);
    if (s && s !== "broken" && s.server === this.remote.id && s.base && typeof s.base === "object") return s;
    return { server: this.remote.id, base: {}, lastSync: null };
  }

  private async save(s: SyncState) {
    // 제자리에 덮어써서, 쓰다 꺼지면 앞부분만 남는다. 기준점을 잃으면 지운 노트가 돌아오고 고친 노트마다 사본이 생긴다
    const text = JSON.stringify(s);
    await this.vault.store.writeMeta(STATE_NEXT, text);
    await this.vault.store.writeMeta(STATE, text);
  }

  /** 이미 도는 중이면 그 결과를 같이 기다린다. */
  run(): Promise<SyncReport> {
    this.running ??= this.runOnce().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(): Promise<SyncReport> {
    const report: SyncReport = {
      startedAt: new Date().toISOString(),
      finishedAt: "",
      pulled: [],
      pushed: [],
      deletedLocal: [],
      deletedRemote: [],
      merged: [],
      conflicts: [],
      settingsConflicts: [],
      skipped: [],
      errors: [],
    };
    const state = await this.state();
    const base = state.base;
    const manifest = await this.remote.manifest();
    const { files: local, mark } = await this.vault.snapshotAt();
    const trusted = state.marked !== undefined && state.marked === state.lastSync;
    /** 이 자리의 base 가 언제의 것인가 */
    const since = (path: string): string | null => (trusted ? (state.marks?.[path] !== undefined ? state.marks[path] : (state.mark ?? null)) : null);
    const changed = Object.keys(base).filter((p) => isMarkdown(p) && !isVaultSettingsPath(p) && local.get(p)?.hash !== base[p]);
    const trails = this.vault.follow(
      changed.map((path) => ({ path, after: since(path), hash: base[path]! })),
      mark,
    );
    /** 이번에 양쪽이 같아진 자리. 기준점의 때가 mark 로 옮겨 온다 */
    const fresh = new Set<string>();
    const agree = (path: string, hash: string) => {
      base[path] = hash;
      fresh.add(path);
    };
    /** 이 기기에서 보낼 글. 목록을 만든 뒤 그 자리의 노트가 옮겨졌거나 바뀌었으면 보내지 않고 다음으로 미룬다 */
    const mineAt = async (path: string, L: string): Promise<{ content: string; hash: string } | null> => {
      const doc = await this.vault.readSame(path, mark, L);
      if (!doc) report.skipped.push({ path, reason: "local-changed" });
      return doc;
    };
    const server = new Map(manifest.map((f) => [f.path, f]));
    const paths = [...new Set([...local.keys(), ...server.keys(), ...Object.keys(base)])].sort();
    const taken = (p: string) => local.has(p) || server.has(p);

    /** 이 기기에 쓸 것(마지막에 한 번에, 그 사이 기기에서 바뀐 것은 건너뛴다) */
    const pulls: { path: string; data: Uint8Array | null; expect: string | null; base: string | null; merged?: true }[] = [];
    /** 양쪽이 이미 같아 기준점이 된 문서: 나중 병합의 기준 내용으로 남긴다 */
    const agreed: string[] = [];

    /** 공통 설정 파일: 키 단위로 합쳐 양쪽에 둔다. 한쪽 YAML이 깨져 있으면 다른 쪽을 따른다 */
    const mergeSettingsFile = async (path: string, L: string, B: string | null, mine: { content: string }, theirs: { content: string; hash: string }) => {
      const baseText = B ? await this.vault.contentByHash(B) : null;
      const l = settingsObject(mine.content);
      const s = settingsObject(theirs.content);
      let text: string;
      if (!s && !l) text = theirs.content;
      else if (!s) text = mine.content;
      else if (!l) text = theirs.content;
      else {
        const m = mergeSettingsObjects(baseText !== null ? settingsObject(baseText) : null, l, s);
        report.settingsConflicts.push(...m.conflicts);
        text = replaceSettingsObject(theirs.content, m.merged, vaultLanguage(parseVaultSettings(theirs.content)));
      }
      const res = text === theirs.content ? { hash: theirs.hash } : await this.remote.write(path, text, theirs.hash);
      pulls.push({ path, data: utf8(text), expect: L, base: res.hash, merged: true });
      report.merged.push(path);
    };

    const conflict = async (path: string, L: string, B: string | null) => {
      const mine = await mineAt(path, L);
      if (!mine) return;
      const theirs = await this.remote.read(path);
      if (isVaultSettingsPath(path)) {
        // 합치는 사이 서버가 또 바뀌면(409) 이번에는 건너뛰고 다음 동기화에서 다시 합친다(충돌 사본은 만들지 않는다)
        try {
          return await mergeSettingsFile(path, L, B, mine, theirs);
        } catch (e) {
          if (!(e instanceof ConflictError)) throw e;
          report.skipped.push({ path, reason: "settings-changed" });
          return;
        }
      }
      // 기준점 내용이 있으면 3방향 병합을 먼저 해 본다
      const baseText = B ? await this.vault.contentByHash(B) : null;
      if (baseText !== null) {
        // 양쪽이 각자 수정 시각(edited) 줄을 바꿨으면 더 늦은 시각으로 맞춘 뒤 합친다 — 그 줄 때문에 다른 문단을 고친
        // 동시 편집까지 충돌 사본이 되지 않게
        const m = merge3(...alignEdited(baseText, mine.content, theirs.content));
        if (m.ok) {
          try {
            const res = m.text === theirs.content ? { hash: theirs.hash } : await this.remote.write(path, m.text, theirs.hash);
            pulls.push({ path, data: utf8(m.text), expect: L, base: res.hash, merged: true });
            report.merged.push(path);
            return;
          } catch (e) {
            // 합치는 사이 서버가 또 바뀌었다 → 아래 충돌 사본으로
            if (!(e instanceof ConflictError)) throw e;
          }
        }
      }
      const copy = conflictCopyPath(path, this.vault.text().syncConflictCopy, taken);
      // 사본의 기준점은 이 기기에 실제로 만들어졌을 때만 남긴다(아니면 다음 동기화가 서버 사본을 받아 온다)
      const text = setLocked(mine.content, false); // 사본은 잠그지 않는다
      const pushedCopy = await this.remote.write(copy, text, null);
      pulls.push({ path: copy, data: utf8(text), expect: null, base: pushedCopy.hash });
      pulls.push({ path, data: utf8(theirs.content), expect: L, base: theirs.hash });
      report.conflicts.push({ path, copy });
    };

    /** 이 기기에서 옮겼고, 서버에서는 그대로이고, 옮길 자리가 빈 노트 */
    const toMove = (): RemoteMove[] => {
      const out: RemoteMove[] = [];
      const taken = new Set<string>();
      for (const [from, { at: to }] of trails) {
        const baseHash = base[from];
        // 서버에서도 바뀐 것은 옮기지 않는다. 뒤의 비교가 고친 쪽을 살린다
        if (to === null || to === from || stuck.has(from) || !baseHash || server.get(from)?.hash !== baseHash) continue;
        if (taken.has(to) || !local.has(to) || server.has(to) || base[to]) continue;
        taken.add(to);
        out.push({ from, to, baseHash });
      }
      return out.sort((a, b) => (a.from < b.from ? -1 : 1));
    };
    const stuck = new Set<string>();
    /** 노트를 옮기고 기준점도 옮긴다. 못 옮긴 것은 하나씩 해 보고, 그래도 안 되면 지우기와 만들기로 보낸다 */
    const movedTo = new Set<string>();
    const sendMoves = async (moves: RemoteMove[]): Promise<void> => {
      if (moves.length === 0) return;
      try {
        await this.remote.move!(moves);
      } catch (e) {
        if (isNetworkFailure(e)) throw e;
        if (moves.length > 1) for (const m of moves) await sendMoves([m]);
        else stuck.add(moves[0]!.from);
        return;
      }
      for (const { from, to, baseHash } of moves) {
        server.set(to, { ...server.get(from)!, path: to });
        server.delete(from);
        agree(to, baseHash);
        delete base[from];
        trails.delete(from);
        movedTo.add(to);
        report.pushed.push(to);
        report.deletedRemote.push(from);
      }
    };

    /** 앞의 동기화가 옮기고 나서 기준점을 적기 전에 꺼졌다. 서버의 새 자리에 그 글이 그대로 있으면 이미 옮긴 것이다 */
    const adoptMoves = () => {
      for (const [from, { at: to }] of trails) {
        const hash = base[from];
        if (to === null || to === from || !hash || server.has(from) || base[to] || !local.has(to) || server.get(to)?.hash !== hash) continue;
        agree(to, hash);
        delete base[from];
        trails.delete(from);
      }
    };

    try {
      adoptMoves();
      if (this.remote.move) {
        // 옮긴 노트가 비운 자리로 다른 노트가 갈 수 있다. 더 옮길 것이 없을 때까지 한다
        for (let moves = toMove(); moves.length > 0; moves = toMove())
          for (let i = 0; i < moves.length; i += MOVE_BATCH) await sendMoves(moves.slice(i, i + MOVE_BATCH));
      }
      for (const path of paths) {
        const L = local.get(path)?.hash ?? null;
        const S = server.get(path)?.hash ?? null;
        const B = base[path] ?? null;
        try {
          if (L === S) {
            if (S === null) delete base[path];
            else {
              if (base[path] !== S && isMarkdown(path)) agreed.push(path);
              agree(path, S);
            }
            continue;
          }
          const localChanged = L !== B;
          const serverChanged = S !== B;

          if (!isMarkdown(path)) {
            // 첨부: 서버가 기준. 기기에서 새로 만든 첨부(서버에도 기준점에도 없음)만 올린다.
            if (L !== null && S === null && B === null && this.remote.putRaw) {
              const data = await this.vault.readBytes(path);
              try {
                base[path] = (await this.remote.putRaw(path, data)).hash;
                report.pushed.push(path);
              } catch (e) {
                if (!(e instanceof ConflictError)) throw e;
                report.skipped.push({ path, reason: "attachment-taken" });
              }
              continue;
            }
            // 이 기기에서 지운 첨부: 서버가 기준점 그대로면 서버에서도 지운다(옮긴 첨부의 원래 자리가 되살아나지 않게)
            if (L === null && S !== null && S === B && this.remote.removeRaw) {
              try {
                await this.remote.removeRaw(path, S);
                delete base[path];
                report.deletedRemote.push(path);
              } catch (e) {
                if (!(e instanceof ConflictError)) throw e;
                report.skipped.push({ path, reason: "attachment-changed" });
              }
              continue;
            }
            // 이 기기에서 바꾼 첨부(교체, 앱 밖 편집기로 고친 것도): 서버가 기준점 그대로면 같은 경로에 교체해 올린다
            if (L !== null && S !== null && S === B && this.remote.replaceRaw) {
              const data = await this.vault.readBytes(path);
              try {
                base[path] = (await this.remote.replaceRaw(path, data, S)).hash;
                report.pushed.push(path);
              } catch (e) {
                // 목록을 받은 뒤 서버에서 바뀌었거나 지워졌다
                if (e instanceof ConflictError || e instanceof NotFoundError) report.skipped.push({ path, reason: "attachment-changed" });
                // 옛 서버: 오류가 아니라 보내지 못한 것으로 알린다(서버를 올리면 다음 동기화에 보낸다)
                else if (e instanceof ReplaceUnsupportedError) report.skipped.push({ path, reason: "attachment-unsupported" });
                else throw e;
              }
              continue;
            }
            // 서버도 바뀐 것(또는 교체를 못 하는 상대)은 보내지 않고 알린다 — 어느 쪽도 덮어쓰지 않는다
            if (localChanged && L !== null) {
              report.skipped.push({ path, reason: "attachment-local" });
              continue;
            }
            pulls.push({ path, data: S === null ? null : await this.remote.readRaw(path), expect: L, base: S });
            continue;
          }

          if (!localChanged && serverChanged) {
            const theirs = S === null ? null : await this.remote.read(path);
            pulls.push({ path, data: theirs && utf8(theirs.content), expect: L, base: theirs && theirs.hash });
            continue;
          }

          // 서버의 노트는 이 기기에서 옮겼거나 지웠고, 그 자리에는 다른 노트가 있다
          const trail = trails.get(path);
          if (L !== null && S !== null && trail && trail.at !== path) {
            const mine = await mineAt(path, L);
            if (!mine) continue;
            try {
              if (serverChanged) throw new ConflictError(S);
              await this.remote.remove(path, S);
              delete base[path];
              report.deletedRemote.push(path);
              agree(path, (await this.remote.write(path, mine.content, null)).hash);
              report.pushed.push(path);
            } catch (e) {
              if (!(e instanceof ConflictError)) throw e;
              // 서버에서 고쳤으면 그것을 살리고 이 기기의 것은 사본으로 남긴다. 다른 노트이므로 합치지 않는다
              if (e.currentHash !== null) await conflict(path, L, null);
              else report.skipped.push({ path, reason: "local-changed" });
            }
            continue;
          }

          if (localChanged && !serverChanged) {
            try {
              if (L === null) {
                await this.remote.remove(path, B!);
                delete base[path];
                report.deletedRemote.push(path);
              } else {
                const doc = await mineAt(path, L);
                if (!doc) continue;
                agree(path, (await this.remote.write(path, doc.content, B)).hash);
                // 방금 옮긴 뒤 고친 것이면 이미 적었다
                if (!movedTo.has(path)) report.pushed.push(path);
              }
            } catch (e) {
              if (!(e instanceof ConflictError)) throw e;
              // 보내는 사이 서버가 바뀌었다
              const now = e.currentHash;
              if (now === null) {
                if (L !== null) {
                  const doc = await mineAt(path, L);
                  if (!doc) continue;
                  agree(path, (await this.remote.write(path, doc.content, null)).hash);
                  report.pushed.push(path);
                } else delete base[path];
              } else if (L === null) {
                const theirs = await this.remote.read(path);
                pulls.push({ path, data: utf8(theirs.content), expect: null, base: theirs.hash });
              } else {
                await conflict(path, L, B);
              }
            }
            continue;
          }

          // 둘 다 바뀜
          if (L === null) {
            // 이 기기에서 지웠지만 서버에서 고쳤다 → 서버 것을 살린다
            const theirs = await this.remote.read(path);
            pulls.push({ path, data: utf8(theirs.content), expect: null, base: theirs.hash });
          } else if (S === null) {
            // 서버에서 지웠지만 이 기기에서 고쳤다 → 이 기기 것을 다시 올린다
            const doc = await mineAt(path, L);
            if (!doc) continue;
            agree(path, (await this.remote.write(path, doc.content, null)).hash);
            report.pushed.push(path);
          } else {
            await conflict(path, L, B);
          }
        } catch (e) {
          if (isNetworkFailure(e)) throw e;
          report.errors.push({ path, message: e instanceof Error ? e.message : String(e) });
        }
      }
    } finally {
      // 받은 것을 반영하고 기준점을 저장한다(중간에 끊겨도 한 것까지는 남긴다)
      if (agreed.length) await this.vault.preserve(agreed);
      if (pulls.length) {
        const apply = (list: typeof pulls, message: string) =>
          list.length
            ? this.vault.applySync(
                list.map(({ path, data, expect }) => ({ path, data, expect })),
                message,
              )
            : Promise.resolve([]);
        const applied = new Set([
          ...(await apply(
            pulls.filter((p) => !p.merged),
            this.vault.text().commit.syncPulled,
          )),
          ...(await apply(
            pulls.filter((p) => p.merged),
            this.vault.text().commit.syncMerged,
          )),
        ]);
        for (const p of pulls) {
          if (!applied.has(p.path)) {
            report.skipped.push({ path: p.path, reason: "local-changed" });
            continue;
          }
          if (p.base === null) delete base[p.path];
          else agree(p.path, p.base);
          if (p.data === null) report.deletedLocal.push(p.path);
          else if (!p.merged && !report.conflicts.some((c) => c.copy === p.path)) report.pulled.push(p.path);
        }
      }
      const marks: Record<string, string | null> = {};
      for (const p of Object.keys(base)) if (isMarkdown(p) && !fresh.has(p)) marks[p] = since(p);
      state.lastSync = new Date().toISOString();
      Object.assign(state, { mark, marks, marked: state.lastSync });
      await this.save(state);
    }
    report.finishedAt = new Date().toISOString();
    return report;
  }
}

function concat(chunks: Uint8Array[]): Uint8Array {
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** 기기 토큰으로 서버 REST API를 쓰는 동기화 상대. */
export class HttpRemote implements RemoteVault {
  readonly baseUrl: string;
  /** 이 서버에 새 주소가 있는가. null 이면 아직 모른다. 동기화마다 manifest 가 다시 본다 — 그 사이 서버를 올리거나 내릴 수 있다 */
  private current: boolean | null = null;

  constructor(
    baseUrl: string,
    private token: string,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {
    this.baseUrl = normalizeServerUrl(baseUrl);
  }

  get id(): string {
    return this.baseUrl;
  }

  /**
   * 시간 제한을 건 요청 — 앱이 멈췄다 돌아오는 등으로 끝나지 않는 요청이 동기화를 붙잡아 그 뒤 동기화를 모두 막지 않게.
   * 응답 머리까지는 보내는 본문 크기로 정한 총 시간(requestTimeout), 응답 본문은 스트림으로 읽으며 바이트가 올 때마다
   * 다시 거는 「진행 없음」 제한(RESPONSE_IDLE_TIMEOUT_MS)이다. 앱(tauri-plugin-http)의 fetch 도 signal 을 받아
   * Rust 쪽 요청·본문을 끊고, 응답 본문을 ReadableStream 으로 준다
   */
  private async timed<T>(url: string, init: RequestInit, sent: number, read: (res: Response) => Promise<T>): Promise<T> {
    const ctl = new AbortController();
    let timer = setTimeout(() => ctl.abort(), requestTimeout(sent));
    const restart = (ms: number) => {
      clearTimeout(timer);
      if (!ctl.signal.aborted) timer = setTimeout(() => ctl.abort(), ms);
    };
    // signal 을 따르지 않는 fetch·본문 읽기도 끊은 때 끝나게 함께 기다린다
    const aborted = new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(new RequestTimeoutError())));
    aborted.catch(() => undefined);
    const work = (async () => {
      const res = await this.fetchFn(url, { ...init, signal: ctl.signal });
      const reader = res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
      if (!reader) {
        restart(requestTimeout(RESPONSE_FALLBACK_BYTES));
        return read(res);
      }
      restart(RESPONSE_IDLE_TIMEOUT_MS);
      const chunks: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        restart(RESPONSE_IDLE_TIMEOUT_MS);
      }
      // 다 받은 본문으로 응답을 다시 만들어 읽는 쪽(json·arrayBuffer)에 넘긴다
      return read(new Response(concat(chunks) as Uint8Array<ArrayBuffer>, { status: res.status, statusText: res.statusText, headers: res.headers }));
    })();
    try {
      return await Promise.race([work, aborted]);
    } catch (e) {
      // 끊으면 race 가 aborted 쪽으로 먼저 끝난다. 이 줄은 그보다 먼저 work 가 끊김 오류로 끝나는 경우를 위한 방어다
      if (ctl.signal.aborted) throw new RequestTimeoutError();
      throw e;
    } finally {
      clearTimeout(timer);
      work.catch(() => undefined);
    }
  }

  private req<T>(method: string, path: string, body: unknown, read: (res: Response) => Promise<T>): Promise<T> {
    const json = body === undefined ? undefined : JSON.stringify(body);
    const init: RequestInit = {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(json === undefined ? {} : { "content-type": "application/json" }) },
      body: json,
    };
    return this.timed(this.baseUrl + path, init, json === undefined ? 0 : utf8(json).byteLength, async (res) => {
      if (res.ok) return read(res);
      const data = (await res.json().catch(() => ({}))) as ServerErrorBody;
      if (path.startsWith(ORG_API) && noSuchRoute(res.status, data)) throw new OldServerError();
      const { code, params } = remoteError(res.status, data);
      const known = serverErrorOf(data);
      if (res.status === 409) throw new ConflictError(known.currentHash ?? null, known.code, known.params);
      if (res.status === 401) throw new UnauthorizedError(known.code, known.params);
      if (res.status === 404) throw new NotFoundError(code, params);
      throw new KeyedError(code, params);
    });
  }

  async manifest(): Promise<RemoteFile[]> {
    try {
      const { data } = await this.req("GET", `${ORG_API}/sync-manifests/current`, undefined, (r) => r.json() as Promise<{ data: RemoteFile[] }>);
      this.current = true;
      return data;
    } catch (e) {
      if (!(e instanceof OldServerError)) throw e;
      this.current = false;
      return (await this.req("GET", "/api/sync/manifest", undefined, (r) => r.json() as Promise<{ files: RemoteFile[] }>)).files;
    }
  }

  /** 새 주소가 있으면 now, 없으면 old. manifest 를 부르기 전이면 서버에 물어본다 */
  private async at(now: string, old: string): Promise<string> {
    if (this.current === null) {
      try {
        await this.req("GET", `${ORG_API}/principals/current`, undefined, async () => undefined);
        this.current = true;
      } catch (e) {
        if (!(e instanceof OldServerError)) throw e;
        this.current = false;
      }
    }
    return this.current ? `${ORG_API}/${now}` : `/api/${old}`;
  }

  async read(path: string) {
    const q = `?path=${encodeURIComponent(path)}`;
    return this.req("GET", (await this.at("files/content", "file")) + q, undefined, (r) => r.json() as Promise<{ content: string; hash: string }>);
  }

  async readRaw(path: string): Promise<Uint8Array> {
    const q = `?path=${encodeURIComponent(path)}`;
    return new Uint8Array(await this.req("GET", (await this.at("files/raw", "raw")) + q, undefined, (r) => r.arrayBuffer()));
  }

  async write(path: string, content: string, baseHash: string | null) {
    const res = await this.req("PUT", await this.at("files/content", "file"), { path, content, baseHash }, (r) => r.json() as Promise<{ hash?: string }>);
    // 검토 대기열 등으로 바로 반영되지 않는 응답에는 hash가 없을 수 있다
    return { hash: res.hash ?? (await sha256Hex(content)) };
  }

  async remove(path: string, baseHash: string): Promise<void> {
    await this.req("DELETE", await this.at("files/content", "file"), { path, baseHash }, async () => undefined);
  }

  removeRaw(path: string, baseHash: string): Promise<void> {
    return this.remove(path, baseHash);
  }

  async move(moves: RemoteMove[]): Promise<void> {
    // 링크는 이 기기가 이미 고쳤다. 서버도 고치면 같은 노트를 양쪽이 바꾼 것이 된다
    const operations = moves.map((m) => ({ op: "move", ...m }));
    await this.req("POST", await this.at("files/batch", "batch"), { operations, updateLinks: false }, async () => undefined);
  }

  putRaw(path: string, data: Uint8Array): Promise<{ hash: string }> {
    return this.sendRaw("POST", `path=${encodeURIComponent(path)}`, data);
  }

  replaceRaw(path: string, data: Uint8Array, baseHash: string): Promise<{ hash: string }> {
    return this.sendRaw("PUT", `path=${encodeURIComponent(path)}&baseHash=${encodeURIComponent(baseHash)}`, data);
  }

  private async sendRaw(method: "POST" | "PUT", query: string, data: Uint8Array): Promise<{ hash: string }> {
    const init: RequestInit = {
      method,
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/octet-stream", "x-keyring-upload": "1" },
      body: data as Uint8Array<ArrayBuffer>,
    };
    const url = await this.at("attachments", "attachment");
    return this.timed(`${this.baseUrl}${url}?${query}`, init, data.byteLength, async (res) => {
      const body = (await res.json().catch(() => ({}))) as ServerErrorBody & { hash?: string };
      if (url.startsWith(ORG_API) && noSuchRoute(res.status, body)) throw new OldServerError();
      // 교체를 모르는 옛 서버는 라우트가 없다
      if (method === "PUT" && noSuchRoute(res.status, body)) throw new ReplaceUnsupportedError();
      const known = serverErrorOf(body);
      if (res.status === 404) throw new NotFoundError(known.code ?? "file_missing", known.params);
      if (res.status === 409) throw new ConflictError(known.currentHash ?? null, known.code, known.params);
      if (res.status === 401) throw new UnauthorizedError(known.code, known.params);
      if (!res.ok) {
        const { code, params } = remoteError(res.status, body);
        throw new KeyedError(code, params);
      }
      return { hash: body.hash ?? (await sha256Hex(data)) };
    });
  }
}

export function normalizeServerUrl(url: string): string {
  let u = url.trim();
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  return u.replace(/\/+$/, "");
}

/** 비밀번호로 이 기기용 토큰을 받는다(토큰은 이때 한 번만 나온다). */
export async function pairDevice(
  serverUrl: string,
  password: string,
  device: string,
  fetchFn: typeof fetch = (...a) => fetch(...a),
): Promise<{ token: string; device: string; server: string }> {
  const server = normalizeServerUrl(serverUrl);
  const res = await fetchFn(`${server}/api/auth/device`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password, name: device }),
  });
  const data = (await res.json().catch(() => ({}))) as ServerErrorBody & { token?: string; name?: string };
  if (!res.ok || !data.token) {
    const { code, params } = remoteError(res.status, data);
    throw res.status === 401 ? new UnauthorizedError(code, params) : new KeyedError(code, params);
  }
  return { token: data.token, device: data.name ?? device, server };
}
