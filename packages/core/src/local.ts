import { propertyStats, type PropertyStat } from "./frontmatter.js";
import { followNotes, type Trail, type TrailStart } from "./noteTrail.js";
import { editedStamp, sameExceptEdited, stampEdited, withoutEdited } from "./edited.js";
import { withoutRank } from "./childSort.js";
import { mentionNames, unlinkedMentions, type Mention } from "./mentions.js";
import { lintVault, linkGraph, type GraphData, type LintReport } from "./analysis.js";
import { linkingDocs, rewriteLinks, type LinkRewriteContext } from "./links.js";
import { ConflictError, ForbiddenError, NotFoundError, PathError } from "./errors.js";
import { fromUtf8, sha256Hex, utf8 } from "./hash.js";
import { analyze, anchorExists, parseFrontmatter, resolveLink, setTaskState, sourceRefs } from "./markdown.js";
import { assertUnlocked, lockedBy, noteLocked, sameLock, type LockStep } from "./noteLock.js";
import { foldPath, isMarkdown, normalizeFolder, normalizeVaultPath } from "./paths.js";
import { hasAllTags, parseSearchQuery, searchHit } from "./search.js";
import type { CommitInfo, DocMeta, LinkRow, SearchHit, TaskRow, TreeNode } from "./types.js";
import { parseWidget, runWidget, type WidgetResult } from "./widget.js";
import { generatedKind, generatedPaths, isTopicName, renderWikiIndex, renderWikiLog, schemaTemplate, schemaTopic, topicCandidate } from "./wiki.js";
import { dailyLookup, isVaultSettingsPath, parseVaultSettings, vaultLanguage, VAULT_SETTINGS_PATH, type VaultSettings } from "./settings.js";
import type { DailyLookup } from "./daily.js";
import { nodeExportPaths } from "./nodeExport.js";
import { moveNodePath, nodeFiles, noteTreeMeta, parentNode, workspaceOf } from "./nodes.js";
import { vaultText, type VaultText } from "./vaultText.js";
import {
  AttachmentUse,
  isCleanupCandidate,
  isTextAttachment,
  sameAttachment,
  sortUnused,
  type UnreadableFile,
  type UnusedAttachment,
  type UnusedDeleteResult,
  type UnusedReport,
} from "./unusedAttachments.js";
import { inTrashScope, restoreTargets, trashHead, trashKey, trashOrder, TRASH_PAGE, type TrashItem, type TrashPage } from "./trash.js";
import type { ZipEntry } from "./zip.js";

export interface FileEntry {
  /** 볼트 상대 경로("/" 구분) */
  path: string;
  size: number;
  /** 수정 시각(ms). 저장소가 모르면 -1(트리에 시각을 싣지 않는다) */
  mtime: number;
}

/**
 * 기기의 파일 저장소(데스크톱·모바일은 실제 폴더, 브라우저는 IndexedDB, 시험은 메모리).
 * list()에는 점으로 시작하는 폴더·파일을 넣지 않는다. 앱 메타데이터(이력·동기화 기준점)는
 * 볼트 안 `.keyring-app/` 아래 이름으로 따로 읽고 쓴다.
 */
export interface FileStore {
  list(): Promise<FileEntry[]>;
  read(path: string): Promise<Uint8Array | null>;
  /** 상위 폴더가 없으면 만든다. 쓴 뒤의 크기·시각을 돌려준다. */
  write(path: string, data: Uint8Array): Promise<FileEntry>;
  remove(path: string): Promise<void>;
  readMeta(name: string): Promise<string | null>;
  writeMeta(name: string, text: string): Promise<void>;
  appendMeta(name: string, text: string): Promise<void>;
  /** 첨부(이미지 등)를 화면에 띄울 URL. 못 만들면 null(앱이 바이트를 읽어 blob URL을 만든다). */
  fileUrl?(path: string): string | null;
}

export interface LocalDoc {
  path: string;
  content: string;
  hash: string;
  /** 앱이 만드는 문서(위키 index·log). 고칠 수 없다. */
  generated?: true;
}

export interface JournalFile {
  /** A 추가, M 수정, D 삭제, R 이동 */
  status: "A" | "M" | "D" | "R";
  path: string;
  from?: string;
  /** 이 변경 뒤 내용의 해시(삭제면 null). 내용은 objects/<해시>에 있다. */
  hash: string | null;
  /**
   * 수정 시각(edited) 줄을 뺀 내용의 해시 — 내용에 edited 가 있을 때만. 휴지통이 지우기와 만들기를 이동으로 짝지을 때
   * 쓴다(다른 기기·서버의 이름 바꾸기는 새 시각이 적혀 와서 내용 해시가 다르다). 없는 옛 기록은 hash 로 짝짓는다
   */
  body?: string;
}

/** 이 기기의 변경 기록 한 건(서버의 커밋에 해당). */
export interface JournalEntry {
  id: string;
  date: string;
  author: string;
  message: string;
  files: JournalFile[];
  /** 이 기록과 함께 지운 첨부(노드 삭제). 첨부는 내용을 남기지 않으므로 휴지통은 「되살릴 수 없음」으로 센다 */
  attachments?: string[];
  /** 기록이 없던 노트의 지금 내용을 처음 적은 것이다. 새로 만든 것이 아니다 */
  baseline?: true;
  /** 이 앞에 적지 못했거나 읽지 못한 기록이 둘 이상일 수 있다. 노트를 이 너머로 따라가지 않는다(noteTrail.ts) */
  gap?: true;
  /** 볼트를 열 때 없어진 것을 안 노트. 꺼져 있는 동안 사라졌거나 옮기다 꺼졌다. 사람이 지운 것이 아니라 휴지통에는 두지 않는다 */
  vanished?: string[];
}

export type ChangeSource = "local" | "sync" | "external";

interface Entry extends FileEntry {
  md: boolean;
  /** 마크다운은 늘, 첨부는 처음 필요할 때 계산 */
  hash: string | null;
  content?: string;
  meta?: DocMeta;
  links?: LinkRow[];
  tasks?: TaskRow[];
}

const JOURNAL = "journal.jsonl";
const objectName = (hash: string) => `objects/${hash.slice(0, 2)}/${hash}`;

/** 앱 밖 변경·동기화 기록의 작성자(이름이라 볼트 언어와 상관없이 고정) */
export const EXTERNAL_AUTHOR = "external";
export const SYNC_AUTHOR = "sync";

let idSeq = 0;
/** 빈 내용의 해시(sha256 of "") */
const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function newId(now: number): string {
  // 시각 순으로 정렬되는 id
  idSeq = (idSeq + 1) % 1296;
  return `${now.toString(36).padStart(9, "0")}${idSeq.toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 6)}`;
}

/** 줄 단위 검색 점수: 제목·경로에 있으면 크게, 본문은 나온 횟수(상한). */
function score(terms: string[], title: string, path: string, body: string): number {
  let s = 0;
  for (const t of terms) {
    if (title.includes(t)) s += 10;
    if (path.includes(t)) s += 5;
    let n = 0;
    for (let i = body.indexOf(t); i >= 0 && n < 20; i = body.indexOf(t, i + t.length)) n++;
    s += n;
  }
  return s;
}

/** 이 경로들의 상위 노드마다 그 노트 */
function nodeNotesAbove(paths: string[]): Set<string> {
  const out = new Set<string>();
  for (const p of paths) for (let i = p.lastIndexOf("/"); i > 0; i = p.lastIndexOf("/", i - 1)) out.add(`${p.slice(0, i)}.md`);
  return out;
}

/**
 * 로컬 우선 볼트: 기기의 마크다운 파일이 원본이고, 서버 없이 읽기·쓰기·검색·위젯·이력이 모두 된다.
 * 색인은 메모리에 두고(열 때 전체를 읽는다), 쓰기는 서버처럼 baseHash가 맞을 때만 한다.
 * 모든 변경은 한 줄로 직렬화되며 변경 기록(journal)과 내용 스냅샷(objects)을 남긴다.
 */
export class LocalVault {
  private files = new Map<string, Entry>();
  private journal: JournalEntry[] = [];
  /** 기록 파일의 글자 수. 다르면 같은 폴더를 연 다른 창이 덧붙인 것이다 */
  private journalSize = 0;
  /** 다음에 적을 기록에 gap 을 단다 */
  private gap = false;
  /** 경로별 마지막 기록 해시(기록이 없으면 키 없음) */
  private lastHash = new Map<string, string | null>();
  private knownObjects = new Set<string>();
  private topicSet = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private listeners: ((paths: string[], source: ChangeSource) => void)[] = [];
  private opened = false;
  /** 앱이 떠 있는 동안 밖에서 들어온 첨부와 그때 시각. 복사해 넣은 파일은 옛 수정 시각을 그대로 갖고 온다 */
  private arrived = new Map<string, number>();
  author: string;

  constructor(
    readonly store: FileStore,
    opts: { author?: string } = {},
  ) {
    this.author = opts.author ?? "나";
  }

  /** 기록을 읽고 볼트 전체를 색인한다. 앱이 꺼져 있는 동안 바뀐 파일은 "외부 변경"으로 기록한다. */
  async open(): Promise<void> {
    await this.exclusive(async () => {
      const { entries, size, gap } = await this.readJournal();
      for (const e of entries) this.remember(e);
      const had = [...this.lastHash].flatMap(([p, hash]) => (hash === null ? [] : [p]));
      this.journalSize = size;
      this.gap = gap;
      await this.scan();
      const vanished = had.filter((p) => !this.files.has(p) && !this.isGenerated(p) && this.lastHash.get(p) !== null);
      if (vanished.length > 0)
        await this.append({ id: newId(Date.now()), date: new Date().toISOString(), author: EXTERNAL_AUTHOR, message: "", files: [], vanished });
      this.opened = true;
    });
  }

