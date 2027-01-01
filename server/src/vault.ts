import { createHash } from "node:crypto";
import { envLang, serverText } from "./lang.js";
import { errorText } from "./logText.js";
import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { lstat, mkdir, readdir, readFile, realpath, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import {
  applyDocEdits,
  assertUnlocked,
  chainMoves,
  dailyLookup,
  lockedBy,
  noteLocked,
  parseVaultSettings,
  rewriteLinks,
  sameLock,
  shiftForStamp,
  stampEdited,
  vaultLanguage,
  vaultText,
  VAULT_SETTINGS_PATH,
  workspaceOf,
  type ChildSort,
  type DailyLookup,
  type DocEdit,
  type LineRange,
  type LockRole,
  type LockStep,
  type VaultLang,
  type VaultSettings,
  type VaultText,
  type ZipSource,
} from "@keyring-notes/core";
import { foldPath } from "./access.js";
import type { VaultChange } from "./events.js";
import { GitHistory, moveTrailer, SYSTEM_AUTHOR, type Author, type CommitInfo } from "./git.js";
import { isHiddenSegment, isMarkdown, normalizeVaultPath, PathError, resolveInVault } from "./paths.js";
import { clearTmp, replaceFile } from "./replaceFile.js";

export interface TreeNode {
  name: string;
  path: string;
  type: "dir" | "file";
  children?: TreeNode[];
  /** 아래는 ScopedVault.tree 가 색인에서 붙인다(core noteTreeMeta) */
  icon?: string;
  sort?: ChildSort;
  rank?: string;
  folder?: true;
  locked?: true;
  /** 수정 시각(ms): 프런트매터 edited, 없으면 색인의 파일 시각 */
  edited?: number;
}

export interface Doc {
  path: string;
  content: string;
  hash: string;
}

/** 오류는 core와 같은 클래스(코드·끼워 넣을 값을 가진다 — core/errors.ts) */
import { ConflictError, ForbiddenError, KeyedError, NotFoundError } from "@keyring-notes/core";
export { ConflictError, ForbiddenError, KeyedError, NotFoundError };

/**
 * 사람·에이전트가 준 커밋 메시지에서 줄바꿈·탭을 뺀 제어 문자를 지운다(거부하지 않는다 — 메시지 때문에 쓰기가 실패하면
 * 안 된다). 이력을 읽는 쪽이 제어 문자로 레코드를 가르므로(git.ts 의 %x1e·%x1f) 그 글자가 메시지에 들면 이력이 깨진다
 */
export function cleanMessage(message: string): string {
  // eslint-disable-next-line no-control-regex
  return message.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

export function hashContent(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

/**
 * 일괄 쓰기의 연산 하나.
 * - write: 문서 전체를 쓴다. baseHash가 null이면 새 문서 생성.
 * - append: 문서 끝에 덧붙인다(없으면 만든다). baseHash를 주면 그 버전일 때만.
 * - edit: 있는 문서의 일부만 고친다(core applyDocEdits). baseHash가 현재 버전과 같아야 한다. 새 문서는 만들지 않는다.
 * - delete / move: baseHash가 현재 버전과 같아야 한다. 문서와 첨부(바이트 해시) 모두 된다.
 *   이동은 문서 → 문서, 첨부 → 첨부만(확장자 .md를 바꿔 종류를 바꿀 수는 없다).
 */
export type Op =
  | { op: "write"; path: string; content: string; baseHash: string | null }
  | { op: "append"; path: string; content: string; baseHash?: string | null }
  | { op: "edit"; path: string; baseHash: string; edits: DocEdit[] }
  | { op: "delete"; path: string; baseHash: string }
  | { op: "move"; from: string; to: string; baseHash: string }
  /**
   * 첨부 파일(이미지·PDF 등) 쓰기. baseHash 가 없으면 새로 만들기(이미 있으면 충돌), 있으면 같은 경로의 내용 교체 —
   * 지금 바이트 해시가 baseHash 와 같아야 한다(링크가 그대로 이어지게 경로는 바꾸지 않는다)
   */
  | { op: "put"; path: string; data: Uint8Array; baseHash?: string };

/** 권한 계층이 연산 종류별로 검사할 수 있게 넘겨주는 동작 이름. */
export type Action = "create" | "append" | "modify" | "delete";
export type Guard = (action: Action, relPath: string) => void;

export interface FilePreview {
  path: string;
  /** 바꾸기 전 내용(없던 파일이면 null). 첨부 파일은 내용 대신 null */
  before: string | null;
  after: string | null;
  beforeHash: string | null;
  afterHash: string | null;
  binary: boolean;
  /** 첨부의 바이트 수. 글은 before·after 로 안다 */
  size?: { before: number | null; after: number | null };
}

/**
 * 이동 때 링크 자동 갱신 설정. 기본은 켬(소유자 기준: 모든 경로로 해석, 가장 짧은 이름).
 * - canSee: 링크 해석에 쓸 경로(에이전트는 볼 수 있는 경로만). 고칠 문서도 이 안에서만 찾는다
 * - fullPaths: 고친 링크를 늘 전체 경로로(에이전트: 짧은 이름이 되는지로 숨김 문서가 드러나지 않게)
 * - only: 이 경로만 고친다(검토 승인 때 제안 미리보기에 보였던 문서로 제한)
 */
export interface LinkUpdateOptions {
  enabled?: boolean;
  canSee?: (rel: string) => boolean;
  fullPaths?: boolean;
  only?: Set<string>;
}

export interface BatchFile {
  path: string;
  hash: string | null;
  /** edit 로 고친 문서: 바뀐 줄 범위(저장된 내용 기준 — 수정 시각 줄까지 적은 뒤의 번호) */
  changed?: LineRange[];
}

export interface BatchResult {
  rev: string | null;
  /** 실제로 바뀐 파일과 새 해시. 삭제된 문서는 null. 찾느라 읽기만 한 문서는 넣지 않는다(숨김 경로가 새지 않게). */
  files: BatchFile[];
  /** 이동 때 링크를 고친 문서(이동한 문서 자신 포함)와 고친 링크 수 */
  linksUpdated: string[];
  linkCount: number;
  /** 새 이름을 안전하게 적을 수 없거나 고칠 권한이 없어 옛 이름의 링크가 남은 노트(읽을 수 없는 노트는 넣지 않는다) */
  linksLeft: string[];
  /** dryRun일 때: 실제로 바뀔 파일별 전후 내용 */
  preview?: FilePreview[];
}

interface Slot {
  abs: string;
  original: Buffer | null;
  /** 마크다운 내용(첨부·없는 파일은 null). 있는지는 hash로 본다 */
  content: string | null;
  hash: string | null;
  /** 새로 쓸 바이트(첨부: put·이동해 온 것). */
  bytes?: Uint8Array;
  /** edit 로 바뀐 줄 범위(지금 content 기준). 문서를 통째로 쓰면 버린다 */
  changed?: LineRange[];
}

/**
 * 폴더 경로 → 그 안의 이름(폴더가 없으면 null). 경로마다 철자를 대조하느라(Vault.spelledAsOnDisk) 같은 폴더 목록을 되풀이해 읽지 않게,
 * 한 번의 작업(일괄 쓰기 하나, 문서 여럿을 훑는 조회 하나) 안에서만 돌려 쓴다. 작업을 넘겨 들고 있지 않는다 — 그 사이 이름이
 * 바뀌면 낡은 목록으로 철자를 판정하게 된다
 */
export type Listings = Map<string, string[] | null>;

/** 잠금 판정 한 번(묶음 하나) 동안 기억하는 것 */
interface LockCache {
  listings: Listings;
  /** 폴더(절대 경로) → 접은 이름 → 실제 이름들. 파일마다 폴더의 모든 이름을 다시 접으면 한 폴더의 파일 수의 제곱이 된다 */
  folded: Map<string, Map<string, string[]>>;
  /** 노트 → 스스로 잠겼는지 */
  seen: Map<string, boolean>;
}
const lockCache = (listings: Listings = new Map()): LockCache => ({ listings, folded: new Map(), seen: new Map() });

/** 이 서버의 쓰기 하나가 남긴 것. moves 는 옛 경로 → 새 경로, gone 은 없어진 경로(옮겨 간 옛 경로도) */
export interface ChangeDetail {
  moves: ReadonlyMap<string, string>;
  gone: ReadonlySet<string>;
}
type ChangeListener = (paths: string[], detail: ChangeDetail) => Promise<void> | void;

/** 자동 저장을 한 커밋으로 묶는 최대 시간(묶음의 첫 저장부터) */
export const COALESCE_WINDOW_MS = 10 * 60 * 1000;

/** openRaw 가 이보다 큰 파일은 조각으로 읽는다 */
const STREAM_FROM = 1024 * 1024;

function appendText(current: string, addition: string): string {
  if (current.length === 0 || current.endsWith("\n")) return current + addition;
  return `${current}\n${addition}`;
}

/**
 * 볼트 파일 저장소. 권한은 모르며, 권한 검사는 ScopedVault가 guard로 넘긴다.
 * 모든 변경은 batch() 하나를 지나고, 직렬화되며, 한 번에 한 커밋으로 남는다.
 */
export class Vault {
  readonly git: GitHistory;
  private queue: Promise<unknown> = Promise.resolve();
  private realRoot = "";
  private listeners: ChangeListener[] = [];
  private watchers: ((change: VaultChange) => void)[] = [];
  /**
   * 커밋 직전에 부른다(첨부를 S3에 올리고 이력에서 빼는 등). 바뀐 경로(볼트 전체면 undefined)를 받아
   * 실제로 git에 넣을 경로를 돌려준다.
   */
  beforeCommit: ((paths: string[] | undefined) => Promise<string[] | undefined>) | null = null;

  /**
   * 자동 저장 묶기: 같은 작성자가 같은 문서 하나만 고친 직전 커밋. 이 커밋이 HEAD이고 묶음을 시작한 지
   * COALESCE_WINDOW_MS 안이면 다음 자동 저장을 이 커밋에 합친다. 다른 커밋·백업·서버 밖 변경 흡수가
   * 끼면 지운다(이미 백업·동기화로 나간 커밋은 고쳐 쓰지 않는다).
   */
  private amendable: { rev: string; path: string; email: string; since: number } | null = null;

  private async commitChanges(message: string, author: Author, paths?: string[]): Promise<string | null> {
    this.amendable = null;
    const finalPaths = this.beforeCommit ? await this.beforeCommit(paths) : paths;
    // 경로를 지정했는데 넣을 것이 하나도 없으면(모두 S3로 간 첨부) 스테이징된 것만 커밋한다
    if (paths && finalPaths && finalPaths.length === 0) return this.git.commitStaged(message, author);
    return this.git.commit(message, author, finalPaths);
  }

  /** S3에 둔 첨부를 내용 해시로 받는다(BlobStore.attach 가 건다). 휴지통이 S3 보관 첨부를 되살릴 때 쓴다 */
  blobSource: ((sha256: string) => Promise<Uint8Array | null>) | null = null;
  /** 같은 것을 메모리에 올리지 않고 파일로 받는다. 저장소에 없으면 false, 받지 못하면 던진다 */
  blobFile: ((sha256: string, file: string) => Promise<boolean>) | null = null;

  /** 서버가 만드는 파일(위키 index·log)처럼 API로 쓸 수 없는 경로인지. */
  readOnly: (rel: string) => boolean = () => false;

  constructor(readonly root: string) {
    this.git = new GitHistory(root);
  }

  private shared: { mtimeMs: number; size: number; value: VaultSettings } | null = null;

  /**
   * 모든 기기 공통 설정(볼트의 keyring-settings.md). 서버가 링크 해석·데일리 판정에 쓴다.
   * 파일이 바뀌었을 때(크기·수정 시각)만 다시 읽는다. 권한 계층을 거치지 않고 읽으므로 내용을 응답에 싣지 않는다
   * (읽는 사람에게 보이는 문서 안에서 링크를 해석하는 데만 쓴다).
   */
  sharedSettings(): VaultSettings {
    let st: { mtimeMs: number; size: number } | null = null;
    try {
      const s = statSync(path.join(this.root, VAULT_SETTINGS_PATH));
      st = s.isFile() ? { mtimeMs: s.mtimeMs, size: s.size } : null;
    } catch {
      st = null;
    }
    if (!st) return (this.shared = { mtimeMs: -1, size: -1, value: parseVaultSettings(null) }).value;
    if (this.shared && this.shared.mtimeMs === st.mtimeMs && this.shared.size === st.size) return this.shared.value;
    let text: string | null = null;
    try {
      text = readFileSync(path.join(this.root, VAULT_SETTINGS_PATH), "utf8");
    } catch {
      text = null;
    }
    this.shared = { ...st, value: parseVaultSettings(text) };
    return this.shared.value;
  }

  /** 볼트 언어를 정하지 않았을 때 쓸 언어(서버 언어 설정 또는 LANG) */
  fallbackLang: string | undefined = envLang() || undefined;

  /** 볼트 언어(볼트에 남는 글: 커밋 메시지·위키 목차·SCHEMA 템플릿) */
  language(): VaultLang {
    return vaultLanguage(this.sharedSettings(), this.fallbackLang);
  }

  text(): VaultText {
    return vaultText(this.language());
  }

  private dailyCache: { settings: VaultSettings; value: DailyLookup } | null = null;
  /** 워크스페이스 이름(볼트 루트 노드). 데일리 조회가 쓴다 */
  private rootNames: string[] = [];

  /** 워크스페이스별 데일리 설정(공통 설정 파일). 링크 해석·데일리 판정에 쓴다 */
  daily(): DailyLookup {
    const s = this.sharedSettings();
    if (this.dailyCache?.settings !== s) {
      this.rootNames = this.readRootNames();
      this.dailyCache = { settings: s, value: dailyLookup(s, () => this.rootNames, this.fallbackLang) };
    }
    return this.dailyCache.value;
  }

  /** 볼트 루트의 워크스페이스 이름(공통 설정 파일·점 이름 제외) */
  private readRootNames(): string[] {
    try {
      const out = new Set<string>();
      for (const e of readdirSync(this.root, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue;
        const ws = e.isDirectory() ? e.name : workspaceOf(e.name);
        if (ws) out.add(ws);
      }
      return [...out].sort();
    } catch {
      return [];
    }
  }

  /** 볼트 루트가 바뀌었을 수 있을 때(쓰기 뒤) 워크스페이스 목록을 다시 읽는다 */
  private refreshRoots() {
    if (this.dailyCache) this.rootNames = this.readRootNames();
  }

  /** 볼트 폴더와 이력 저장소를 준비하고, 서버 밖에서 생긴 변경을 한 커밋으로 흡수한다. */
  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    this.realRoot = await realpath(this.root);
    await clearTmp(this.root);
    await this.git.init();
    await this.exclusive(() => this.commitChanges(this.text().commit.outside, SYSTEM_AUTHOR));
  }

  /**
   * 바뀐 횟수와 최근에 바뀐 경로(null 은 볼트 전체일 수 있음). 잠금 밖에서 볼트를 읽고 판정한 쪽이 쓰기 직전에(guard 안에서)
   * changeSeq 를 대 보고, 달라졌으면 changesSince 로 그사이 바뀐 것만 다시 본다
   */
  changeSeq = 0;
  private recentChanges: (string[] | null)[] = [];

  private noteChange(paths: string[] | null) {
    this.changeSeq++;
    this.recentChanges.push(paths);
    if (this.recentChanges.length > 200) this.recentChanges.shift();
  }

  /** seq 뒤에 바뀐 경로. 기록이 모자라거나 전체가 바뀌었을 수 있으면 null */
  changesSince(seq: number): string[] | null {
    const n = this.changeSeq - seq;
    if (n === 0) return [];
    const recent = this.recentChanges.slice(-n);
    return recent.length < n || recent.includes(null) ? null : (recent as string[][]).flat();
  }

  /** 쓰기를 잠시 막고 fn을 실행한다(백업 복원처럼 볼트 전체를 바꾸는 작업). */
  maintenance<T>(fn: () => Promise<T>): Promise<T> {
    return this.exclusive(() => fn().finally(() => this.noteChange(null)));
  }

  /** 서버 밖(다른 에디터 등)에서 생긴 변경을 커밋한다. 백업 직전에 부른다. */
  absorbOutsideChanges(): Promise<string | null> {
    // 백업 직전에도 부른다: 백업에 들어간 커밋은 이후 자동 저장이 고쳐 쓰지 않게 묶음을 끊는다
    this.amendable = null;
    return this.exclusive(async () => {
      const rev = await this.commitChanges(this.text().commit.outside, SYSTEM_AUTHOR);
      if (rev && this.watchers.length > 0) this.announce({ rev, paths: await this.git.pathsOf(rev).catch(() => null), outside: true });
      return rev;
    });
  }

  /**
   * 볼트가 바뀐 것을 열린 화면에 알릴 때 듣는다(events.ts). onChange 의 일(인덱스·위키)이 끝난 뒤에 부른다.
   * 서버 밖 변경도 서버가 커밋하는 때에 알린다 — onChange 는 이 서버의 쓰기만 듣는다
   */
  onAnnounce(fn: (change: VaultChange) => void): void {
    this.watchers.push(fn);
  }

  announce(change: VaultChange): void {
    for (const fn of this.watchers) fn(change);
  }

  /** 그 경로들의 지금 디스크 내용만 커밋한다. 서버 밖에서 넣은 파일은 이력에 없어 그대로 지우면 되살릴 수 없고 커밋도 실패한다 */
  recordOutside(paths: string[]): Promise<string | null> {
    return this.exclusive(() => this.commitChanges(this.text().commit.outside, SYSTEM_AUTHOR, paths));
  }

  /** 변경이 커밋된 직후(다음 쓰기보다 먼저) 바뀐 경로 목록으로 호출된다. 인덱스 갱신용. */
  onChange(fn: ChangeListener): void {
    this.listeners.push(fn);
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /**
   * 경로 검증 + 심볼릭 링크로 볼트 밖을 가리키는 경우 차단 + 디스크의 철자 대조(spelledAsOnDisk).
   * spelled 가 false 면 디스크의 이름과 철자가 다른 경로다. 부르는 쪽은 그 경로를 「없는 경로」와 똑같이 답해야 한다(읽기는 그
   * 읽기의 없는 문서 오류, 이력은 빈 목록, 리비전은 내용 없음) — 답이 갈리면 숨김 폴더가 다른 철자로 있는지를 캐낼 수 있다
   */
  private async locate(input: string, listings?: Listings): Promise<{ rel: string; abs: string; spelled: boolean }> {
    const rel = normalizeVaultPath(input);
    const abs = resolveInVault(this.root, rel);
    // 존재하는 가장 가까운 상위까지 실제 경로를 따라가 볼트 안인지 확인한다.
    let probe = abs;
    for (;;) {
      try {
        const real = await realpath(probe);
        const r = path.relative(this.realRoot, real);
        if (r.startsWith("..") || path.isAbsolute(r)) throw new PathError("link_outside");
        break;
      } catch (e) {
        if (e instanceof PathError) throw e;
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
    }
    return { rel, abs, spelled: await this.spelledAsOnDisk(rel, listings) };
  }

  /**
   * locate 에 더해, 디스크의 철자와 다른 경로를 없는 경로 오류로 거부한다(쓰기와, 디스크에서 얻은 경로용).
   * 대소문자를 가리지 않는 볼륨에서 다른 철자로 새 파일을 만드는 것도 여기서 막힌다 — 대소문자를 가리는 볼륨이라면 따로 생겼을
   * 파일이지만 이 볼륨에는 둘을 함께 둘 수 없다
   */
  async resolve(input: string, listings?: Listings): Promise<{ rel: string; abs: string }> {
    const { rel, abs, spelled } = await this.locate(input, listings);
    if (!spelled) throw new NotFoundError(isMarkdown(rel) ? "doc_missing" : "file_missing", { path: rel });
    return { rel, abs };
  }

  /**
   * 요청 경로가 디스크의 이름과 같은 철자인지를 존재하는 가장 깊은 조상까지 본다(아직 없는 파일을 만들 때도 조상 폴더를 본다).
   * 유니코드 정규화만 다른 이름은 같은 철자로 본다 — macOS 에서 만든 볼트는 이름이 NFD 일 수 있고 요청은 대개 NFC 로 온다.
   *
   * 대소문자를 가리지 않는 볼륨(macOS APFS, Docker Desktop 이 건넨 호스트 폴더)은 `secret/x.md` 로 `Secret/x.md` 를 열어 준다.
   * 권한 규칙은 글자로 견주므로(AccessPolicy.level) 그대로 두면 다른 철자가 숨김 규칙을 비켜 가고, 쓰기는 숨김 폴더 안에
   * 파일을 만든다. 철자가 다른 경로를 없는 경로로 다루면 대소문자를 가리는 볼륨과 같은 답이 된다.
   * realpath 로 견주지 않는다: libc·볼륨에 따라 디스크의 철자가 아니라 요청한 철자를 그대로 돌려준다(Linux 의 glibc).
   * 폴더 목록의 이름과 직접 견주고, 목록에 없는 이름이 열리면 볼륨이 다른 철자의 항목으로 이어 준 것으로 본다
   */
  private async spelledAsOnDisk(rel: string, listings?: Listings): Promise<boolean> {
    let dir = this.root;
    for (const seg of rel.split("/")) {
      let names = listings?.get(dir);
      if (names === undefined) {
        try {
          names = await readdir(dir);
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "ENOTDIR") throw e;
          names = null;
        }
        listings?.set(dir, names);
      }
      // 폴더가 없다(또는 파일이다): 여기부터는 아직 없는 경로라 견줄 이름이 없다
      if (names === null) return true;
      const next = path.join(dir, seg);
      if (!names.includes(seg)) {
        const composed = seg.normalize("NFC");
        if (!names.some((n) => n.normalize("NFC") === composed)) {
          return lstat(next).then(
            () => false,
            () => true,
          );
        }
      }
      dir = next;
    }
    return true;
  }

  async tree(): Promise<TreeNode[]> {
    const walk = async (dirAbs: string, dirRel: string): Promise<TreeNode[]> => {
      const entries = await readdir(dirAbs, { withFileTypes: true });
      const nodes: TreeNode[] = [];
      for (const e of entries) {
        if (isHiddenSegment(e.name)) continue;
        const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          nodes.push({ name: e.name, path: rel, type: "dir", children: await walk(path.join(dirAbs, e.name), rel) });
        } else if (e.isFile()) {
          nodes.push({ name: e.name, path: rel, type: "file" });
        }
      }
      return nodes.sort((a, b) => (a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name, "ko")));
    };
    return walk(this.root, "");
  }

  /** 볼트의 모든 파일 경로(점 폴더 제외, 첨부 포함). */
  async allFiles(): Promise<string[]> {
    const out: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.type === "dir") walk(n.children ?? []);
        else out.push(n.path);
      }
    };
    walk(await this.tree());
    return out;
  }

  /** 볼트의 모든 마크다운 문서 경로. */
  async markdownPaths(): Promise<string[]> {
    const out: string[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (n.type === "dir") walk(n.children ?? []);
        else if (isMarkdown(n.path)) out.push(n.path);
      }
    };
    walk(await this.tree());
    return out;
  }

  private async readBuffer(abs: string): Promise<Buffer | null> {
    try {
      return await readFile(abs);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return null;
      throw e;
    }
  }

  async read(input: string, listings?: Listings): Promise<Doc> {
    const { rel, abs, spelled } = await this.locate(input, listings);
    if (!isMarkdown(rel)) throw new PathError("markdown_only");
    const buf = spelled ? await this.readBuffer(abs) : null;
    if (buf === null) throw new NotFoundError("doc_missing", { path: rel });
    return { path: rel, content: buf.toString("utf8"), hash: hashContent(buf) };
  }

  /** 첨부 파일(이미지 등) 원본 바이트. */
  async readRaw(input: string, listings?: Listings): Promise<{ path: string; data: Buffer }> {
    const { rel, abs, spelled } = await this.locate(input, listings);
    if (!spelled) throw new NotFoundError("file_missing", { path: rel });
    try {
      const st = await lstat(abs);
      if (!st.isFile()) throw new NotFoundError("file_missing", { path: rel });
      return { path: rel, data: await readFile(abs) };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError("file_missing", { path: rel });
      throw e;
    }
  }

  /** 파일을 조각으로 읽을 준비(크기·시각·읽기). 작은 파일은 바로 읽어 건네고, 큰 파일은 통째로 올리지 않는다 */
  async openRaw(input: string, listings?: Listings): Promise<{ mtime: number; data: Uint8Array | ZipSource }> {
    const { rel, abs, spelled } = await this.locate(input, listings);
    const missing = () => new NotFoundError("file_missing", { path: rel });
    if (!spelled) throw missing();
    const st = await lstat(abs).catch((e: NodeJS.ErrnoException) => {
      throw e.code === "ENOENT" || e.code === "ENOTDIR" ? missing() : e;
    });
    if (!st.isFile()) throw missing();
    if (st.size <= STREAM_FROM) {
      const data = await this.readBuffer(abs);
      if (data === null) throw missing();
      return { mtime: st.mtimeMs, data };
    }
    return { mtime: st.mtimeMs, data: { size: st.size, read: () => createReadStream(abs, { highWaterMark: 256 * 1024 }) } };
  }

  /**
   * 이 경로의 쓰기를 막을 수 있는 잠긴 노트(디스크의 지금 내용): 상위 노드의 노트와 그 노트 자신, below 면 그 노드 아래의 노트도.
   * 상위는 대소문자·정규화만 다른 이름을 모두 따라간다 — 폴더와 노드 노트의 철자가 서로 다를 수 있다.
   * 색인을 쓰지 않고 파일을 읽는다: 서버 밖에서 방금 잠근 노트를 색인은 모른다
   */
  private async lockedAround(rel: string, below: boolean, { listings, folded, seen }: LockCache): Promise<string[]> {
    const out = new Set<string>();
    const check = async (note: string) => {
      let on = seen.get(note);
      if (on === undefined) {
        const buf = await this.readBuffer(path.join(this.root, note));
        seen.set(note, (on = buf !== null && noteLocked(note, buf.toString("utf8"))));
      }
      if (on) out.add(note);
    };
    const named = async (dir: string, name: string): Promise<string[]> => {
      const abs = path.join(this.root, dir);
      let table = folded.get(abs);
      if (!table) {
        let names = listings.get(abs);
        if (names === undefined) listings.set(abs, (names = await readdir(abs).catch(() => null)));
        table = new Map();
        for (const n of names ?? []) {
          const key = foldPath(n);
          const same = table.get(key);
          if (same) same.push(n);
          else table.set(key, [n]);
        }
        folded.set(abs, table);
      }
      return (table.get(name) ?? []).map((n) => (dir ? `${dir}/${n}` : n));
    };
    const segs = foldPath(rel).split("/");
    let dirs = [""];
    for (const [i, seg] of segs.entries()) {
      const next: string[] = [];
      for (const dir of dirs) {
        for (const note of await named(dir, i < segs.length - 1 ? `${seg}.md` : seg)) if (isMarkdown(note)) await check(note);
        next.push(...(await named(dir, seg)));
      }
      dirs = next;
    }
    if (below && isMarkdown(rel)) {
      const node = rel.slice(0, -3);
      const walk = async (dir: string) => {
        for (const e of await readdir(path.join(this.root, dir), { withFileTypes: true }).catch(() => [])) {
          if (isHiddenSegment(e.name)) continue;
          const child = `${dir}/${e.name}`;
          // 심볼릭 링크는 따라가지 않는다(tree 와 같다)
          if (e.isDirectory()) await walk(child);
          else if (e.isFile() && isMarkdown(e.name)) await check(child);
        }
      };
      await walk(node);
    }
    return [...out];
  }

  /**
   * 잠긴 노트를 바꾸는 연산이면 거부한다(core assertUnlocked). 판정은 이 묶음이 시작되기 전의 디스크로 한다.
   * 경로가 볼트 안의 다른 파일을 가리키는 심볼릭 링크를 지나면 실제 파일의 잠금도 본다
   */
  private async checkLock(step: LockStep, role: LockRole, cache: LockCache): Promise<void> {
    if (role === "device") return;
    assertUnlocked(step, await this.lockedAround(step.path, step.leaves === true, cache), role);
    // 아직 없는 파일이면 있는 가장 가까운 상위까지 실제 경로를 따라간다
    let real: string | null = null;
    for (let at = step.path, rest = ""; real === null && at !== "."; rest = path.posix.join(path.posix.basename(at), rest), at = path.posix.dirname(at)) {
      real = await realpath(path.join(this.root, at)).then(
        (r) => path.join(r, rest),
        () => null,
      );
    }
    const target = real === null ? step.path : path.relative(this.realRoot, real).split(path.sep).join("/");
    if (foldPath(target) === foldPath(step.path)) return;
    if ((await this.lockedAround(target, false, cache)).length) throw new ForbiddenError("locked", { path: step.path });
  }

  /** 그 가운데 잠겨서 지울 수 없는 경로. batch 와 같은 판정을 지금 디스크로 한다 */
  async lockedAmong(paths: string[]): Promise<Set<string>> {
    const cache = lockCache();
    const out = new Set<string>();
    for (const p of paths) {
      try {
        await this.checkLock({ path: p, leaves: true }, "agent", cache);
      } catch (e) {
        if (!(e instanceof ForbiddenError)) throw e;
        out.add(p);
      }
    }
    return out;
  }

  /**
   * 여러 연산을 하나의 커밋으로 적용한다. 하나라도 실패하면(충돌, 권한, 파일 오류, 커밋 오류)
   * 아무것도 바뀌지 않는다. 연산은 앞 연산의 결과 위에서 차례로 검사된다.
   * lock: 누구의 쓰기인가(잠긴 노트의 판정, checkLock). 주지 않으면 가장 엄한 에이전트로 본다.
   * nodes: 통째로 옮기거나 지우는 노드(노트가 없거나 부르는 이에게 보이지 않는 하위가 잠겨 있어도 거부하게)
   */
  async batch(
    ops: Op[],
    author: Author,
    opts: {
      message?: string;
      guard?: Guard;
      dryRun?: boolean;
      links?: LinkUpdateOptions;
      coalesce?: boolean;
      edited?: string;
      lock?: LockRole;
      nodes?: string[];
      /** 쓰기 직전에(잠금 안에서) 이 묶음이 바꿀 것을 모두 보고 정한다. 던지면 아무것도 쓰지 않는다 */
      check?: (changes: FilePreview[]) => void;
    } = {},
  ): Promise<BatchResult> {
    if (ops.length === 0) throw new PathError("ops_empty");
    // 편집은 하나하나 문서를 다시 훑으므로 연산 하나가 아니라 편집 수로 센다
    if (ops.reduce((n, op) => n + (op.op === "edit" ? op.edits.length : 1), 0) > 500) throw new PathError("ops_too_many", { max: 500 });
    const guard = opts.guard ?? (() => undefined);

    const resolved = new Map<string, string>();
    const resolvedAbs = new Map<string, string>();
    const listings: Listings = new Map();
    /** kind: md(문서만), bin(첨부만), any(이동·삭제: 둘 다) */
    const want = async (p: string, kind: "md" | "bin" | "any" = "md") => {
      const { rel, abs } = await this.resolve(p, listings);
      if (kind === "md" && !isMarkdown(rel)) throw new PathError("markdown_only_change", { path: rel });
      if (kind === "bin" && isMarkdown(rel)) throw new PathError("markdown_no_put", { path: rel });
      if (this.readOnly(rel)) throw new PathError("generated_readonly", { path: rel });
      resolved.set(p, rel);
      resolvedAbs.set(rel, abs);
    };
    return this.exclusive(async () => {
      // 경로 검증도 잠금 안에서 한다. 철자 대조(spelledAsOnDisk)는 디스크의 지금 이름을 보므로, 잠금 밖에서 하면 검증과 적용
      // 사이에 앞선 쓰기가 다른 철자의 폴더를 만들 수 있다 — `Secret/` 이 막 생겼는데 `secret/new.md` 가 그 안에 써진다
      for (const op of ops) {
        if (op.op === "move") {
          await want(op.from, "any");
          await want(op.to, "any");
          if (isMarkdown(op.from) !== isMarkdown(op.to)) throw new PathError("move_kind_path", { from: op.from, to: op.to });
        } else if (op.op === "put") {
          if (!(op.data instanceof Uint8Array)) throw new PathError("field_required", { field: "data" });
          await want(op.path, "bin");
        } else if (op.op === "delete") {
          await want(op.path, "any");
        } else if (op.op === "edit") {
          await want(op.path);
        } else {
          if (typeof op.content !== "string") throw new PathError("field_required", { field: "content" });
          await want(op.path);
        }
      }

      const slots = new Map<string, Slot>();
      const slot = async (rel: string): Promise<Slot> => {
        let s = slots.get(rel);
        if (!s) {
          const abs = resolvedAbs.get(rel)!;
          const original = await this.readBuffer(abs);
          s = {
            abs,
            original,
            content: original === null || !isMarkdown(rel) ? null : original.toString("utf8"),
            hash: original === null ? null : hashContent(original),
          };
          slots.set(rel, s);
        }
        return s;
      };
      const set = (s: Slot, content: string | null, changed?: LineRange[]) => {
        s.content = content;
        s.changed = changed;
        s.bytes = undefined;
        s.hash = content === null ? null : hashContent(content);
      };

      // 1) 계획: 가상의 상태 위에서 모든 연산을 검사한다. 디스크는 아직 그대로다.
      // 연산마다 종류와 커밋 메시지 줄(볼트 언어). 자동 저장 묶기는 종류로 판단한다(메시지 글로 판단하지 않는다)
      const T = this.text().commit;
      const locks = lockCache(listings);
      const lock = (step: LockStep) => this.checkLock(step, opts.lock ?? "agent", locks);
      const textOf = (s: Slot, after: string) => ({ original: s.original?.toString("utf8") ?? null, before: s.content, after });
      for (const node of opts.nodes ?? []) await lock({ path: `${node}.md`, leaves: true });
      const verbs: { kind: "create" | "modify" | "append" | "delete" | "move" | "attach"; text: string }[] = [];
      const moveList: [string, string][] = [];
      for (const op of ops) {
        if (op.op === "move") {
          const from = resolved.get(op.from)!;
          const to = resolved.get(op.to)!;
          const a = await slot(from);
          const b = await slot(to);
          if (a.hash === null) throw new NotFoundError(isMarkdown(from) ? "doc_missing" : "file_missing", { path: from });
          guard("delete", from);
          guard("create", to);
          await lock({ path: from, leaves: true });
          await lock({ path: to });
          if (a.hash !== op.baseHash) throw new ConflictError(a.hash, "conflict_path", { path: from });
          if (from === to) continue;
          if (b.hash !== null) throw new ConflictError(b.hash, "file_exists", { path: to });
          if (isMarkdown(from)) set(b, a.content, a.changed);
          else {
            // 첨부는 바이트를 그대로 옮긴다(S3 보관 첨부도 볼트에는 파일이 있다)
            b.bytes = a.bytes ?? a.original!;
            b.hash = a.hash;
          }
          set(a, null);
          moveList.push([from, to]);
          verbs.push({ kind: "move", text: T.move(from, to) });
          continue;
        }
        const rel = resolved.get(op.path)!;
        const s = await slot(rel);
        if (op.op === "put") {
          if (op.baseHash === undefined) {
            guard("create", rel);
            await lock({ path: rel });
            if (s.hash !== null) throw new ConflictError(s.hash, "file_exists", { path: rel });
          } else {
            if (s.hash === null) throw new NotFoundError("file_missing", { path: rel });
            guard("modify", rel);
            await lock({ path: rel });
            if (s.hash !== op.baseHash) throw new ConflictError(s.hash, "conflict_path", { path: rel });
          }
          s.bytes = op.data;
          s.hash = hashContent(Buffer.from(op.data));
          verbs.push({ kind: "attach", text: op.baseHash === undefined ? T.attach(rel) : T.replaceAttachment(rel) });
          continue;
        }
        if (op.op === "write") {
          const action: Action = s.content === null ? "create" : op.content.startsWith(s.content) ? "append" : "modify";
          guard(action, rel);
          await lock({ path: rel, text: textOf(s, op.content) });
          if (s.hash !== op.baseHash) {
            throw new ConflictError(s.hash, s.hash === null ? "conflict_gone_path" : "conflict_path", { path: rel });
          }
          verbs.push(s.content === null ? { kind: "create", text: T.create(rel) } : { kind: "modify", text: T.modify(rel) });
          set(s, op.content);
        } else if (op.op === "append") {
          guard(s.content === null ? "create" : "append", rel);
          const next = s.content === null ? op.content : appendText(s.content, op.content);
          await lock({ path: rel, text: textOf(s, next) });
          if (op.baseHash !== undefined && s.hash !== op.baseHash) throw new ConflictError(s.hash, "conflict_path", { path: rel });
          verbs.push(s.content === null ? { kind: "create", text: T.create(rel) } : { kind: "append", text: T.append(rel) });
          set(s, next, s.changed);
        } else if (op.op === "edit") {
          // 중간에 넣는 것도 수정이라 결과가 덧붙이기와 같아도 modify 다
          guard("modify", rel);
          if (s.content === null) throw new NotFoundError("doc_missing", { path: rel });
          // 잠긴 노트면 충돌보다 먼저 알린다(다시 읽고 또 시도하지 않게). 고친 결과가 locked 를 건드리는지는 아래에서 본다
          await lock({ path: rel, text: textOf(s, s.content) });
          if (s.hash !== op.baseHash) throw new ConflictError(s.hash, "conflict_path", { path: rel });
          const r = applyDocEdits(s.content, op.edits, { path: rel, prior: s.changed });
          await lock({ path: rel, text: textOf(s, r.content) });
          verbs.push({ kind: "modify", text: T.modify(rel) });
          set(s, r.content, r.changed);
        } else {
          if (s.hash === null) throw new NotFoundError(isMarkdown(rel) ? "doc_missing" : "file_missing", { path: rel });
          guard("delete", rel);
          await lock({ path: rel, leaves: true });
          if (s.hash !== op.baseHash) throw new ConflictError(s.hash, "conflict_path", { path: rel });
          verbs.push({ kind: "delete", text: T.delete(rel) });
          set(s, null);
        }
      }

      // 1-1) 이 일괄 쓰기가 남길 파일들 사이에 대소문자만 다른 철자(폴더 포함)가 함께 있으면 거부한다. 철자 대조는 디스크에 이미
      // 있는 이름만 보므로 한 batch 가 `New/x.md` 와 `new/y.md` 를 함께 만드는 것은 지나간다 — 대소문자를 가리지 않는 볼륨에서는
      // 둘이 한 폴더에 써지고 `new/y.md` 는 그 철자로 이력에 들어가지 못한다. 지워지는 쪽은 보지 않는다(대소문자만 바꾸는 이동)
      const spellings = new Map<string, string>();
      for (const [rel, s] of slots) {
        if (s.hash === null) continue;
        const segs = rel.normalize("NFC").split("/");
        for (let depth = 1; depth <= segs.length; depth++) {
          const spelling = segs.slice(0, depth).join("/");
          const folded = foldPath(spelling);
          const seen = spellings.get(folded);
          if (seen === undefined) spellings.set(folded, spelling);
          else if (seen !== spelling) throw new ConflictError(null, "file_exists", { path: rel });
        }
      }

      // 1-2) 이동한 문서를 가리키던 링크를 고친다(모든 연산을 적용한 가상 상태 위에서)
      const linksUpdated: string[] = [];
      let linkCount = 0;
      const linksLeft: string[] = [];
      const relinkListings: Listings = new Map();
      const moves = chainMoves(moveList);
      if (moves.size > 0 && opts.links?.enabled !== false) {
        const canSee = opts.links?.canSee ?? (() => true);
        const before = (await this.allFiles()).filter(canSee);
        const after = new Set(before);
        for (const [rel, s] of slots) {
          if (s.hash === null) after.delete(rel);
          else if (canSee(rel)) after.add(rel);
        }
        const ctx = { moves, before, after: [...after], fullPaths: opts.links?.fullPaths, daily: this.daily() };
        const origin = new Map([...moves].map(([from, to]) => [to, from]));
        // 잠긴 노트에는 허용한 글자만 적는다. 거부하는 판정(checkLock)과 달리 이 묶음이 끝난 뒤의 상태로 본다
        // 링크를 고친 노트도 slots 에 들어가므로 이 묶음이 바꾼 노트를 지금 붙잡아 둔다 — 안 그러면 상위의 링크가 먼저 고쳐진 하위를
        // 잠그지 않은 것으로 본다
        const given = new Set(slots.keys());
        const inBatch = [...slots].filter(([rel, s]) => s.content !== null && noteLocked(rel, s.content)).map(([rel]) => rel);
        const lockedAfter = async (rel: string) =>
          lockedBy(rel, [...(await this.lockedAround(rel, false, locks)).filter((note) => !given.has(note)), ...inBatch]) !== null;
        for (const rel of [...after].sort()) {
          if (!isMarkdown(rel) || this.readOnly(rel)) continue;
          if (opts.links?.only && !opts.links.only.has(rel)) continue;
          const existing = slots.get(rel);
          const content = existing ? existing.content : ((await this.readBuffer(path.join(this.root, rel)))?.toString("utf8") ?? null);
          if (content === null) continue;
          let r = rewriteLinks(content, origin.get(rel) ?? rel, rel, ctx);
          if (r && (await lockedAfter(rel))) r = rewriteLinks(content, origin.get(rel) ?? rel, rel, ctx, true);
          if (!r) continue;
          // 이동 대상 문서는 이미 create 검사를 받았다. 나머지는 고칠 권한이 없으면 두고 알린다(볼 수 없는 문서는 after 에 없다)
          if (!origin.has(rel)) {
            try {
              guard("modify", rel);
            } catch {
              linksLeft.push(rel);
              continue;
            }
          }
          // rewriteLinks 는 링크의 대상만 바꾼다. 그래도 잠금이 달라졌으면 이 노트는 고치지 않는다
          const same = sameLock(content, r.content);
          if (r.left || !same) linksLeft.push(rel);
          if (!r.count || !same) continue;
          if (!existing) resolvedAbs.set(rel, (await this.resolve(rel, relinkListings)).abs);
          const target = await slot(rel);
          // 링크 고치기는 줄 안에서만 일어나 줄 번호가 그대로다
          set(target, r.content, target.changed);
          linksUpdated.push(rel);
          linkCount += r.count;
        }
      }

      // 1-3) 수정 시각: 내용이 바뀌었거나 새 경로로 옮겨 온 노트마다 edited 를 적는다(링크를 고친 노트 포함).
      // 부르는 쪽(ScopedVault)이 기기 토큰의 쓰기에는 넘기지 않는다 — 기기의 로컬 볼트가 이미 적은 내용이다
      if (opts.edited) {
        for (const [rel, s] of slots) {
          if (s.content === null || s.bytes !== undefined || !isMarkdown(rel)) continue;
          if (s.original !== null && hashContent(s.original) === s.hash) continue;
          const stamped = stampEdited(rel, s.content, opts.edited);
          if (stamped !== s.content) set(s, stamped, s.changed && shiftForStamp(s.changed, s.content, stamped));
        }
      }

      const changed = [...slots.entries()].filter(([, s]) => {
        const before = s.original === null ? null : hashContent(s.original);
        return before !== s.hash;
      });
      const files: BatchFile[] = changed.map(([p, s]) => ({ path: p, hash: s.hash, ...(s.changed ? { changed: s.changed } : {}) }));
      const preview = () =>
        changed.map(([rel, s]): FilePreview => {
          const binary = s.bytes !== undefined || !isMarkdown(rel);
          return {
            path: rel,
            before: binary || s.original === null ? null : s.original.toString("utf8"),
            after: binary ? null : s.content,
            beforeHash: s.original === null ? null : hashContent(s.original),
            afterHash: s.hash,
            binary,
            ...(binary ? { size: { before: s.original?.length ?? null, after: s.hash === null ? null : (s.bytes?.length ?? null) } } : {}),
          };
        });
      opts.check?.(preview());
      // 검사만 하고 디스크는 그대로 둔다(변경 검토 대기열용)
      if (opts.dryRun) return { rev: null, files, preview: preview(), linksUpdated, linkCount, linksLeft };
      if (changed.length === 0) return { rev: null, files, linksUpdated, linkCount, linksLeft };

      // 2) 적용: 실패하면 원래 바이트로 되돌린다.
      const written: [string, Slot][] = [];
      try {
        // 지우기는 모두 쓴 뒤다. 먼저 지우고 꺼지면 옮기던 노트가 사라진 것으로 커밋된다. 파일과 폴더의 자리가
        // 바뀌는 것만 먼저 지운다: 지울 파일의 이름으로 폴더가 생기거나, 지울 파일이 든 폴더의 이름으로 파일이 생긴다
        const puts = changed.filter(([, s]) => s.hash !== null);
        const gone = changed.filter(([, s]) => s.hash === null);
        const foldersOf = (rel: string) => rel.split("/").map((_, i, parts) => parts.slice(0, i).join("/"));
        const newFiles = new Set(puts.map(([rel]) => rel));
        const folders = new Set(puts.flatMap(([rel]) => foldersOf(rel)));
        const inWay = ([rel]: [string, Slot]) => folders.has(rel) || foldersOf(rel).some((f) => newFiles.has(f));
        for (const [rel, s] of [...gone.filter(inWay), ...puts, ...gone.filter((g) => !inWay(g))]) {
          written.push([rel, s]);
          if (s.bytes) {
            await mkdir(path.dirname(s.abs), { recursive: true });
            await replaceFile(this.root, s.abs, s.bytes);
          } else if (s.hash === null) {
            await rm(s.abs, { force: true });
            await this.pruneEmptyDirs(path.dirname(s.abs));
          } else {
            await mkdir(path.dirname(s.abs), { recursive: true });
            await replaceFile(this.root, s.abs, s.content ?? "");
          }
        }
        // 제목은 연산만으로 정한다(볼트 언어). 링크 갱신은 본문에. 숨김 경로 가리기는 메시지가 아니라
        // 커밋의 변경 목록으로 한다(ScopedVault.history) — 메시지가 어떤 언어여도 안전하게
        const message = cleanMessage(opts.message ?? "").trim() || (verbs.length === 1 ? verbs[0].text : T.batch(verbs.length));
        const lines = [
          ...(verbs.length > 1 || opts.message ? verbs.map((v) => v.text) : []),
          ...linksUpdated.filter((p) => !moves.has(p) && ![...moves.values()].includes(p)).map((p) => T.linkUpdate(p)),
        ];
        // 끝 문단은 이동 트레일러(휴지통이 이동과 삭제를 가른다 — git.ts moveTrailer). 제목 줄이 아니라 이력 화면에는 안 보인다
        const body = [message, ...(lines.length > 0 ? [lines.join("\n")] : []), moveTrailer(moveList)].join("\n\n");
        const rev = await this.commitOrAmend(body, author, changed, verbs, opts.coalesce === true && !opts.message);
        this.noteChange(changed.map(([rel]) => rel));
        if (changed.some(([rel]) => !rel.includes("/"))) this.refreshRoots();
        const detail = { moves, gone: new Set(changed.filter(([, s]) => s.hash === null).map(([rel]) => rel)) };
        for (const fn of this.listeners) {
          try {
            await fn(
              changed.map(([rel]) => rel),
              detail,
            );
          } catch (err) {
            console.error(serverText("server.log.change_listener_failed"), errorText(err));
          }
        }
        this.announce({ rev, paths: changed.map(([rel]) => rel) });
        return { rev, files, linksUpdated, linkCount, linksLeft };
      } catch (e) {
        for (const [, s] of written.reverse()) {
          try {
            if (s.original === null) await rm(s.abs, { force: true });
            else {
              await mkdir(path.dirname(s.abs), { recursive: true });
              await replaceFile(this.root, s.abs, s.original);
            }
          } catch (restoreErr) {
            console.error(serverText("server.log.batch_restore_failed"), errorText(restoreErr));
          }
        }
        await this.git.unstage(changed.map(([rel]) => rel)).catch(() => undefined);
        throw e;
      }
    });
  }

  /**
   * 커밋한다. coalesce(자동 저장)이고 문서 하나만 쓰기·만들기였으면, 직전 묶음 커밋에 합치거나 새 묶음을 시작한다.
   */
  private async commitOrAmend(body: string, author: Author, changed: [string, Slot][], verbs: { kind: string }[], coalesce: boolean): Promise<string | null> {
    const paths = changed.map(([rel]) => rel);
    const single =
      coalesce &&
      changed.length === 1 &&
      verbs.length === 1 &&
      (verbs[0].kind === "modify" || verbs[0].kind === "create") &&
      changed[0][1].bytes === undefined &&
      changed[0][1].content !== null;
    if (!single) return this.commitChanges(body, author, paths);
    const rel = paths[0];
    const a = this.amendable;
    if (a && a.path === rel && a.email === author.email && Date.now() - a.since < COALESCE_WINDOW_MS && (await this.git.head()) === a.rev) {
      const finalPaths = this.beforeCommit ? await this.beforeCommit(paths) : paths;
      const rev = finalPaths && finalPaths.length === 0 ? null : await this.git.amend(author, finalPaths ?? paths);
      this.amendable = rev ? { ...a, rev } : a;
      return rev ?? a.rev;
    }
    const rev = await this.commitChanges(body, author, paths);
    if (rev) this.amendable = { rev, path: rel, email: author.email, since: Date.now() };
    return rev;
  }

  /** 삭제로 비게 된 상위 폴더를 볼트 루트 직전까지 정리한다. */
  private async pruneEmptyDirs(dirAbs: string): Promise<void> {
    let dir = dirAbs;
    while (path.relative(this.root, dir) && !path.relative(this.root, dir).startsWith("..")) {
      try {
        await rmdir(dir);
      } catch {
        return;
      }
      dir = path.dirname(dir);
    }
  }

  /** 지금 없는 문서가 옮겨 간 자리. 옮긴 것이 아니거나(지움) 그 자리에도 없으면 null */
  async movedTo(input: string): Promise<string | null> {
    const { rel, spelled } = await this.locate(input);
    const to = spelled ? await this.git.movedTo(rel) : null;
    if (to === null) return null;
    const dest = await this.locate(to);
    return dest.spelled && (await this.readBuffer(dest.abs)) !== null ? to : null;
  }

  async history(input: string): Promise<CommitInfo[]> {
    const { rel, spelled } = await this.locate(input);
    return spelled ? this.git.log(rel) : [];
  }

  /** 이력과 커밋마다 바뀐 경로(GitHistory.logWithChanges). history 와 같은 경로 검사를 거친다 */
  async historyWithChanges(input: string): Promise<(CommitInfo & { files: string[] })[]> {
    const { rel, spelled } = await this.locate(input);
    return spelled ? this.git.logWithChanges(rel) : [];
  }

  async revision(input: string, rev: string): Promise<{ path: string; rev: string; content: string | null }> {
    const { rel, spelled } = await this.locate(input);
    // 철자가 다른 경로도 리비전 검사(rev_invalid)는 없는 경로와 똑같이 받는다
    const content = await this.git.show(rev, rel);
    return { path: rel, rev, content: spelled ? content : null };
  }

  /** rev 가 바꾸기 바로 앞의 내용(GitHistory.previous) */
  async previousRevision(input: string, rev: string): Promise<{ path: string; content: string | null }> {
    const { rel, spelled } = await this.locate(input);
    if (!spelled) throw new NotFoundError("rev_missing", { rev });
    return this.git.previous(rev, rel);
  }
}