  private async readJournal(): Promise<{ entries: JournalEntry[]; size: number; gap: boolean }> {
    const raw = (await this.store.readMeta(JOURNAL)) ?? "";
    const entries: JournalEntry[] = [];
    let broken = 0;
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as JournalEntry;
        entries.push(broken > 1 ? { ...e, gap: true } : e);
        broken = 0;
      } catch {
        // 깨진 줄(쓰다 끊긴 줄)은 건너뛴다. 하나는 뒤의 기록이 드러내고, 잇달아 둘이면 드러내지 못할 수 있다(noteTrail.ts)
        broken++;
      }
    }
    return { entries, size: raw.length, gap: broken > 1 };
  }

  /** 앱 밖(다른 편집기·파일 동기화 도구)에서 바뀐 파일을 다시 읽는다. 바뀐 경로를 돌려준다. */
  rescan(): Promise<string[]> {
    return this.exclusive(() => this.scan());
  }

  onChange(fn: (paths: string[], source: ChangeSource) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private emit(paths: string[], source: ChangeSource) {
    if (paths.length === 0) return;
    for (const l of this.listeners) {
      try {
        l(paths, source);
      } catch {
        /* 화면 쪽 오류가 볼트를 멈추지 않게 */
      }
    }
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private remember(e: JournalEntry) {
    this.journal.push(e);
    for (const p of e.vanished ?? []) this.lastHash.set(p, null);
    for (const f of e.files) {
      if (f.from) this.lastHash.set(f.from, null);
      this.lastHash.set(f.path, f.hash);
      if (f.hash) this.knownObjects.add(f.hash);
    }
  }

  private async saveObject(hash: string, content: string) {
    if (this.knownObjects.has(hash)) return;
    await this.store.writeMeta(objectName(hash), content);
    this.knownObjects.add(hash);
  }

  private async record(
    author: string,
    message: string,
    files: JournalFile[],
    contents: Map<string, string>,
    date = Date.now(),
    attachments?: string[],
    baseline = false,
  ) {
    if (files.length === 0) return;
    for (const f of files) {
      if (!f.hash) continue;
      const content = contents.get(f.hash)!;
      await this.saveObject(f.hash, content);
      const body = withoutEdited(content);
      if (body !== content) f.body = await sha256Hex(body);
    }
    const e: JournalEntry = {
      id: newId(date),
      date: new Date(date).toISOString(),
      author,
      message,
      files,
      ...(attachments?.length ? { attachments } : {}),
      ...(baseline ? { baseline } : {}),
    };
    await this.append(e);
  }
  private async append(entry: JournalEntry) {
    const e: JournalEntry = this.gap ? { ...entry, gap: true } : entry;
    // 끝까지 적기 전에는 적지 못한 것으로 둔다. 디스크가 차서 실패하면 파일은 바뀌었는데 기록이 없다
    this.gap = true;
    // 줄바꿈을 앞에도 둔다. 이 창이나 다른 창이 앞의 줄을 쓰다 꺼졌어도 거기에 붙지 않는다. 빈 줄은 읽을 때 건너뛴다
    const line = `\n${JSON.stringify(e)}\n`;
    await this.store.appendMeta(JOURNAL, line);
    this.gap = false;
    this.journalSize += line.length;
    this.remember(e);
  }

  private computeTopics(paths: Iterable<string>) {
    this.topicSet.clear();
    for (const p of paths) {
      const t = schemaTopic(p);
      if (t) this.topicSet.add(t);
    }
  }

  private index(entry: Entry, content: string) {
    const a = analyze(entry.path, content);
    entry.content = content;
    entry.meta = {
      path: entry.path,
      title: a.title,
      summary: a.summary,
      ...(a.summaryLinks ? { summaryLinks: a.summaryLinks } : {}),
      hash: entry.hash!,
      mtime: entry.mtime,
      size: entry.size,
      frontmatter: a.frontmatter,
      tags: a.tags,
      ...(noteLocked(entry.path, content) ? { locked: true as const } : {}),
    };
    entry.links = [
      ...a.links.map((t) => ({ src: entry.path, target: t, kind: "link" as const })),
      ...a.sources.map((t) => ({ src: entry.path, target: t, kind: "source" as const })),
    ];
    entry.tasks = a.tasks.map((t) => ({ path: entry.path, ...t }));
  }

  private async scan(): Promise<string[]> {
    const list = (await this.store.list()).filter((e) => {
      try {
        return normalizeVaultPath(e.path) === e.path;
      } catch {
        return false;
      }
    });
    this.computeTopics(list.map((e) => e.path));
    const seen = new Set<string>();
    const external: JournalFile[] = [];
    const contents = new Map<string, string>();
    const changed: string[] = [];
    const fresh: { path: string; hash: string; content: string }[] = [];
    for (const e of list) {
      if (this.isGenerated(e.path)) continue;
      seen.add(e.path);
      const cur = this.files.get(e.path);
      if (cur && cur.size === e.size && cur.mtime === e.mtime) continue;
      const md = isMarkdown(e.path);
      if (!md) {
        this.files.set(e.path, { ...e, md, hash: null });
        if (this.opened) this.arrived.set(e.path, Date.now());
        if (cur) changed.push(e.path);
        continue;
      }
      const data = await this.store.read(e.path);
      if (data === null) continue;
      const content = fromUtf8(data);
      const hash = await sha256Hex(data);
      const entry: Entry = { ...e, md, hash };
      this.index(entry, content);
      this.files.set(e.path, entry);
      if (cur?.hash === hash) continue;
      changed.push(e.path);
      const last = this.lastHash.get(e.path);
      if (last !== undefined && last !== hash) {
        external.push({ status: last === null ? "A" : "M", path: e.path, hash });
        contents.set(hash, content);
      } else if (last === undefined && cur === undefined) fresh.push({ path: e.path, hash, content });
    }
    const gone = new Set<string>();
    for (const [p, entry] of this.files) {
      if (seen.has(p)) continue;
      this.files.delete(p);
      changed.push(p);
      const last = this.lastHash.get(p);
      if (entry.md && last) {
        external.push({ status: "D", path: p, hash: null });
        gone.add(last);
      }
    }
    // 기록에 없던 새 파일은 남기지 않는다. 다만 이번에 사라진 노트와 같은 내용이면(앱 밖 이름 바꾸기) 만들기로 남겨
    // 휴지통이 이동으로 짝짓게 한다(LocalVault.deletions). 빈 내용은 짝짓지 않으므로 남기지 않는다
    for (const f of fresh) {
      if (f.hash === EMPTY_HASH || !gone.has(f.hash)) continue;
      external.push({ status: "A", path: f.path, hash: f.hash });
      contents.set(f.hash, f.content);
    }
    await this.record(EXTERNAL_AUTHOR, this.text().commit.appOutside, external, contents);
    if (this.opened) this.emit(changed, "external");
    return changed;
  }

  // ── 조회 ──

  isGenerated(rel: string): boolean {
    const g = generatedKind(rel);
    return g !== null && this.topicSet.has(g.topic);
  }

  topicOf(rel: string): string | null {
    const t = topicCandidate(rel);
    return t !== null && this.topicSet.has(t) ? t : null;
  }

  private settingsCache: { hash: string | null; value: VaultSettings } | null = null;

  /** 모든 기기 공통 설정(볼트의 keyring-settings.md). 파일이 없으면 기본값 */
  settings(): VaultSettings {
    const e = this.files.get(VAULT_SETTINGS_PATH);
    const hash = e?.hash ?? null;
    if (this.settingsCache?.hash !== hash) this.settingsCache = { hash, value: parseVaultSettings(e?.content) };
    return this.settingsCache.value;
  }

  /** 볼트 언어의 글(커밋 메시지·위키 목차 등) */
  text(): VaultText {
    return vaultText(vaultLanguage(this.settings()));
  }

  /** 볼트의 워크스페이스(루트 노드) 이름 */
  workspaces(): string[] {
    const out = new Set<string>();
    for (const p of this.files.keys()) {
      const ws = workspaceOf(p);
      if (ws) out.add(ws);
    }
    return [...out].sort();
  }

  private dailyCache: { settings: VaultSettings; value: DailyLookup } | null = null;

  /** 워크스페이스별 데일리 설정 */
  daily(): DailyLookup {
    const s = this.settings();
    if (this.dailyCache?.settings !== s) this.dailyCache = { settings: s, value: dailyLookup(s, () => this.workspaces()) };
    return this.dailyCache.value;
  }

  private mdEntries(): Entry[] {
    return [...this.files.values()].filter((e) => e.md && e.meta);
  }

  docs(): DocMeta[] {
    return this.mdEntries()
      .map((e) => e.meta!)
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }

  private mdPaths(): string[] {
    return this.docs().map((d) => d.path);
  }

  private allPaths(): string[] {
    return [...this.files.keys()].sort();
  }

  private linkRows(): LinkRow[] {
    return this.mdEntries().flatMap((e) => e.links ?? []);
  }

  private tasks(): TaskRow[] {
    return this.mdEntries()
      .sort((a, b) => (a.path < b.path ? -1 : 1))
      .flatMap((e) => e.tasks ?? []);
  }

  tree(): TreeNode[] {
    const root: TreeNode[] = [];
    const dirs = new Map<string, TreeNode[]>([["", root]]);
    const dirOf = (p: string): TreeNode[] => {
      const existing = dirs.get(p);
      if (existing) return existing;
      const i = p.lastIndexOf("/");
      const parent = dirOf(i < 0 ? "" : p.slice(0, i));
      const node: TreeNode = { name: p.slice(i + 1), path: p, type: "dir", children: [] };
      parent.push(node);
      dirs.set(p, node.children!);
      return node.children!;
    };
    const paths = [...this.files.keys(), ...[...this.topicSet].flatMap(generatedPaths)];
    for (const p of paths) {
      const i = p.lastIndexOf("/");
      const meta = this.files.get(p)?.meta;
      dirOf(i < 0 ? "" : p.slice(0, i)).push({
        name: p.slice(i + 1),
        path: p,
        type: "file",
        // 저장소 시각을 모르는 파일(refreshFiles 가 -1 로 둔 것)은 시각을 싣지 않는다
        ...(meta ? noteTreeMeta(meta.frontmatter, meta.mtime >= 0 ? meta.mtime : null, meta.locked) : {}),
      });
    }
    const sort = (nodes: TreeNode[]) => {
      nodes.sort((a, b) => (a.type !== b.type ? (a.type === "dir" ? -1 : 1) : a.name.localeCompare(b.name, "ko")));
      for (const n of nodes) if (n.children) sort(n.children);
    };
    sort(root);
    return root;
  }

  async read(input: string): Promise<LocalDoc> {
    const rel = normalizeVaultPath(input);
    if (!isMarkdown(rel)) throw new PathError("markdown_only");
    if (this.isGenerated(rel)) {
      const content = this.renderGenerated(rel);
      return { path: rel, content, hash: await sha256Hex(content), generated: true };
    }
    const e = this.files.get(rel);
    if (!e?.meta) throw new NotFoundError("doc_missing", { path: rel });
    return { path: rel, content: e.content!, hash: e.hash! };
  }

  /** 첨부 파일 바이트(이미지 표시·동기화용). */
  async readBytes(input: string): Promise<Uint8Array> {
    const rel = normalizeVaultPath(input);
    const data = this.files.has(rel) ? await this.store.read(rel) : null;
    if (data === null) throw new NotFoundError("file_missing", { path: rel });
    return data;
  }

  /** 노드를 ZIP 으로 내보낼 때 담을 것(서버의 ScopedVault.exportNode 와 같은 규칙). 파일은 차례가 왔을 때 하나씩 읽는다 */
  async exportNode(input: string): Promise<AsyncIterable<ZipEntry>> {
    const node = normalizeVaultPath(input).replace(/\.md$/i, "");
    const generated = [...this.topicSet].flatMap(generatedPaths);
    const content = async (p: string) => (this.isGenerated(p) ? this.renderGenerated(p) : (this.files.get(p)?.content ?? null));
    const paths = await nodeExportPaths(node, new Set([...this.files.keys(), ...generated]), content);
    if (!paths.length) throw new NotFoundError("node_missing", { path: node });
    const entry = async (p: string): Promise<ZipEntry> =>
      this.isGenerated(p)
        ? { path: p, mtime: Date.now(), data: utf8(this.renderGenerated(p)) }
        : // 저장소는 「없음」 과 「읽지 못함」 을 가르지 않는다. 건너뛰면 빠진 줄 모르는 ZIP 이 되므로 멈춘다
          { path: p, mtime: this.files.get(p)?.mtime, data: await this.readBytes(p) };
    async function* entries() {
      for (const p of paths) yield await entry(p);
    }
    return entries();
  }

  private renderGenerated(rel: string): string {
    const g = generatedKind(rel)!;
    const lang = vaultLanguage(this.settings());
    if (g.kind === "index") return renderWikiIndex(g.topic, this.docs(), this.mdPaths(), this.linkRows(), { by: "app", lang });
    return renderWikiLog(
      g.topic,
      this.journal.map((e) => ({ date: e.date, author: e.author, message: e.message, files: e.files })),
      () => true,
      { by: "app", lang },
    );
  }

  /**
   * 검색: 공백으로 나눈 모든 단어가 본문·제목·경로 어딘가에 있는 문서. `#태그`와 tags 는 태그 조건(모두 가져야 한다).
   * folder 를 주면 그 노드(노트 포함) 안만. lines 를 주면 결과마다 일치 줄을 그만큼 붙인다(`searchHit`).
   * 서버(SQLite FTS)와 달리 단어 길이 제한이 없고, 점수는 제목·경로·본문 출현 횟수로 매긴다.
   */
  search(query: string, opts: { folder?: string; tags?: string[]; limit?: number; lines?: number } = {}): SearchHit[] {
    const parsed = parseSearchQuery(query, opts.tags);
    const tagTerms = parsed.tags;
    const textTerms = parsed.text.map((w) => w.toLowerCase());
    if (tagTerms.length === 0 && textTerms.length === 0) throw new PathError("query_required");
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
    const f = normalizeFolder(opts.folder);
    const scored: { e: Entry; s: number }[] = [];
    for (const e of this.mdEntries()) {
      if ((f && e.path !== `${f}.md` && !e.path.startsWith(f + "/")) || isVaultSettingsPath(e.path)) continue;
      if (tagTerms.length && !hasAllTags(e.meta!.tags, tagTerms)) continue;
      const title = e.meta!.title.toLowerCase();
      const path = e.path.toLowerCase();
      const body = e.content!.toLowerCase();
      if (!textTerms.every((t) => title.includes(t) || path.includes(t) || body.includes(t))) continue;
      scored.push({ e, s: textTerms.length ? score(textTerms, title, path, body) : 0 });
    }
    scored.sort((a, b) => b.s - a.s || (a.e.path < b.e.path ? -1 : 1));
    return scored.slice(0, limit).map(({ e }) => searchHit(e.path, e.meta!.title, e.content!, textTerms, opts.lines));
  }

  private incoming(rel: string, kind?: "link" | "source"): string[] {
    const paths = this.mdPaths();
    const out = new Set<string>();
    const daily = this.daily();
    for (const r of this.linkRows()) {
      if (r.src === rel || (kind && r.kind !== kind)) continue;
      if (resolveLink(r.target, paths, { daily, from: r.src }) === rel) out.add(r.src);
    }
    return [...out].sort();
  }

  private withTitles(paths: string[]): { path: string; title: string }[] {
    return paths.map((p) => ({ path: p, title: this.files.get(p)?.meta?.title ?? p }));
  }

  /** 이 노트를 링크한 노트. 첨부면 위키링크·임베드·상대 경로 마크다운 링크·출처를 원문에서 본다(색인은 마크다운 대상만 해석한다) */
  backlinks(input: string): { path: string; title: string }[] {
    const rel = normalizeVaultPath(input);
    if (!isMarkdown(rel)) {
      const docs = this.mdEntries().map((e) => ({ path: e.path, content: e.content! }));
      return this.withTitles(linkingDocs(docs, rel, [...this.files.keys()], this.daily()).map((d) => d.path));
    }
    return this.withTitles(this.incoming(rel));
  }

  /** 속성(프런트매터) 이름·종류·자주 쓴 값 */
  properties(): PropertyStat[] {
    return propertyStats(this.docs().filter((d) => !isVaultSettingsPath(d.path)));
  }

  /** 연결되지 않은 언급: 이 문서의 이름이 링크 없이 나오는 다른 문서와 그 자리 */
  async mentions(input: string): Promise<{ path: string; names: string[]; docs: { path: string; title: string; hash: string; mentions: Mention[] }[] }> {
    const doc = await this.read(input);
    const names = mentionNames(doc.path, parseFrontmatter(doc.content).data);
    const lowered = names.map((n) => n.toLowerCase());
    const docs: { path: string; title: string; hash: string; mentions: Mention[] }[] = [];
    for (const e of this.mdEntries().sort((a, b) => (a.path < b.path ? -1 : 1))) {
      if (e.path === doc.path || !e.content) continue;
      const lower = e.content.toLowerCase();
      if (!lowered.some((n) => lower.includes(n))) continue;
      const found = unlinkedMentions(e.content, names);
      if (found.length) docs.push({ path: e.path, title: e.meta?.title ?? e.path, hash: e.hash!, mentions: found.slice(0, 50) });
      if (docs.length >= 100) break;
    }
    return { path: doc.path, names, docs };
  }

  async sources(input: string) {
    const doc = await this.read(input);
    const fm = parseFrontmatter(doc.content).data;
    const files = this.allPaths();
    return {
      path: doc.path,
      sources: sourceRefs(fm).map((r) => ({
        target: r.target,
        path: resolveLink(r.target, files, { daily: this.daily(), from: doc.path }),
        ...(r.anchor ? { anchor: r.anchor } : {}),
      })),
      citedBy: this.withTitles(this.incoming(doc.path, "source")),
      linkedBy: this.withTitles(this.incoming(doc.path, "link")),
    };
  }

  /** 태그와 문서 수. folder를 주면 그 노드(노트 포함) 안만 */
  tags(folder?: string): { tag: string; count: number }[] {
    const f = normalizeFolder(folder);
    const counts = new Map<string, number>();
    for (const d of this.docs()) {
      if (f && d.path !== `${f}.md` && !d.path.startsWith(f + "/")) continue;
      for (const t of d.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ko"));
  }

  widget(source: string): WidgetResult {
    return runWidget(parseWidget(source), this.docs(), this.tasks());
  }

  /** 토픽 = 워크스페이스 바로 아래 노드(워크스페이스/이름). 위키 토픽이면 페이지·원본 수를 함께 */
  topics(): { name: string; wiki: boolean; pages: number; raw: number }[] {
    const docs = this.docs();
    const names = new Set<string>();
    for (const p of this.files.keys()) {
      const segs = p.split("/");
      if (segs.length >= 2 && !isVaultSettingsPath(p)) names.add(`${segs[0]}/${segs[1].replace(/\.md$/i, "")}`);
    }
    for (const t of this.topicSet) names.add(t);
    return [...names]
      .sort((a, b) => a.localeCompare(b, "ko"))
      .map((name) => {
        const wiki = this.topicSet.has(name);
        return {
          name,
          wiki,
          pages: wiki ? docs.filter((d) => d.path.startsWith(`${name}/wiki/`) && !this.isGenerated(d.path)).length : 0,
          raw: wiki ? docs.filter((d) => d.path.startsWith(`${name}/raw/`) && !d.path.startsWith(`${name}/raw/assets/`)).length : 0,
        };
      });
  }

  lint(opts: { folder?: string; staleDays?: number } = {}): LintReport {
    // 문단·제목을 가리키는 출처가 실제로 있는지
    const files = this.allPaths();
    const missingAnchors: { src: string; target: string; anchor: string }[] = [];
    for (const e of this.mdEntries()) {
      for (const r of sourceRefs(e.meta!.frontmatter)) {
        if (!r.anchor) continue;
        const to = resolveLink(r.target, files, { daily: this.daily(), from: e.path });
        const content = to ? this.files.get(to)?.content : undefined;
        if (content !== undefined && !anchorExists(content, r.anchor)) missingAnchors.push({ src: e.path, target: r.target, anchor: r.anchor });
      }
    }
    return lintVault({
      missingAnchors,
      docs: this.docs(),
      files: this.allPaths(),
      links: this.linkRows(),
      canRead: () => true,
      wiki: this,
      folder: normalizeFolder(opts.folder),
      staleDays: opts.staleDays,
      daily: this.daily(),
    });
  }

  graph(folder?: string): GraphData {
    return linkGraph({ docs: this.docs(), links: this.linkRows(), wiki: this, folder: normalizeFolder(folder), daily: this.daily() });
  }

  // ── 이력 ──

  /** 이 문서가 들어 있는 기록(최근 것부터). */
  history(input: string): CommitInfo[] {
    const rel = normalizeVaultPath(input);
    return this.journal
      .filter((e) => e.files.some((f) => f.path === rel || f.from === rel))
      .reverse()
      .map((e) => ({ rev: e.id, author: e.author, email: "", date: e.date, message: e.message }));
  }

  /** 그 기록 직후의 내용(그때 지워졌으면 null). */
  async revision(input: string, rev: string): Promise<string | null> {
    const rel = normalizeVaultPath(input);
    const e = this.journal.find((j) => j.id === rev);
    if (!e) throw new NotFoundError("rev_missing", { rev });
    const f = e.files.find((x) => x.path === rel) ?? (e.files.some((x) => x.from === rel) ? { hash: null } : undefined);
    if (!f) throw new NotFoundError("rev_doc_missing", { path: rel });
    if (f.hash === null) return null;
    const content = await this.store.readMeta(objectName(f.hash));
    if (content === null) throw new NotFoundError("rev_content_gone");
    return content;
  }

  /**
   * 그 기록이 바꾸기 바로 앞의 내용과 그때의 경로. 이름이 바뀐 기록이면 옛 경로의 것이다. 앞 버전이 없으면(첫 버전) content 가 null.
   * 앞 버전이 있었는데 내용이 남아 있지 않으면 rev_content_gone — 없다고 하면 전부 새로 쓴 것으로 보인다
   */
  async previousRevision(input: string, rev: string): Promise<{ path: string; content: string | null }> {
    const rel = normalizeVaultPath(input);
    const at = this.journal.findIndex((j) => j.id === rev);
    if (at < 0) throw new NotFoundError("rev_missing", { rev });
    const { files } = this.journal[at];
    const f = files.find((x) => x.path === rel);
    if (!f && !files.some((x) => x.from === rel)) throw new NotFoundError("rev_doc_missing", { path: rel });
    const last = new Map<string, { hash: string; key: string } | null>();
    for (const e of this.journal.slice(0, at))
      for (const x of e.files) {
        if (x.from) last.set(x.from, null);
        last.set(x.path, x.hash === null ? null : { hash: x.hash, key: x.body ?? x.hash });
      }
    let path = f?.from ?? rel;
    if (f?.status === "A" && f.hash && !last.get(rel)) {
      // 동기화로 받은 이름 바꾸기·앱 밖 이름 바꾸기: 한 기록 안의 지우기와 만들기(deletions 와 같은 짝짓기)
      const key = f.body ?? f.hash;
      const sorted = (l: JournalFile[]) => l.map((x) => x.path).sort((a, b) => a.localeCompare(b));
      const added = sorted(files.filter((x) => x.status === "A" && (x.body ?? x.hash) === key));
      const deleted = sorted(files.filter((x) => x.status === "D" && last.get(x.path)?.key === key));
      if (key !== EMPTY_HASH) path = deleted[added.indexOf(rel)] ?? rel;
    }
    const hash = last.get(path)?.hash;
    if (!hash && f?.status === "A") return { path: rel, content: null };
    const content = hash ? await this.store.readMeta(objectName(hash)) : null;
    if (content === null) throw new NotFoundError("rev_content_gone");
    return { path, content };
  }

  /** 기록 전체(오래된 것부터). */
  entries(): readonly JournalEntry[] {
    return this.journal;
  }

  // ── 쓰기 ──

  private requireWritable(input: string): string {
    const rel = normalizeVaultPath(input);
    if (!isMarkdown(rel)) throw new PathError("markdown_only_write");
    if (this.isGenerated(rel)) throw new ForbiddenError("generated_edit");
    return rel;
  }

  /**
   * 그 파일들이 메모리의 것과 같은지 저장소에서 내용 해시로 다시 대 보고, 다르면 그 파일만 다시 색인한다.
   * 메모리를 믿고 파일을 쓰거나 지우거나 옮기는 연산은 모두 검사 직전에 부른다(write·remove·move·moveNode·deleteNode·
   * restoreFiles·putFile·applySync).
   * 같은 폴더를 여러 창(데스크톱 새 창·브라우저 탭)이 열면 창마다 볼트가 따로 있다 — 다른 창의 저장은 이 창이
   * rescan 하기 전에는 메모리에 없어서, 메모리만 보고 쓰면 그 창의 내용을 조용히 덮는다.
   * 수정 시각·크기로 판정하지 않는다: 시각이 거친 파일 시스템(exFAT 2초 등)에서 같은 길이로 바뀐 파일을 scan 은 건너뛴다.
   */
  private async refreshFiles(paths: Iterable<string>) {
    const external: JournalFile[] = [];
    const contents = new Map<string, string>();
    const changed: string[] = [];
    let listChanged = false;
    for (const rel of new Set(paths)) {
      if (this.isGenerated(rel)) continue;
      const data = await this.store.read(rel);
      const cur = this.files.get(rel);
      if (data === null) {
        if (!cur) continue;
        this.files.delete(rel);
        changed.push(rel);
        listChanged = true;
        if (cur.md && this.lastHash.get(rel)) external.push({ status: "D", path: rel, hash: null });
        continue;
      }
      const hash = await sha256Hex(data);
      // 첨부는 해시를 처음 필요할 때 계산한다 — 아직 없으면 크기로만 대 본다
      if (cur && !cur.md && cur.hash === null && cur.size === data.length) {
        cur.hash = hash;
        continue;
      }
      if (cur?.hash === hash) continue;
      // 저장소의 수정 시각은 모른다: -1 로 두면 다음 scan 이 이 파일을 다시 읽고 내용이 같으면 그대로 넘어간다
      const entry: Entry = { path: rel, size: data.length, mtime: -1, md: isMarkdown(rel), hash };
      if (entry.md) {
        const content = fromUtf8(data);
        this.index(entry, content);
        const last = this.lastHash.get(rel);
        if (last !== undefined && last !== hash) {
          external.push({ status: last === null ? "A" : "M", path: rel, hash });
          contents.set(hash, content);
        }
      }
      if (!cur) listChanged = true;
      this.files.set(rel, entry);
      changed.push(rel);
    }
    if (!changed.length) return;
    if (listChanged) this.computeTopics(this.files.keys());
    await this.record(EXTERNAL_AUTHOR, this.text().commit.appOutside, external, contents);
    if (this.opened) this.emit(changed, "external");
  }

  /**
   * 잠긴 노트를 바꾸는 쓰기면 거부한다(core assertUnlocked — 서버의 Vault.batch 와 같은 판정). 사람의 쓰기(source "local")는 모두
   * 파일을 건드리기 전에 부른다. 동기화로 받은 것(applySync)과 링크 고쳐 쓰기는 막지 않는다.
   * 다른 창이 방금 잠갔을 수 있어 상위 노드의 노트를 저장소에서 다시 본다
   */
  private async checkLocks(steps: LockStep[]) {
    await this.refreshFiles(nodeNotesAbove(steps.map((s) => s.path)));
    const locked = this.lockedNotes();
    if (locked.length) for (const s of steps) assertUnlocked(s, locked, "person");
  }

  /** 이 경로를 잠근 노트(맨 위 것). 안 잠겼으면 null */
  lockOf(path: string): string | null {
    return lockedBy(path, this.lockedNotes());
  }

  /** 색인이 아는 잠긴 노트 */
  private lockedNotes(): string[] {
    return this.mdEntries()
      .filter((e) => e.meta!.locked)
      .map((e) => e.path);
  }

  /** 노트를 이 내용으로 쓰는 일(checkLocks 용) */
  private writeStep(path: string, after: string): LockStep {
    const original = this.files.get(path)?.content ?? null;
    return { path, text: { original, before: original, after } };
  }

  private check(rel: string, baseHash: string | null) {
    const cur = this.files.get(rel);
    const curHash = cur ? cur.hash : null;
    if (baseHash === null && cur) throw new ConflictError(curHash, "doc_exists", { path: rel });
    if (baseHash !== null && curHash !== baseHash) throw new ConflictError(curHash);
  }

  /**
   * 변경을 파일에 쓰고 색인·기록을 갱신한다. 처음 기록되는 기존 문서는 바뀌기 전 내용을
   * "기존 내용" 기록으로 먼저 남겨 이력에서 되돌릴 수 있게 한다.
   * 이 기기에서 난 변경(local)이면 바뀐 노트마다 수정 시각(edited)을 같은 값으로 적는다 — 저장·이동·링크 고쳐 쓰기·
   * 할 일·되돌리기·되살리기가 모두 여기를 지난다. 동기화로 받은 것(sync)·앱 밖 변경(external)에는 적지 않는다.
   *
   * 옮긴 파일의 옛 자리는 모두 쓰고 기록까지 남긴 뒤에 지운다. 먼저 지우면 그 사이에 꺼졌을 때 노트가 사라지고, 다음 동기화가 서버에서도
   * 지운다. 둘 다 남는 편이 낫다. 기록까지 가지 못하고 실패하면 쓴 것을 되돌린다.
   *
   * 새 자리는 쓰기 바로 앞에 비었는지 읽어 본다. 대소문자나 자모의 정규화를 가리지 않는 디스크에서는 이름이 달라도 같은 파일일 수 있고,
   * 그대로 쓰면 다른 노트를 덮거나 방금 쓴 것을 옛 자리로 알고 지운다. 비어 있지 않으면 동기화로 받은 것은 건너뛰고, 나머지는 거부한다.
   * 돌려주는 것은 건너뛴 경로다
   */
  private async apply(
    input: { path: string; content: string | null; from?: string }[],
    author: string,
    message: string,
    source: ChangeSource,
    attachments?: string[],
    movedFiles: { from: string; to: string }[] = [],
  ): Promise<Set<string>> {
    const stamp = editedStamp(new Date());
    const changes = source === "local" ? input.map((c) => (c.content === null ? c : { ...c, content: stampEdited(c.path, c.content, stamp) })) : input;
    const files: JournalFile[] = [];
    const baseline: JournalFile[] = [];
    const contents = new Map<string, string>();
    for (const c of changes) {
      for (const p of c.from ? [c.from] : [c.path]) {
        const cur = this.files.get(p);
        if (cur?.md && cur.hash && !this.lastHash.has(p)) {
          baseline.push({ status: "A", path: p, hash: cur.hash });
          contents.set(cur.hash, cur.content!);
        }
      }
    }
    if (baseline.length) {
      // 시각을 모르는 파일(-1)은 빼고 가장 오래된 파일 시각으로 남긴다
      const known = baseline.map((b) => this.files.get(b.path)!.mtime).filter((m) => m > 0);
      const oldest = known.length ? Math.min(...known) : Date.now() - 1;
      await this.record(this.author, this.text().commit.appBaseline, baseline, contents, Math.min(oldest, Date.now() - 1), undefined, true);
    }
    const undo: { path: string; data: Uint8Array | null }[] = [];
    const next = new Map<string, Entry | null>();
    const skipped = new Set<string>();
    const put = async (path: string, data: Uint8Array): Promise<{ size: number; mtime: number } | null> => {
      const old = await this.store.read(path);
      if (old !== null && !this.files.has(path)) {
        if (source !== "sync") throw new ConflictError(await sha256Hex(old), "file_exists", { path });
        skipped.add(path);
        return null;
      }
      undo.push({ path, data: old });
      return this.store.write(path, data);
    };
    try {
      for (const { from, to } of movedFiles) {
        const data = await this.store.read(from);
        if (data === null) throw new NotFoundError("file_missing", { path: from });
        const st = (await put(to, data))!;
        next.set(to, { path: to, size: st.size, mtime: st.mtime, md: false, hash: this.files.get(from)!.hash });
      }
      // 지우기가 먼저다. 가리지 않는 디스크에서 `A.md` 를 지우고 `a.md` 를 받는 것은 이 순서라야 된다
      for (const c of changes) {
        if (c.content !== null) continue;
        undo.push({ path: c.path, data: await this.store.read(c.path) });
        await this.store.remove(c.path);
        next.set(c.path, null);
        files.push({ status: "D", path: c.path, hash: null });
      }
      for (const c of changes) {
        if (c.content === null) continue;
        const data = utf8(c.content);
        const st = await put(c.path, data);
        if (!st) continue;
        const entry: Entry = { path: c.path, size: st.size, mtime: st.mtime, md: true, hash: await sha256Hex(data) };
        this.index(entry, c.content);
        next.set(c.path, entry);
        contents.set(entry.hash!, c.content);
        const status = this.files.has(c.path) ? "M" : "A";
        files.push(c.from ? { status: "R", path: c.path, from: c.from, hash: entry.hash } : { status, path: c.path, hash: entry.hash });
      }
      await this.record(author, message, files, contents, Date.now(), attachments);
    } catch (e) {
      for (const { path, data } of undo.reverse()) await (data === null ? this.store.remove(path) : this.store.write(path, data)).catch(() => undefined);
      throw e;
    }
    for (const [p, entry] of next) {
      if (entry) this.files.set(p, entry);
      else this.files.delete(p);
    }
    const left = [...movedFiles.map((m) => m.from), ...changes.flatMap((c) => (c.from ? [c.from] : []))];
    let failed: { error: unknown } | null = null;
    for (const p of left) {
      try {
        await this.store.remove(p);
        this.files.delete(p);
      } catch (error) {
        failed ??= { error };
      }
    }
    const before = [...this.topicSet].join("\0");
    this.computeTopics(this.files.keys());
    // 새로 위키가 된 토픽에 남아 있던 index·log 파일은 자동 생성 문서로 바뀐다
    for (const p of this.files.keys()) if (this.isGenerated(p)) this.files.delete(p);
    const changed = [...left, ...next.keys()];
    if (before !== [...this.topicSet].join("\0")) changed.push(...[...this.topicSet].flatMap(generatedPaths));
    this.emit(changed, source);
    // 새 자리에는 다 있고 옛 자리를 지우지 못했다. 둘 다 보인다
    if (failed) throw failed.error;
    return skipped;
  }

  write(input: string, content: string, baseHash: string | null, message?: string): Promise<LocalDoc> {
    return this.exclusive(async () => {
      const rel = this.requireWritable(input);
      await this.refreshFiles([rel]);
      await this.checkLocks([this.writeStep(rel, content)]);
      this.check(rel, baseHash);
      const cur = this.files.get(rel);
      if (cur && cur.content === content) return { path: rel, content, hash: cur.hash! };
      await this.apply([{ path: rel, content }], this.author, message ?? (cur ? this.text().commit.modify(rel) : this.text().commit.create(rel)), "local");
      // 돌려주는 것은 시각을 적은 뒤의 내용·해시
      const e = this.files.get(rel)!;
      return { path: rel, content: e.content!, hash: e.hash! };
    });
  }

  /** 여러 노트를 한 기록으로 쓴다(정렬·순서 바꾸기). 모든 baseHash 를 먼저 확인하고, 하나라도 틀리면 아무것도 쓰지 않는다 */
  writeMany(files: { path: string; content: string; baseHash: string | null }[], message: string): Promise<{ path: string; hash: string }[]> {
    return this.exclusive(async () => {
      const list = files.map((f) => ({ ...f, path: this.requireWritable(f.path) }));
      await this.refreshFiles(list.map((f) => f.path));
      await this.checkLocks(list.map((f) => this.writeStep(f.path, f.content)));
      for (const f of list) this.check(f.path, f.baseHash);
      const changes = list.filter((f) => this.files.get(f.path)?.content !== f.content).map((f) => ({ path: f.path, content: f.content }));
      if (changes.length) await this.apply(changes, this.author, message, "local");
      return list.map((f) => ({ path: f.path, hash: this.files.get(f.path)!.hash! }));
    });
  }

  /** 노트·첨부 지우기(baseHash 가 지금 내용과 같아야 한다). 첨부는 기록에 남지 않는다 — 휴지통·이력에 없다 */
  remove(input: string, baseHash: string): Promise<void> {
    if (!isMarkdown(normalizeVaultPath(input))) return this.attachmentChange(input, baseHash, null).then(() => undefined);
    return this.exclusive(async () => {
      const rel = this.requireWritable(input);
      await this.refreshFiles([rel]);
      await this.checkLocks([{ path: rel, leaves: true }]);
      this.check(rel, baseHash);
      await this.apply([{ path: rel, content: null }], this.author, this.text().commit.delete(rel), "local");
    });
  }

  /**
   * 이동·이름 바꾸기(문서·첨부). updateLinks(기본 켬)면 이 파일을 가리키던 링크(다른 문서와 이 문서 자신의 상대 링크)를
   * 같은 기록 안에서 함께 고친다. linksUpdated: 링크를 고친 문서(이동한 문서 포함), linkCount: 고친 링크 수,
   * linksLeft: 새 이름을 안전하게 적을 수 없어 옛 이름의 링크가 남은 문서.
   */
  async move(
    fromInput: string,
    toInput: string,
    baseHash: string,
    opts: { updateLinks?: boolean } = {},
  ): Promise<LocalDoc & { linksUpdated: string[]; linkCount: number; linksLeft: string[] }> {
    const from = normalizeVaultPath(fromInput);
    const r = await this.moveMany([[from, normalizeVaultPath(toInput), baseHash]], opts, null);
    const to = r.moved[0][1];
    const e = this.files.get(to)!;
    return { path: to, content: e.content ?? "", hash: e.hash ?? "", linksUpdated: r.linksUpdated, linkCount: r.linkCount, linksLeft: r.linksLeft };
  }

  /**
   * 노드 옮기기·이름 바꾸기: 노드 노트(`A.md`)와 하위(`A/` 아래 문서·첨부 전체)를 한 기록으로 옮기고 링크를 고친다.
   * 첨부는 기록(스냅샷)에 내용을 남기지 않는다. 서버와 동기화하면 새 자리의 첨부는 올리고, 원래 자리의 첨부는
   * 서버에서도 그대로일 때만 지운다(SyncEngine).
   */
  async moveNode(
    fromInput: string,
    toInput: string,
    opts: { updateLinks?: boolean } = {},
  ): Promise<{ moved: [string, string][]; linksUpdated: string[]; linkCount: number; linksLeft: string[] }> {
    const from = normalizeVaultPath(fromInput).replace(/\.md$/i, "");
    const to = normalizeVaultPath(toInput).replace(/\.md$/i, "");
    if (from === to) throw new PathError("same_path");
    if (to.startsWith(from + "/")) throw new PathError("node_into_self");
    // 토픽의 wiki 폴더(서버 scoped.ts 의 moveNode 와 같은 판정): 옮기면 옛 자리에 index·log 가 다시 생겨 wiki 가 둘로 갈린다
    if (this.isGenerated(`${from}/index.md`)) throw new ForbiddenError("wiki_folder_move");
    // 다른 창이 그 노드 아래에 새로 만든 파일도 함께 옮긴다
    await this.rescan();
    const files = nodeFiles(from, this.files.keys());
    if (files.length === 0) throw new NotFoundError("node_missing", { path: from });
    const pairs: [string, string, null][] = files.map((p) => [p, moveNodePath(p, from, to), null]);
    // 다른 부모 안으로 옮기면 노드 노트의 rank(옛 부모 안의 순서)를 같은 기록에서 지운다 → 새 부모에서 rank 없는 노드로 맨 뒤
    const dropRank = parentNode(from) !== parentNode(to) ? `${from}.md` : null;
    return this.moveMany(pairs, opts, this.text().commit.nodeMove(from, to), dropRank, from);
  }

  /**
   * 노드 삭제: 노드 노트와 하위 전체를 한 기록으로 지운다. 되살릴 수 있게 지운 내용을 돌려준다
   * (마크다운은 글, 첨부는 바이트).
   */
  deleteNode(input: string, expect?: { path: string; baseHash: string }[]): Promise<{ deleted: { path: string; content?: string; data?: Uint8Array }[] }> {
    return this.exclusive(async () => {
      const node = normalizeVaultPath(input).replace(/\.md$/i, "");
      // 다른 창이 만든 하위 파일까지 보고, 돌려줄(되살리기용) 내용은 디스크의 것으로
      await this.scan();
      await this.refreshFiles(nodeFiles(node, this.files.keys()));
      const files = nodeFiles(node, this.files.keys());
      if (files.length === 0) throw new NotFoundError("node_missing", { path: node });
      for (const p of files) if (this.isGenerated(p)) throw new ForbiddenError("generated_delete");
      await this.checkLocks([`${node}.md`, ...files].map((path) => ({ path, leaves: true })));
      // 서버(scoped.ts deleteNode)와 같은 계약: 화면이 지우기 전에 읽은 파일 목록·해시와 디스크가 다르면(다른 창·동기화가 그 사이
      // 쓰거나 하위를 만들었으면) 지우지 않는다. 화면이 모르는 것을 지우면 되돌리기 알림도 그것을 되살리지 못한다.
      // 생성 문서(위키 index·log)는 트리에 있어 화면 목록에 끼지만 파일이 아니라 지우지도 않으므로 대지 않는다
      if (expect) {
        const given = new Map(expect.filter((e) => !this.isGenerated(normalizeVaultPath(e.path))).map((e) => [normalizeVaultPath(e.path), e.baseHash]));
        if (given.size !== files.length || files.some((f) => !given.has(f))) throw new ConflictError(null, "node_children_changed", { path: node });
        for (const f of files) {
          const e = this.files.get(f)!;
          const hash = e.hash ?? (await sha256Hex((await this.store.read(f)) ?? new Uint8Array()));
          if (hash !== given.get(f)) throw new ConflictError(hash, "conflict_path", { path: f });
        }
      }
      const deleted: { path: string; content?: string; data?: Uint8Array }[] = [];
      const md: { path: string; content: string | null }[] = [];
      const attachments: string[] = [];
      for (const p of files) {
        const e = this.files.get(p)!;
        if (e.md) {
          deleted.push({ path: p, content: e.content! });
          md.push({ path: p, content: null });
        } else {
          const data = await this.store.read(p);
          if (data) deleted.push({ path: p, data });
          await this.store.remove(p);
          this.files.delete(p);
          attachments.push(p);
        }
      }
      if (md.length) await this.apply(md, this.author, this.text().commit.nodeDelete(node), "local", attachments);
      this.emit(attachments, "local");
      return { deleted };
    });
  }

  /** 지운 파일 되살리기(노드 삭제 되돌리기): 없는 자리에만 쓴다. 마크다운은 한 기록으로 */
  restoreFiles(files: { path: string; content?: string; data?: Uint8Array }[]): Promise<void> {
    return this.exclusive(async () => {
      const md: { path: string; content: string }[] = [];
      const attachments: string[] = [];
      await this.refreshFiles(files.map((f) => normalizeVaultPath(f.path)));
      await this.checkLocks(files.map((f) => ({ path: normalizeVaultPath(f.path) })));
      // 되살린 뒤의 토픽(지금 토픽 + 함께 되살리는 SCHEMA.md)의 생성 문서(위키 index·log)는 쓰지 않는다. 화면이 지우기 전에
      // 트리의 생성 문서까지 읽어 넘기는데, 그대로 쓰면 저장소에 실제 파일로 남아 토픽이 다시 사라질 때 유령 노트가 된다
      const topics = new Set([...this.topicSet, ...files.map((f) => schemaTopic(normalizeVaultPath(f.path))).filter((t) => t !== null)]);
      for (const f of files) {
        const rel = normalizeVaultPath(f.path);
        const g = generatedKind(rel);
        if (g && topics.has(g.topic)) continue;
        if (this.files.has(rel)) throw new ConflictError(this.files.get(rel)!.hash, "file_exists", { path: rel });
        if (f.content !== undefined) {
          if (!isMarkdown(rel)) throw new PathError("restore_data");
          md.push({ path: rel, content: f.content });
        } else if (f.data) {
          const st = await this.store.write(rel, f.data);
          this.files.set(rel, { path: rel, size: st.size, mtime: st.mtime, md: false, hash: await sha256Hex(f.data) });
          attachments.push(rel);
        }
      }
      if (md.length) await this.apply(md, this.author, md.length === 1 ? this.text().commit.create(md[0].path) : this.text().commit.batch(md.length), "local");
      this.emit(attachments, "local");
    });
  }

  /** 여러 파일을 한 기록으로 옮긴다(데일리 노트 형식 옮기기 등). 링크도 같이 고친다 */
  moveFiles(
    pairs: [string, string][],
    message: string,
    opts: { updateLinks?: boolean } = {},
  ): Promise<{ moved: [string, string][]; linksUpdated: string[]; linkCount: number; linksLeft: string[] }> {
    return this.moveMany(
      pairs.map(([f, t]) => [normalizeVaultPath(f), normalizeVaultPath(t), null]),
      opts,
      message,
    );
  }

  /** dropRank: 이 노트(옮기기 전 경로)의 rank 를 함께 지운다(다른 부모로 옮긴 노드의 노트). node: 통째로 옮기는 노드 */
  private moveMany(
    pairs: [string, string, string | null][],
    opts: { updateLinks?: boolean },
    message: string | null,
    dropRank: string | null = null,
    node: string | null = null,
  ): Promise<{ moved: [string, string][]; linksUpdated: string[]; linkCount: number; linksLeft: string[] }> {
    return this.exclusive(async () => {
      // 링크를 고칠 다른 문서는 아래에서 다시 댄다. 여기서는 새로 생긴 파일·링크를 보고(scan) 옮길 파일을 내용으로 대 본다
      await this.scan();
      await this.refreshFiles(pairs.flatMap(([f, t]) => [f, t]));
      await this.checkLocks([
        ...(node === null ? [] : [{ path: `${node}.md`, leaves: true }]),
        ...pairs.flatMap(([f, t]) => [{ path: f, leaves: true }, { path: t }]),
      ]);
      const targets = new Set<string>();
      for (const [from, to, baseHash] of pairs) {
        if (from === to) throw new PathError("same_path");
        for (const p of [from, to]) {
          if (this.isGenerated(p)) throw new ForbiddenError("generated_move");
          if (isMarkdown(p) !== isMarkdown(from)) throw new PathError("move_kind");
        }
        const cur = this.files.get(from);
        if (!cur) throw new NotFoundError("file_missing", { path: from });
        if (baseHash !== null && cur.md) this.check(from, baseHash);
        if (this.files.has(to) || targets.has(to)) throw new ConflictError(this.files.get(to)?.hash ?? null, "file_exists", { path: to });
        targets.add(to);
      }
      const moves = new Map(pairs.map(([f, t]) => [f, t]));
      const contents = new Map<string, string>();
      for (const [f] of pairs) if (this.files.get(f)!.md) contents.set(f, this.files.get(f)!.content!);
      const changes: { path: string; content: string | null; from?: string }[] = [];
      const linksUpdated: string[] = [];
      let linkCount = 0;
      const linksLeft: string[] = [];
      if (opts.updateLinks !== false) {
        const generated = [...this.topicSet].flatMap(generatedPaths);
        const before = [...this.files.keys(), ...generated];
        const ctx: LinkRewriteContext = { moves, before, after: [...before.filter((p) => !moves.has(p)), ...targets], daily: this.daily() };
        // 링크를 고쳐 쓸 문서는 메모리 본문으로 고치므로 그 문서들을 내용으로 다시 대 본 뒤 고친다
        const linking = this.mdEntries()
          .filter((e) => !moves.has(e.path) && rewriteLinks(e.content!, e.path, e.path, ctx))
          .map((e) => e.path);
        await this.refreshFiles([...linking, ...nodeNotesAbove(linking)]);
        // 잠긴 것은 옮길 수도 그 아래로 옮겨 올 수도 없어, 옮긴 뒤에도 잠긴 노트는 그대로다
        const locked = this.lockedNotes();
        for (const e of this.mdEntries()) {
          const to = moves.get(e.path) ?? e.path;
          let r = rewriteLinks(e.content!, e.path, to, ctx);
          if (r && lockedBy(to, locked) !== null) r = rewriteLinks(e.content!, e.path, to, ctx, true);
          if (!r) continue;
          // 서버의 Vault.batch 와 같은 안전망: 잠금이 달라지면 이 노트는 고치지 않는다
          const same = sameLock(e.content!, r.content);
          if (r.left || !same) linksLeft.push(to);
          if (!r.count || !same) continue;
          if (moves.has(e.path)) contents.set(e.path, r.content);
          else changes.push({ path: e.path, content: r.content });
          linksUpdated.push(to);
          linkCount += r.count;
        }
      }
      if (dropRank !== null && contents.has(dropRank)) contents.set(dropRank, withoutRank(contents.get(dropRank)!));
      // 첨부는 바이트를 옮긴다(기록에는 남지 않는다)
      const attachments = pairs.filter(([f]) => !this.files.get(f)!.md).map(([from, to]) => ({ from, to }));
      const md = pairs.filter(([f]) => contents.has(f)).map(([from, to]) => ({ path: to, content: contents.get(from)!, from }));
      const msg = message ?? (pairs.length === 1 ? this.text().commit.move(pairs[0][0], pairs[0][1]) : this.text().commit.batch(pairs.length));
      await this.apply([...md, ...changes], this.author, msg, "local", undefined, attachments);
      return { moved: pairs.map(([f, t]) => [f, t] as [string, string]), linksUpdated, linkCount, linksLeft };
    });
  }

  /**
   * 첨부 파일(이미지 등) 새로 만들기. 이미 있으면 충돌. 첨부는 변경 기록(스냅샷)에 내용을 남기지 않는다
   * (기록의 스냅샷은 마크다운 원문용이다).
   */
  putFile(input: string, data: Uint8Array): Promise<{ path: string; hash: string }> {
    return this.exclusive(async () => {
      const rel = normalizeVaultPath(input);
      if (isMarkdown(rel)) throw new PathError("markdown_use_write");
      if (this.isGenerated(rel)) throw new ForbiddenError("generated_path");
      await this.refreshFiles([rel]);
      await this.checkLocks([{ path: rel }]);
      if (this.files.has(rel)) throw new ConflictError(this.files.get(rel)!.hash, "file_exists", { path: rel });
      const st = await this.store.write(rel, data);
      const hash = await sha256Hex(data);
      this.files.set(rel, { path: rel, size: st.size, mtime: st.mtime, md: false, hash });
      this.emit([rel], "local");
      return { path: rel, hash };
    });
  }

  /** 첨부 내용 교체: 같은 경로에 새 바이트(지금 해시가 baseHash 여야 한다). 옛 내용은 기록에 남지 않는다 */
  replaceFile(input: string, data: Uint8Array, baseHash: string): Promise<{ path: string; hash: string }> {
    return this.attachmentChange(input, baseHash, data).then((hash) => ({ path: normalizeVaultPath(input), hash: hash! }));
  }

  /**
   * 첨부 하나를 지우거나(data null) 내용을 바꾼다. 다른 창·앱 밖에서 먼저 바뀌었으면(저장소에서 다시 읽은 해시가 baseHash 와
   * 다르면) 충돌. 돌려주는 것은 새 해시(지웠으면 null)
   */
  private attachmentChange(input: string, baseHash: string, data: Uint8Array | null): Promise<string | null> {
    return this.exclusive(async () => {
      const rel = normalizeVaultPath(input);
      if (isMarkdown(rel)) throw new PathError("markdown_use_write");
      if (this.isGenerated(rel)) throw new ForbiddenError("generated_path");
      await this.refreshFiles([rel]);
      const cur = this.files.get(rel);
      if (!cur) throw new NotFoundError("file_missing", { path: rel });
      await this.checkLocks([{ path: rel }]);
      const hash = cur.hash ?? (await sha256Hex((await this.store.read(rel)) ?? new Uint8Array()));
      cur.hash = hash;
      if (hash !== baseHash) throw new ConflictError(hash, "conflict_path", { path: rel });
      if (data === null) {
        await this.store.remove(rel);
        this.files.delete(rel);
        this.emit([rel], "local");
        return null;
      }
      const st = await this.store.write(rel, data);
      const next = await sha256Hex(data);
      this.files.set(rel, { path: rel, size: st.size, mtime: st.mtime, md: false, hash: next });
      this.emit([rel], "local");
      return next;
    });
  }

  async setTask(input: string, line: number, done: boolean, baseHash: string): Promise<LocalDoc> {
    const doc = await this.read(input);
    if (doc.hash !== baseHash) throw new ConflictError(doc.hash);
    const next = setTaskState(doc.content, line, done);
    if (next === null) throw new PathError("not_task", { line });
    return this.write(doc.path, next, baseHash, this.text().commit.task(done, doc.path));
  }

  async rollback(input: string, rev: string, baseHash: string | null): Promise<LocalDoc> {
    const rel = normalizeVaultPath(input);
    const old = await this.revision(rel, rev);
    if (old === null) throw new NotFoundError("rev_deleted");
    return this.write(rel, old, baseHash, this.text().commit.restore(rel, rev.slice(0, 7)));
  }

  /** 새 위키 토픽: 이름은 워크스페이스/토픽(워크스페이스 바로 아래 노드) */
  async createTopic(name: string): Promise<{ topic: string; schema: string }> {
    const topic = normalizeVaultPath(name.trim());
    if (!isTopicName(topic)) throw new PathError("topic_name");
    if (this.topicSet.has(topic)) throw new ConflictError(null, "topic_exists");
    const schema = `${topic}/SCHEMA.md`;
    await this.write(schema, schemaTemplate(topic, vaultLanguage(this.settings())), null, this.text().commit.createTopic(topic));
    return { topic, schema };
  }

  // ── 휴지통 ──

  /** 기록마다 지운 마크다운과 지우기 직전 해시(오래된 것부터). 기록이 늘었을 때만 다시 만든다 */
  private deletionCache: { length: number; list: { entry: JournalEntry; deleted: Map<string, string> }[] } | null = null;

  private deletions() {
    if (this.deletionCache?.length === this.journal.length) return this.deletionCache.list;
    const last = new Map<string, string | null>();
    /** 경로별 마지막 짝짓기 열쇠(edited 줄을 뺀 내용의 해시, 없으면 내용 해시) */
    const lastKey = new Map<string, string | null>();
    const list: { entry: JournalEntry; deleted: Map<string, string> }[] = [];
    for (const e of this.journal) {
      const deleted = new Map<string, string>();
      const deletedKey = new Map<string, string>();
      const added: { path: string; key: string }[] = [];
      for (const f of e.files) {
        // 앱 안의 이동(R)은 지운 것이 아니다. 지우기 직전 내용을 모르는 삭제(기록 전에 사라진 파일)는 되살릴 수 없어 뺀다
        const before = last.get(f.path);
        if (f.status === "D" && before) {
          deleted.set(f.path, before);
          deletedKey.set(f.path, lastKey.get(f.path) ?? before);
        }
        if (f.status === "A" && f.hash) added.push({ path: f.path, key: f.body ?? f.hash });
        if (f.from) {
          last.set(f.from, null);
          lastKey.set(f.from, null);
        }
        last.set(f.path, f.hash);
        lastKey.set(f.path, f.hash && (f.body ?? f.hash));
      }
      // 동기화로 받은 이름 바꾸기·앱 밖(Finder 등) 이름 바꾸기는 한 기록 안의 지우기(D)와 같은 내용의 만들기(A)로 남는다.
      // 해시마다 지운 것과 만든 것을 경로 순으로 하나씩 짝지어 짝이 난 지우기는 이동으로 본다(남는 것은 지운 것).
      // 빈 노트는 서로 구별되지 않으므로 짝짓지 않는다(지운 빈 노트가 숨으면 안 된다). 견주는 것은 edited 줄을 뺀 내용이다
      const pending = new Map<string, string[]>();
      for (const f of [...added].sort((a, b) => a.path.localeCompare(b.path))) {
        if (f.key !== EMPTY_HASH) pending.set(f.key, [...(pending.get(f.key) ?? []), f.path]);
      }
      for (const p of [...deleted.keys()].sort((a, b) => a.localeCompare(b))) {
        const to = pending.get(deletedKey.get(p)!);
        if (to?.length) {
          to.shift();
          deleted.delete(p);
        }
      }
      if (deleted.size) list.push({ entry: e, deleted });
    }
    this.deletionCache = { length: this.journal.length, list };
    return list;
  }

  /** 지금 있는 경로(trashKey: 대소문자·NFC/NFD 를 가리지 않는다 — macOS·Windows 에서는 같은 파일이다) */
  private takenKeys(): Set<string> {
    return new Set([...this.files.keys()].map(trashKey));
  }

  /** only: 되살릴 때 화면이 본 노트(지금 그 자리에 파일이 생겼어도 그대로 두고 자리를 따로 정한다) */
  private trashItem(d: { entry: JournalEntry; deleted: Map<string, string> }, folder: string, taken: Set<string>, only?: Set<string>): TrashItem | null {
    const keep = (p: string) => inTrashScope(p, folder) && !isVaultSettingsPath(p) && !this.isGenerated(p);
    const md = [...d.deleted.keys()].filter(keep);
    if (!md.length) return null;
    const attachments = (d.entry.attachments ?? []).filter(keep);
    const node = trashHead([...md, ...attachments], (dir) => ![...taken].some((p) => p.startsWith(trashKey(dir) + "/")));
    const notes = only ? md.filter((p) => only.has(p)) : md.filter((p) => !taken.has(trashKey(p)));
    if (!notes.length) return null;
    return {
      id: d.entry.id,
      date: d.entry.date,
      author: d.entry.author,
      node,
      notes: trashOrder(notes, node),
      attachments: [],
      lost: attachments.filter((p) => !taken.has(trashKey(p))).length,
    };
  }

  /**
   * 휴지통: 지운 기록 중 지금 볼트에 없는 마크다운이 남은 것(최근 것부터). folder 를 주면 그 워크스페이스 안만.
   * cursor 는 앞 쪽에서 돌려준 next(그 쪽에서 마지막으로 훑은 기록 id) — 그보다 오래된 것부터 읽으므로 쪽 사이에 새로
   * 지워도 겹치지 않는다
   */
  trash(opts: { folder?: string; cursor?: string; limit?: number } = {}): TrashPage {
    const folder = normalizeFolder(opts.folder);
    const limit = Math.min(Math.max(opts.limit ?? TRASH_PAGE, 1), 200);
    const list = this.deletions();
    const taken = this.takenKeys();
    const items: TrashItem[] = [];
    // 기록 id 는 시각 순으로 정렬된다. 목록에서 못 찾으면(다른 창이 기록을 다시 읽음 등) id 로 대 본다
    let i = list.length - 1;
    if (opts.cursor) {
      const at = list.findIndex((d) => d.entry.id === opts.cursor);
      if (at >= 0) i = at - 1;
      else while (i >= 0 && list[i].entry.id >= opts.cursor) i--;
    }
    for (; i >= 0 && items.length < limit; i--) {
      const item = this.trashItem(list[i], folder, taken);
      if (item) items.push(item);
    }
    return { items, next: i >= 0 ? list[i + 1].entry.id : null };
  }

  private deletion(id: string) {
    const d = this.deletions().find((x) => x.entry.id === id);
    if (!d) throw new NotFoundError("rev_missing", { rev: id });
    return d;
  }

  /** 지우기 직전 내용(휴지통 미리보기) */
  async trashPreview(id: string, input: string): Promise<string> {
    const rel = normalizeVaultPath(input);
    const hash = this.deletion(id).deleted.get(rel);
    if (!hash) throw new NotFoundError("rev_doc_missing", { path: rel });
    const content = await this.store.readMeta(objectName(hash));
    if (content === null) throw new NotFoundError("rev_content_gone");
    return content;
  }

  /**
   * 휴지통에서 되살리기: 그 기록에서 지운 노트(paths: 화면이 본 것, 없으면 지금 없는 것 전부)를 지우기 직전 내용으로
   * 한 기록에 만든다(노드는 통째로). 그 사이 자리에 다른 파일이 생겼으면 덮어쓰지 않고 " 2"…(restoreTargets).
   * 그 자리에 이미 같은 내용이 있으면(다른 창에서 먼저 되살림) 건너뛴다. restored: [원래 경로, 만든 경로]
   */
  restoreTrash(id: string, paths?: string[]): Promise<{ restored: [string, string][]; lost: number }> {
    return this.exclusive(async () => {
      // 다른 창이 그 자리에 만든 파일도 보고 자리를 정한다
      await this.scan();
      const d = this.deletion(id);
      const only = paths ? new Set(paths.map((p) => normalizeVaultPath(p))) : undefined;
      const found = this.trashItem(d, "", this.takenKeys(), only);
      const contents = new Map<string, string>();
      for (const p of found?.notes ?? []) {
        const content = await this.store.readMeta(objectName(d.deleted.get(p)!));
        if (content === null) throw new NotFoundError("rev_content_gone");
        // 되살리면 수정 시각이 새로 적히므로 그 줄은 빼고 견준다
        const cur = this.files.get(p)?.content;
        if (cur === undefined || !sameExceptEdited(cur, content)) contents.set(p, content);
      }
      if (!found || !contents.size) throw new NotFoundError("trash_empty");
      const item = { ...found, notes: found.notes.filter((p) => contents.has(p)) };
      // 목록이 모르는 같은 파일(파일 시스템이 다른 이름을 같은 파일로 보는 경우)도 실제로 읽어 보고 다음 이름으로 넘긴다 —
      // 일반 쓰기(write)와 같은 방식. 덮어쓰지 않는다
      const taken = [...this.files.keys()];
      let targets = restoreTargets(item.notes, item.node, taken);
      for (;;) {
        const hit: string[] = [];
        for (const t of targets.values()) if (!this.files.has(t) && (await this.store.read(t)) !== null) hit.push(t);
        if (!hit.length) break;
        taken.push(...hit);
        targets = restoreTargets(item.notes, item.node, taken);
      }
      const changes = item.notes.map((p) => ({ path: targets.get(p)!, content: contents.get(p)! }));
      await this.checkLocks(changes.map((c) => ({ path: c.path })));
      await this.apply(changes, this.author, this.text().commit.restoreDeleted(item.node ?? item.notes[0].replace(/\.md$/i, "")), "local");
      return { restored: item.notes.map((p) => [p, targets.get(p)!] as [string, string]), lost: item.lost };
    });
  }

  // ── 안 쓰는 첨부 정리 ──

  /** 볼트·휴지통의 글을 모두 훑는다. 잠금(exclusive) 안에서 부른다 */
  private async attachmentUse(): Promise<{ use: AttachmentUse; unreadable: UnreadableFile[] }> {
    await this.scan();
    const use = new AttachmentUse(this.files.keys());
    const unreadable: UnreadableFile[] = [];
    let last = performance.now();
    // 화면이 멈추지 않게 가끔 쉰다
    const breathe = async () => {
      if (performance.now() - last < 30) return;
      await new Promise((r) => setTimeout(r));
      last = performance.now();
    };
    const bytes = async (p: string) => {
      const data = await this.store.read(p).catch(() => null);
      try {
        if (data === null) throw new Error("not read");
        await use.addStream(() => [data], p, breathe);
      } catch {
        unreadable.push({ path: p, reason: "failed" });
      }
    };
    for (const e of this.files.values()) {
      // U+FFFD 는 UTF-8 로 풀지 못한 글자일 수 있다 — 원래 바이트로 다시 본다
      if (e.content !== undefined && !e.content.includes("\ufffd")) use.add(e.content, e.path);
      else if (e.md || isTextAttachment(e.path)) await bytes(e.path);
      await breathe();
    }
    // 색인에 들지 못한 노트(읽기에 실패했거나 볼트 경로로 쓸 수 없는 이름)도 본다
    for (const e of await this.store.list()) if (isMarkdown(e.path) && !this.files.has(e.path) && !this.isGenerated(e.path)) await bytes(e.path);
    const taken = this.takenKeys();
    for (const d of this.deletions()) {
      for (const p of this.trashItem(d, "", taken)?.notes ?? []) {
        use.addNotePath(p);
        const content = await this.store.readMeta(objectName(d.deleted.get(p)!));
        if (content !== null) use.add(content, p);
        await breathe();
      }
    }
    return { use, unreadable };
  }

  private unusedIn(use: AttachmentUse, folder: string): UnusedAttachment[] {
    const now = Date.now();
    const locked = this.lockedNotes();
    const out: UnusedAttachment[] = [];
    for (const { path, size, mtime } of this.files.values()) {
      if (use.has(path) || !isCleanupCandidate({ path, size, mtime: Math.max(mtime, this.arrived.get(path) ?? mtime) }, { folder, now, wiki: this })) continue;
      // 잠긴 노드의 것은 지울 수 없다
      if (lockedBy(path, locked) !== null) continue;
      // 첨부는 변경 기록에 내용을 남기지 않는다
      out.push({ path, size, mtime, restorable: false });
    }
    return sortUnused(out);
  }

  /** 어디에서도 쓰지 않는 첨부(unusedAttachments.ts). folder 를 주면 그 안의 것만 보이되 쓰는지는 볼트 전체에서 본다 */
  unusedAttachments(opts: { folder?: string } = {}): Promise<UnusedReport> {
    const folder = normalizeFolder(opts.folder);
    return this.exclusive(async () => {
      const { use, unreadable } = await this.attachmentUse();
      return { checkedAt: new Date().toISOString(), folder: folder || null, items: unreadable.length ? [] : this.unusedIn(use, folder), unreadable };
    });
  }

  /** 고른 첨부를 다시 판정하고 여전히 안 쓰는 것만 지운다. 판정과 삭제가 한 잠금 안이라 사이에 끼는 저장이 없다 */
  deleteUnusedAttachments(files: UnusedAttachment[]): Promise<UnusedDeleteResult> {
    return this.exclusive(async () => {
      const { use, unreadable } = await this.attachmentUse();
      if (unreadable.length) throw new ConflictError(null, "unused_unreadable", { path: unreadable[0].path });
      const now = new Map(this.unusedIn(use, "").map((f) => [f.path, f]));
      const deleted: string[] = [];
      const kept: string[] = [];
      for (const f of new Map(files.map((x) => [x.path, x])).values()) {
        const cur = now.get(f.path);
        // 훑거나 앞의 것을 지우는 사이 다른 창이 잠갔을 수 있다
        const free =
          cur !== undefined &&
          sameAttachment(cur, f) &&
          (await this.checkLocks([{ path: f.path, leaves: true }]).then(
            () => true,
            (e) => {
              if (e instanceof ForbiddenError) return false;
              throw e;
            },
          ));
        if (free) await this.store.remove(f.path).catch(() => undefined);
        if (!free || (await this.store.read(f.path)) !== null) {
          kept.push(f.path);
          continue;
        }
        this.files.delete(f.path);
        deleted.push(f.path);
      }
      this.emit(deleted, "local");
      return { deleted, kept };
    });
  }

  // ── 동기화용 ──

  /** 동기화 대상 파일(자동 생성 문서 제외)의 현재 해시. 첨부는 이때 처음 해시한다. */
  async snapshot(): Promise<Map<string, { hash: string; md: boolean }>> {
    return (await this.snapshotAt()).files;
  }

  /** snapshot 과, 그때까지의 마지막 기록. 뒤에 followNotes 로 이 자리부터 노트를 따라간다 */
  snapshotAt(): Promise<{ files: Map<string, { hash: string; md: boolean }>; mark: string }> {
    return this.exclusive(async () => {
      await this.scan();
      // 다른 창에서 한 이동은 이 창의 메모리에 없다. 이 창에는 지우고 만든 것으로만 보인다
      const now = await this.readJournal();
      if (now.size !== this.journalSize) {
        this.journal = now.entries;
        this.journalSize = now.size;
        this.gap ||= now.gap;
        for (const e of now.entries) for (const f of e.files) if (f.hash) this.knownObjects.add(f.hash);
      }
      // 기록이 비었거나 끝이 빠졌으면 자리를 새로 만든다. 빠진 것 앞을 가리키면 다음 동기화가 거기를 넘지 못한다
      if (this.journal.length === 0 || this.gap)
        await this.append({ id: newId(Date.now()), date: new Date().toISOString(), author: SYNC_AUTHOR, message: "", files: [] });
      const out = new Map<string, { hash: string; md: boolean }>();
      for (const e of this.files.values()) {
        if (e.hash === null) {
          const data = await this.store.read(e.path);
          if (data === null) continue;
          e.hash = await sha256Hex(data);
        }
        out.set(e.path, { hash: e.hash, md: e.md });
      }
      return { files: out, mark: this.journal.at(-1)!.id };
    });
  }

  /** 노트들이 until 까지 어디로 갔는가. 알 수 없는 것은 결과에 없다 */
  follow(starts: readonly TrailStart[], until: string): Map<string, Trail> {
    return followNotes(this.journal, starts, until);
  }

  /** after 때 path 에 있던 노트가 아직 거기 있으면 지금 내용. 옮겼거나 지웠으면(그 자리에 새 노트가 있어도) null */
  readSame(path: string, after: string, hash: string): Promise<LocalDoc | null> {
    return this.exclusive(async () => {
      // after 는 방금 만든 목록의 자리라 끝에 가깝다. 노트마다 부르므로 기록 전체를 훑지 않는다
      let from = this.journal.length - 1;
      while (from >= 0 && this.journal[from]!.id !== after) from--;
      if (from < 0) return null;
      const recent = this.journal.slice(from);
      const at = followNotes(recent, [{ path, after, hash }], recent.at(-1)!.id).get(path)?.at;
      const e = this.files.get(path);
      return at === path && e?.md ? { path, content: e.content!, hash: e.hash! } : null;
    });
  }

  /**
   * 동기화로 받은 내용을 반영한다. expect(스냅샷 때 해시, 없던 파일이면 null)가 지금과 다르면
   * 그 사이 이 기기에서 바뀐 것이므로 건너뛴다(다음 동기화에서 다시 비교). 반영한 경로를 돌려준다.
   * 「지금」은 디스크로 다시 대 본다 — 같은 폴더를 연 다른 창이 그 사이 저장했으면 메모리는 모른다(refreshFiles).
   */
  applySync(changes: { path: string; data: Uint8Array | null; expect: string | null }[], message: string): Promise<string[]> {
    return this.exclusive(async () => {
      const applied: string[] = [];
      // 지우기가 먼저다. 가리지 않는 디스크에서는 지울 `A.md` 가 새로 받을 `a.md` 로도 읽혀, 그 자리는 여기서 대 보지 않고 쓰기 직전에 본다
      const gone = new Set(changes.filter((c) => c.data === null).map((c) => foldPath(normalizeVaultPath(c.path))));
      const ordered = [...changes.filter((c) => c.data === null), ...changes.filter((c) => c.data !== null)];
      await this.refreshFiles(
        ordered.filter((c) => c.data === null || c.expect !== null || !gone.has(foldPath(normalizeVaultPath(c.path)))).map((c) => normalizeVaultPath(c.path)),
      );
      const md: { path: string; content: string | null }[] = [];
      for (const c of ordered) {
        const rel = normalizeVaultPath(c.path);
        if (this.isGenerated(rel)) continue;
        const cur = this.files.get(rel);
        let curHash = cur ? cur.hash : null;
        if (cur && curHash === null) {
          const data = await this.store.read(rel);
          curHash = data ? await sha256Hex(data) : null;
        }
        if (curHash !== c.expect || (c.data === null && !cur)) continue;
        if (isMarkdown(rel)) {
          md.push({ path: rel, content: c.data === null ? null : fromUtf8(c.data) });
        } else if (c.data === null) {
          await this.store.remove(rel);
          this.files.delete(rel);
        } else {
          if (!cur && (await this.store.read(rel)) !== null) continue;
          const st = await this.store.write(rel, c.data);
          this.files.set(rel, { path: rel, size: st.size, mtime: st.mtime, md: false, hash: await sha256Hex(c.data) });
        }
        applied.push(rel);
      }
      const skipped = md.length ? await this.apply(md, SYNC_AUTHOR, message, "sync") : new Set<string>();
      this.emit(
        applied.filter((p) => !isMarkdown(p)),
        "sync",
      );
      return applied.filter((p) => !skipped.has(p));
    });
  }

  /** 내용 해시로 예전 내용을 찾는다(지금 파일 또는 이력 스냅샷). 3방향 병합의 기준 내용에 쓴다. */
  async contentByHash(hash: string): Promise<string | null> {
    for (const e of this.files.values()) if (e.hash === hash && e.content !== undefined) return e.content;
    return this.store.readMeta(objectName(hash));
  }

  /** 지금 내용을 스냅샷으로 남긴다(동기화 기준점이 된 문서: 나중에 3방향 병합의 기준으로 쓴다). */
  preserve(paths: string[]): Promise<void> {
    return this.exclusive(async () => {
      for (const p of paths) {
        const e = this.files.get(p);
        if (e?.md && e.hash && e.content !== undefined) await this.saveObject(e.hash, e.content);
      }
    });
  }

  fileUrl(path: string): string | null {
    return this.store.fileUrl?.(path) ?? null;
  }
}
