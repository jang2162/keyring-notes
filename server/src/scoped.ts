import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atLeast, foldPath, levelOf, type Level, type Policy, type Principal } from "./access.js";
import { agentText, type AgentLang } from "./agentText.js";
import type { ConfigStore } from "./config.js";
import type { Author, CommitInfo } from "./git.js";
import {
  linkingDocs,
  headings,
  linkGraph,
  lockedBy,
  lintVault,
  normalizeFolder,
  parseFrontmatter,
  parseWidget,
  resolveLink,
  runWidget,
  section,
  setTaskState,
  sourceRefs,
  anchorExists,
  mentionNames,
  propertyStats,
  type PropertyStat,
  unlinkedMentions,
  type Mention,
  wikilinkTargets,
  type DocEdit,
  type GraphData,
  type Heading,
  type LineRange,
  type LockRole,
  type LinkRow,
  type LintReport,
  type Section,
  type WidgetResult,
  isVaultSettingsPath,
  isTopicName,
  translate,
  nodeExportPaths,
  nodeFiles,
  moveNodePath,
  noteTreeMeta,
  parentNode,
  withoutRank,
  editedStamp,
  sameExceptEdited,
  VAULT_SETTINGS_PATH,
  inTrashScope,
  restoreTargets,
  trashHead,
  trashKey,
  trashOrder,
  TRASH_PAGE,
  type TrashItem,
  type TrashPage,
  hasAllTags,
  parseSearchQuery,
  searchHit,
  type SearchHit,
  type ZipEntry,
  isTextAttachment,
  type UnusedAttachment,
  type UnusedDeleteResult,
  type UnusedReport,
} from "@keyring-notes/core";
import { BLOB_INDEX } from "./blobs.js";
import type { DocMeta, NoteIndex } from "./noteindex.js";
import type { ReviewQueue } from "./review.js";
import type { SemanticIndex } from "./embeddings.js";
import { isMarkdown, normalizeVaultPath, PathError } from "./paths.js";
import { fileChunks, SMALL_FILE, type TrashedFile, UnusedCleaner } from "./unused.js";
import { isSchemaPath, schemaTemplate, type Wiki } from "./wiki.js";
import {
  ConflictError,
  ForbiddenError,
  hashContent,
  NotFoundError,
  type Action,
  type BatchResult,
  type Doc,
  type LinkUpdateOptions,
  type Listings,
  type Op,
  type TreeNode,
  type Vault,
} from "./vault.js";

export type { LintIssue, LintKind, LintReport } from "@keyring-notes/core";

export interface FileState {
  path: string;
  hash: string | null;
  movedTo?: string;
  /** 이 노트를 잠근 노트(맨 위 것). 상위가 잠갔으면 이 노트의 해시는 그대로다 */
  locked?: string;
}

export interface PendingInfo {
  proposal: string;
  message: string;
}

const ACTION_LEVEL: Record<Action, Level> = {
  create: "append",
  append: "append",
  modify: "write",
  delete: "delete",
};

export type { SearchHit };

const SETTINGS_FOLDED = foldPath(VAULT_SETTINGS_PATH);

/**
 * 사람만 고치는 파일(공통 설정, 토픽의 SCHEMA.md)의 대소문자·정규화만 다른 철자. 대소문자를 가리지 않는 볼륨에서는
 * `Keyring-Settings.md` 로 만든 파일을 서버가 공통 설정으로 읽고(Vault.sharedSettings), `schema.md` 가 그 노드를 위키 토픽으로
 * 만든다(Wiki.prepare). 파일이 이미 있으면 Vault 의 철자 대조(spelledAsOnDisk)가 막지만, 아직 없을 때 다른 철자로 만드는 것은 여기서만 막힌다.
 * 대소문자를 가리는 볼륨에서는 다른 파일인데도 함께 막힌다(볼륨을 가려 판정하지 않는다).
 * 규칙으로 정하는 권한이 아니라 AccessPolicy 의 접어 견주기와 따로 둔다 — 에이전트 규칙이 무엇이든 적용된다
 */
function isHumanOnlyAlias(rel: string): boolean {
  const folded = foldPath(rel);
  return folded === SETTINGS_FOLDED || /^[^/]+\/[^/]+\/schema\.md$/.test(folded);
}

/**
 * 에이전트가 경로에 갖는 단계. 위키 SCHEMA.md와 모든 기기 공통 설정 파일(서버의 링크 해석·데일리 판정을 바꾼다)은 사람만 고친다 —
 * 에이전트 규칙이 무엇이든 읽기까지만. ScopedVault 와 검토 승인(ReviewQueue.approve)이 같은 판정을 쓴다
 */
export function agentLevel(policy: Policy, relPath: string): Level {
  const level = policy.level(relPath);
  if (!atLeast(level, "append")) return level;
  if (isSchemaPath(relPath) || isVaultSettingsPath(relPath) || isHumanOnlyAlias(relPath)) return "read";
  return level;
}

/** 연산마다 경로의 최소 권한을 먼저 확인한다. 연산 종류별 정확한 권한은 계획 단계의 guard(opGuard)가 본다 */
export function checkOpLevels(ops: Op[], level: (rel: string) => Level): void {
  const require = (rel: string, need: Level) => {
    // 숨김 경로는 존재 여부와 상관없이 같은 메시지를 낸다.
    if (!atLeast(level(rel), need)) throw new ForbiddenError("forbidden_level", { level: level(rel), path: rel });
  };
  for (const op of ops) {
    if (!op || typeof op !== "object") throw new PathError("op_invalid");
    if (op.op === "move") {
      require(normalizeVaultPath(op.from), "delete");
      require(normalizeVaultPath(op.to), "append");
    } else if (op.op === "put") {
      require(normalizeVaultPath(op.path), "append");
    } else if (op.op === "write" || op.op === "append" || op.op === "edit" || op.op === "delete") {
      require(normalizeVaultPath(op.path), op.op === "delete" ? "delete" : "append");
    } else {
      throw new PathError("op_unknown", { op: String((op as { op: unknown }).op) });
    }
  }
}

/** Vault.batch 의 guard: 계획 단계의 동작(만들기·고치기·지우기)마다 필요한 단계를 본다 */
export function opGuard(level: (rel: string) => Level): (action: Action, rel: string) => void {
  return (action, rel) => {
    const need = ACTION_LEVEL[action];
    if (!atLeast(level(rel), need)) {
      const appendOnly = action === "modify" && level(rel) === "append";
      throw new ForbiddenError(appendOnly ? "forbidden_append_only" : "forbidden_need", { level: need, path: rel });
    }
  };
}

export interface Outline {
  path: string;
  hash: string;
  lines: number;
  bytes: number;
  frontmatter: Record<string, unknown> | null;
  frontmatterError?: string;
  headings: Heading[];
  /** 위키링크 대상. 보이지 않거나 없는 문서는 path가 null로, 둘을 구분하지 않는다. */
  links: { target: string; path: string | null }[];
}

/**
 * 권한 계층. REST와 MCP는 모두 이 클래스를 거쳐서만 볼트에 닿는다.
 * 숨김 경로는 "없는 문서"와 같은 응답을 돌려줘 존재 여부도 드러내지 않는다.
 */
export class ScopedVault {
  constructor(
    private vault: Vault,
    readonly principal: Principal,
    private index: NoteIndex,
    private wiki?: Wiki,
    private review?: ReviewQueue,
    private semanticIndex?: SemanticIndex,
    /** 하위 토큰 발급(issueToken 류)에 쓴다. 없으면 그 메서드들은 소유자와 같이 거부한다 */
    private tokens?: Pick<ConfigStore, "createChild" | "childrenOf" | "rotateChild" | "removeChild" | "lastUsed">,
  ) {}

  /** 에이전트에게 가는 글의 언어(서버 설정) */
  agentLang: AgentLang = "en";

  get author(): Author {
    return { name: this.principal.name, email: this.principal.email };
  }

  level(relPath: string): Level {
    return this.principal.kind === "agent" ? agentLevel(this.principal.policy, relPath) : levelOf(this.principal, relPath);
  }

  /**
   * 링크 해석 옵션: 워크스페이스별 데일리 설정(공통 설정 파일)과 링크를 쓴 문서(같은 워크스페이스 먼저).
   * 링크는 늘 읽는 사람에게 보이는 문서 안에서만 해석한다(부르는 쪽이 보이는 경로 목록을 넘긴다)
   */
  private linkOpts(from: string) {
    return { daily: this.vault.daily(), from };
  }

  private canRead(relPath: string): boolean {
    return atLeast(this.level(relPath), "read");
  }

  /** 읽기 권한 확인. 숨김이면 없는 문서와 같은 오류를 낸다. */
  private requireRead(input: string): string {
    const rel = normalizeVaultPath(input);
    if (!this.canRead(rel)) throw new NotFoundError("doc_missing", { path: rel });
    return rel;
  }

  private filterTree(nodes: TreeNode[]): TreeNode[] {
    if (this.principal.kind === "owner") return nodes;
    const policy = this.principal.policy;
    const out: TreeNode[] = [];
    for (const n of nodes) {
      if (n.type === "dir") {
        if (!policy.mayContainVisible(n.path)) continue;
        const children = this.filterTree(n.children ?? []);
        if (this.canRead(n.path) || children.length > 0) out.push({ ...n, children });
      } else if (this.canRead(n.path)) {
        out.push(n);
      }
    }
    return out;
  }

  /** 파일 트리(볼 수 있는 것만). 문서에는 아이콘·하위 정렬·커스텀 순서 키·수정 시각을 붙인다(withMeta) */
  async tree(folder?: string): Promise<TreeNode[]> {
    let nodes = this.withMeta(this.filterTree(await this.vault.tree()));
    if (folder && normalizeFolder(folder)) {
      const f = normalizeFolder(folder);
      const find = (ns: TreeNode[]): TreeNode[] | null => {
        for (const n of ns) {
          if (n.type !== "dir") continue;
          if (n.path === f) return n.children ?? [];
          if (f.startsWith(n.path + "/")) return find(n.children ?? []);
        }
        return null;
      };
      const found = find(nodes);
      if (!found) throw new NotFoundError("folder_missing", { path: f });
      nodes = found;
    }
    return nodes;
  }

  /** 문서 노드에 색인의 프런트매터(icon·sort·rank·folder·locked·edited)와 파일 시각을 붙인다. edited 가 없으면 색인의 파일 시각 */
  private withMeta(nodes: TreeNode[]): TreeNode[] {
    const metas = new Map<string, Pick<TreeNode, "icon" | "sort" | "rank" | "edited" | "folder" | "locked">>();
    for (const d of this.index.docs()) metas.set(d.path, noteTreeMeta(d.frontmatter, d.mtime, d.locked));
    const walk = (ns: TreeNode[]): TreeNode[] =>
      ns.map((n) => (n.type === "dir" ? { ...n, children: walk(n.children ?? []) } : metas.has(n.path) ? { ...n, ...metas.get(n.path) } : n));
    return metas.size ? walk(nodes) : nodes;
  }

  /** 읽을 수 있는 문서 목록(평면). */
  async documents(folder?: string): Promise<{ path: string; access: Level }[]> {
    const f = normalizeFolder(folder);
    return (await this.visibleMarkdown()).filter((p) => !f || p.startsWith(f + "/")).map((p) => ({ path: p, access: this.level(p) }));
  }

  private async visibleMarkdown(): Promise<string[]> {
    return (await this.vault.markdownPaths()).filter((p) => this.canRead(p));
  }

  /**
   * 요청 경로가 가리키는 위키 생성 문서(index·log)의 경로(위키가 아는 철자), 아니면 null. 유니코드 정규화만 다른 철자도 같은
   * 문서다 — 디스크의 생성 문서는 숨김 문서까지 든 소유자용이라, 글자 그대로만 견주면 정규화가 다른 철자로 온 에이전트에게
   * 그 파일이 그대로 나간다(Vault 의 철자 대조는 정규화만 다른 철자를 같은 파일로 연다)
   */
  private generatedDoc(rel: string): string | null {
    return this.wiki?.generatedPath(rel) ?? null;
  }

  async read(input: string): Promise<Doc & { generated?: true }> {
    const rel = this.requireRead(input);
    const generated = this.generatedDoc(rel);
    if (generated !== null && this.wiki) {
      // 위키 index·log는 읽는 사람이 볼 수 있는 문서만으로 다시 만든다.
      const content = this.principal.kind === "owner" ? (await this.vault.read(rel)).content : await this.wiki.render(generated, (p) => this.canRead(p));
      return { path: rel, content, hash: hashContent(content), generated: true };
    }
    return this.vault.read(rel);
  }

  /**
   * 열어 둔 노트들의 지금 해시(없으면 null, 옮겼으면 옮겨 간 자리). 화면이 본문을 다시 읽기 전에 견준다.
   * 옮겨 간 자리는 권한으로 거르지 않으므로 소유자만
   */
  async fileStates(inputs: string[]): Promise<FileState[]> {
    if (this.principal.kind !== "owner") throw new ForbiddenError("events_owner_only");
    const out: FileState[] = [];
    // 화면이 잠금을 읽는 트리와 같은 색인으로 답한다
    const lockedNotes = this.index.lockedNotes();
    for (const input of inputs) {
      const lock = lockedBy(input, lockedNotes);
      const locked = lock === null ? {} : { locked: lock };
      try {
        // 첨부의 해시는 노드를 지울 때 물은 것과 견준다
        out.push({ path: input, hash: isMarkdown(input) ? (await this.read(input)).hash : hashContent((await this.readRaw(input)).data), ...locked });
      } catch (e) {
        if (!(e instanceof NotFoundError)) throw e;
        const movedTo = await this.vault.movedTo(input);
        out.push({ path: input, hash: null, ...(movedTo ? { movedTo } : {}), ...locked });
      }
    }
    return out;
  }

  async readRaw(input: string) {
    const rel = this.requireRead(input);
    if (this.generatedDoc(rel) !== null) {
      const doc = await this.read(rel);
      return { path: rel, data: Buffer.from(doc.content) };
    }
    return this.vault.readRaw(rel);
  }

  /**
   * 노드를 ZIP 으로 내보낼 때 담을 것: 노트·하위·첨부와 그 노트들이 가리키는 노드 밖 첨부(nodeExportPaths). 링크도 보이는 파일로만
   * 풀므로 숨긴 첨부를 가리키는 링크는 없는 파일을 가리키는 링크와 같다 — 빠진 것이 있다고 알리지 않는다.
   * 숨긴 노드는 없는 노드와 같은 오류다
   */
  async exportNode(input: string): Promise<{ node: string; entries: AsyncIterable<ZipEntry> }> {
    const node = normalizeVaultPath(input).replace(/\.md$/i, "");
    const listings: Listings = new Map();
    const gone = (e: unknown) => {
      if (e instanceof NotFoundError) return null;
      throw e;
    };
    const content = (p: string) => (this.generatedDoc(p) !== null ? this.read(p) : this.vault.read(this.requireRead(p), listings)).then((d) => d.content, gone);
    const paths = await nodeExportPaths(node, await this.visibleFiles(), content);
    if (!paths.length) throw new NotFoundError("node_missing", { path: node });
    const entry = async (p: string): Promise<ZipEntry> =>
      this.generatedDoc(p) !== null
        ? { path: p, mtime: Date.now(), data: (await this.readRaw(p)).data }
        : { path: p, ...(await this.vault.openRaw(this.requireRead(p), listings)) };
    async function* entries() {
      for (const p of paths) {
        // 목록을 만든 뒤 사라진 파일은 건너뛴다
        const e = await entry(p).catch(gone);
        if (e) yield e;
      }
    }
    return { node, entries: entries() };
  }

  /**
   * 토픽 목록: 워크스페이스 바로 아래 노드(`<워크스페이스>/<이름>`, 볼 수 있는 것만). 위키 토픽이면 페이지·원본 수를 함께.
   */
  async topics(): Promise<{ name: string; workspace: string; wiki: boolean; pages: number; raw: number; access: Level | "partial" }[]> {
    const tree = await this.tree();
    const docs = this.visibleDocs();
    const names = new Set<string>();
    for (const ws of tree) {
      if (ws.type !== "dir") continue;
      for (const n of ws.children ?? []) {
        if (n.type === "dir") names.add(n.path);
        else if (/\.md$/i.test(n.name)) names.add(n.path.replace(/\.md$/i, ""));
      }
    }
    return [...names]
      .sort((a, b) => a.localeCompare(b, "ko"))
      .map((name) => {
        const wiki = this.wiki?.topics.has(name) ?? false;
        return {
          name,
          workspace: name.split("/")[0],
          wiki,
          pages: wiki ? docs.filter((d) => d.path.startsWith(`${name}/wiki/`)).length : 0,
          raw: wiki ? docs.filter((d) => d.path.startsWith(`${name}/raw/`) && !d.path.startsWith(`${name}/raw/assets/`)).length : 0,
          // 토픽 자체 규칙은 숨김이지만 하위 규칙으로 일부가 보이면 "partial"
          access: this.level(name) === "hidden" ? ("partial" as const) : this.level(name),
        };
      });
  }

  /** 새 위키 토픽(SCHEMA.md 템플릿, 볼트 언어). 소유자만. 이름은 워크스페이스/토픽. 기존 노드에 만들면 그 노드가 위키 토픽이 된다. */
  async createTopic(name: string): Promise<{ topic: string; schema: string }> {
    if (this.principal.kind !== "owner") throw new ForbiddenError("topic_owner_only");
    const topic = normalizeVaultPath(name.trim());
    if (!isTopicName(topic)) throw new PathError("topic_name");
    if (this.wiki?.topics.has(topic)) throw new ConflictError(null, "topic_exists_name", { topic });
    const schema = `${topic}/SCHEMA.md`;
    await this.batch(
      [{ op: "write", path: schema, content: schemaTemplate(topic, this.vault.language()), baseHash: null }],
      this.vault.text().commit.createTopic(topic),
    );
    return { topic, schema };
  }

  /** 노드의 바로 아래 노드(볼 수 있는 것만): 이름·노드 노트·하위가 있는지·첨부 수. path가 ""면 워크스페이스 목록 */
  async children(input?: string): Promise<{ name: string; path: string; note: string | null; hasChildren: boolean; attachments: number }[]> {
    const node = input ? normalizeVaultPath(input).replace(/\.md$/i, "") : "";
    let nodes = await this.tree();
    if (node) {
      const find = (ns: TreeNode[]): TreeNode[] | null => {
        for (const n of ns) {
          if (n.type !== "dir") continue;
          if (n.path === node) return n.children ?? [];
          if (node.startsWith(n.path + "/")) return find(n.children ?? []);
        }
        return null;
      };
      const noteVisible = this.canRead(`${node}.md`) && (await this.vault.markdownPaths()).includes(`${node}.md`);
      const found = find(nodes);
      if (!found && !noteVisible) throw new NotFoundError("node_missing", { path: node });
      nodes = found ?? [];
    }
    const out = new Map<string, { name: string; path: string; note: string | null; hasChildren: boolean; attachments: number }>();
    const get = (name: string, path: string) => out.get(name) ?? out.set(name, { name, path, note: null, hasChildren: false, attachments: 0 }).get(name)!;
    for (const n of nodes) {
      if (!node && n.type === "file" && isVaultSettingsPath(n.path)) continue;
      if (n.type === "dir") {
        const e = get(n.name, n.path);
        e.hasChildren = (n.children ?? []).some((c) => c.type === "dir" || /\.md$/i.test(c.name));
        e.attachments = (n.children ?? []).filter((c) => c.type === "file" && !/\.md$/i.test(c.name)).length;
      } else if (/\.md$/i.test(n.name)) {
        get(n.name.replace(/\.md$/i, ""), n.path.replace(/\.md$/i, "")).note = n.path;
      }
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  }

  async outline(input: string): Promise<Outline> {
    const doc = await this.read(input);
    const fm = parseFrontmatter(doc.content);
    const visible = await this.visibleMarkdown();
    return {
      path: doc.path,
      hash: doc.hash,
      lines: doc.content.split("\n").length,
      bytes: Buffer.byteLength(doc.content),
      frontmatter: fm.data,
      ...(fm.error ? { frontmatterError: fm.error } : {}),
      headings: headings(doc.content),
      links: wikilinkTargets(doc.content).map((target) => ({ target, path: resolveLink(target, visible, this.linkOpts(doc.path)) })),
    };
  }

  async section(input: string, opts: { heading?: string; startLine?: number; endLine?: number }): Promise<Section & { path: string; hash: string }> {
    const doc = await this.read(input);
    return { path: doc.path, hash: doc.hash, ...section(doc.content, opts) };
  }

  async frontmatterList(folder?: string, fields?: string[]) {
    const docs = await this.documents(folder);
    const out: { path: string; frontmatter: Record<string, unknown> | null; error?: string }[] = [];
    const listings: Listings = new Map();
    for (const d of docs) {
      if (this.wiki?.isGenerated(d.path)) continue;
      const { content } = await this.vault.read(d.path, listings);
      const fm = parseFrontmatter(content);
      let data = fm.data;
      if (data && fields && fields.length > 0) data = Object.fromEntries(fields.filter((k) => k in data!).map((k) => [k, data![k]]));
      out.push({ path: d.path, frontmatter: data, ...(fm.error ? { error: fm.error } : {}) });
    }
    return out;
  }

  /**
   * 전체 텍스트 검색(공백으로 나눈 모든 단어가 본문·제목·경로 어딘가에 있는 문서).
   * 인덱스는 권한을 모르므로, 결과를 여기서 권한으로 거른 뒤 자른다.
   * `#태그`로 시작하는 단어와 tags(화면의 태그 칩)는 태그 조건이다(모두 가져야 한다).
   * folder 는 권한 판정 뒤에 거르므로, 숨긴 노드를 주면 없는 노드와 똑같이 빈 결과다.
   * lines 를 주면 결과마다 일치 줄을 그만큼 붙인다(화면용. MCP 는 주지 않아 예전 모양이다).
   */
  async search(query: string, opts: { folder?: string; tags?: string[]; limit?: number; lines?: number } = {}): Promise<SearchHit[]> {
    const { text: textTerms, tags: tagTerms } = parseSearchQuery(query, opts.tags);
    if (tagTerms.length === 0 && textTerms.length === 0) throw new PathError("query_required");
    const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
    const f = normalizeFolder(opts.folder);
    // 공통 설정 파일은 검색에 나오지 않는다(설정 화면에서 고친다)
    const inScope = (p: string) => this.canRead(p) && !isVaultSettingsPath(p) && (!f || p === `${f}.md` || p.startsWith(f + "/"));

    let candidates: { path: string; title: string; body: string }[];
    if (textTerms.length > 0) {
      candidates = this.index.search(textTerms.join(" "));
    } else {
      const docs = this.index.docs();
      candidates = docs.map((d) => ({ path: d.path, title: d.title, body: "" }));
    }
    let tagged: Set<string> | null = null;
    if (tagTerms.length > 0) {
      const byPath = new Map<string, string[]>();
      for (const r of this.index.tagRows()) byPath.set(r.path, [...(byPath.get(r.path) ?? []), r.tag]);
      tagged = new Set([...byPath.entries()].filter(([, tags]) => hasAllTags(tags, tagTerms)).map(([p]) => p));
    }
    const lowered = textTerms.map((t) => t.toLowerCase());
    const hits: SearchHit[] = [];
    for (const c of candidates) {
      if (!inScope(c.path) || (tagged && !tagged.has(c.path))) continue;
      hits.push(searchHit(c.path, c.title, c.body, lowered, opts.lines));
      if (hits.length >= limit) break;
    }
    return hits;
  }

  /**
   * 이 문서를 링크한 문서들 중 읽을 수 있는 것만. 첨부면 위키링크·임베드·상대 경로 마크다운 링크·출처를 원문에서 본다
   * (색인은 마크다운 대상만 해석한다). 해석은 읽을 수 있는 경로로만 해서 숨긴 파일이 결과를 바꾸지 않는다
   */
  async backlinks(input: string): Promise<{ path: string; title: string }[]> {
    const rel = this.requireRead(input);
    const titles = new Map(this.index.docs().map((d) => [d.path, d.title]));
    if (!isMarkdown(rel)) {
      const paths: string[] = [];
      const walk = (ns: TreeNode[]) => {
        for (const n of ns) {
          if (n.type === "dir") walk(n.children ?? []);
          else if (this.canRead(n.path)) paths.push(n.path);
        }
      };
      walk(await this.vault.tree());
      const docs = this.index.contents().filter((d) => this.canRead(d.path));
      return linkingDocs(docs, rel, paths, this.vault.daily()).map((d) => ({ path: d.path, title: titles.get(d.path) ?? d.path }));
    }
    return this.index
      .backlinks(rel, undefined, this.vault.daily())
      .filter((p) => this.canRead(p))
      .map((p) => ({ path: p, title: titles.get(p) ?? p }));
  }

  /**
   * 연결되지 않은 언급: 이 문서의 이름(파일 이름·title·aliases)이 링크 없이 나오는 다른 문서.
   * 후보는 검색 인덱스로 좁히고, 읽을 수 있는 문서만 원문을 읽어 확인한다.
   */
  async mentions(input: string): Promise<{ path: string; names: string[]; docs: { path: string; title: string; hash: string; mentions: Mention[] }[] }> {
    const doc = await this.read(input);
    const names = mentionNames(doc.path, parseFrontmatter(doc.content).data);
    const titles = new Map(this.index.docs().map((d) => [d.path, d.title]));
    const candidates = new Set<string>();
    for (const name of names) for (const hit of this.index.search(name)) candidates.add(hit.path);
    const out: { path: string; title: string; hash: string; mentions: Mention[] }[] = [];
    const listings: Listings = new Map();
    for (const p of [...candidates].sort()) {
      if (p === doc.path || !this.canRead(p) || this.wiki?.isGenerated(p)) continue;
      let other: Doc;
      try {
        other = await this.vault.read(p, listings);
      } catch {
        continue; // 인덱스와 파일이 잠시 어긋난 경우
      }
      const found = unlinkedMentions(other.content, names);
      if (found.length) out.push({ path: p, title: titles.get(p) ?? p, hash: other.hash, mentions: found.slice(0, 50) });
      if (out.length >= 100) break;
    }
    return { path: doc.path, names, docs: out };
  }

  /** 볼 수 있는 문서들의 속성(프런트매터) 이름·종류·자주 쓴 값. 속성 입력 화면의 자동완성용 */
  properties(): PropertyStat[] {
    return propertyStats(this.visibleDocs().filter((d) => !this.wiki?.isGenerated(d.path) && !isVaultSettingsPath(d.path)));
  }

  /** 읽을 수 있는 모든 파일 경로(첨부 포함). */
  private async visibleFiles(): Promise<string[]> {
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

  /**
   * 출처 연결(W6): 이 문서의 프런트매터 sources가 가리키는 문서(볼 수 없거나 없으면 path=null),
   * 이 문서를 출처로 인용한 문서, 본문에서 링크한 문서.
   */
  async sources(input: string): Promise<{
    path: string;
    sources: { target: string; path: string | null; anchor?: string }[];
    citedBy: { path: string; title: string }[];
    linkedBy: { path: string; title: string }[];
  }> {
    const doc = await this.read(input);
    const fm = parseFrontmatter(doc.content).data;
    const files = await this.visibleFiles();
    const titles = new Map(this.index.docs().map((d) => [d.path, d.title]));
    const withTitle = (paths: string[]) => paths.filter((p) => this.canRead(p)).map((p) => ({ path: p, title: titles.get(p) ?? p }));
    return {
      path: doc.path,
      sources: sourceRefs(fm).map((r) => ({
        target: r.target,
        path: resolveLink(r.target, files, this.linkOpts(doc.path)),
        ...(r.anchor ? { anchor: r.anchor } : {}),
      })),
      citedBy: withTitle(this.index.backlinks(doc.path, "source", this.vault.daily())),
      linkedBy: withTitle(this.index.backlinks(doc.path, "link", this.vault.daily())),
    };
  }

  /**
   * 구조적 정리(W7). 볼 수 있는 문서만 대상으로 한다.
   * - 모든 문서: 깨진 위키링크, 깨진 출처(볼 수 없는 대상도 "없거나 볼 수 없음"으로 같이 센다)
   * - 위키 페이지(<토픽>/wiki/): 고아(아무 데서도 링크·인용 안 됨), 출처 없음, 필수 프런트매터 누락, 오래됨
   * - 위키 원본(<토픽>/raw/): 어느 위키 페이지에서도 인용되지 않음
   */
  async lint(opts: { folder?: string; staleDays?: number; required?: string[] } = {}): Promise<LintReport> {
    const files = await this.visibleFiles();
    // 문단·제목을 가리키는 출처(`[[원본#^id]]`)가 실제로 있는지: 볼 수 있는 대상만 읽어 본다
    const missingAnchors: { src: string; target: string; anchor: string }[] = [];
    const listings: Listings = new Map();
    for (const d of this.visibleDocs()) {
      for (const r of sourceRefs(d.frontmatter)) {
        if (!r.anchor) continue;
        const to = resolveLink(r.target, files, this.linkOpts(d.path));
        if (!to || !/\.md$/i.test(to)) continue;
        const content = await this.vault.read(to, listings).then(
          (x) => x.content,
          () => null,
        );
        if (content !== null && !anchorExists(content, r.anchor)) missingAnchors.push({ src: d.path, target: r.target, anchor: r.anchor });
      }
    }
    return lintVault({
      missingAnchors,
      docs: this.visibleDocs(),
      files,
      links: this.index.db.prepare("SELECT src, target, kind FROM links").all() as unknown as LinkRow[],
      canRead: (p) => this.canRead(p),
      wiki: this.wiki,
      folder: normalizeFolder(opts.folder),
      staleDays: opts.staleDays,
      required: opts.required,
      daily: this.vault.daily(),
    });
  }

  /**
   * 그래프 뷰(W9): 볼 수 있는 문서(자동 생성 문서 제외)와 그 사이의 링크(본문 링크·출처).
   * 숨김 문서로 가는 링크는 아예 빠진다.
   */
  async graph(folder?: string): Promise<GraphData> {
    return linkGraph({
      docs: this.visibleDocs(),
      links: this.index.db.prepare("SELECT src, target, kind FROM links").all() as unknown as LinkRow[],
      wiki: this.wiki,
      folder: normalizeFolder(folder),
      daily: this.vault.daily(),
    });
  }

  /** 의미 검색(임베딩). 설정하지 않았으면 오류. 볼 수 있는 문서만 대상으로 한다. */
  async semantic(query: string, opts: { folder?: string; limit?: number } = {}) {
    if (!this.semanticIndex) throw new PathError("semantic_off");
    const f = normalizeFolder(opts.folder);
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    return this.semanticIndex.search(
      query,
      (p) => this.canRead(p) && !this.wiki?.isGenerated(p) && !isVaultSettingsPath(p) && (!f || p.startsWith(f + "/")),
      limit,
    );
  }

  /** 읽을 수 있는 문서에 쓰인 태그와 개수. */
  /** 읽을 수 있는 문서의 태그와 개수. folder를 주면 그 노드(노트 포함) 안만 */
  async tags(folder?: string): Promise<{ tag: string; count: number }[]> {
    const f = normalizeFolder(folder);
    const counts = new Map<string, number>();
    for (const r of this.index.tagRows()) {
      if (!this.canRead(r.path) || (f && r.path !== `${f}.md` && !r.path.startsWith(f + "/"))) continue;
      counts.set(r.tag, (counts.get(r.tag) ?? 0) + 1);
    }
    return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ko"));
  }

  private visibleDocs(): DocMeta[] {
    return this.index.docs().filter((d) => this.canRead(d.path));
  }

  /** 문서 안 ```widget 블록(YAML)을 실행한다. 보이는 문서만 대상으로 한다. */
  async widget(source: string): Promise<WidgetResult> {
    const spec = parseWidget(source);
    const visible = this.visibleDocs();
    const paths = new Set(visible.map((d) => d.path));
    return runWidget(
      spec,
      visible,
      this.index.tasks().filter((t) => paths.has(t.path)),
    );
  }

  /** 할 일 체크 상태를 바꾼다. baseHash가 현재 버전과 같아야 한다. */
  async setTask(input: string, line: number, done: boolean, baseHash: string) {
    const rel = this.requireRead(input);
    const doc = await this.vault.read(rel);
    if (doc.hash !== baseHash) throw new ConflictError(doc.hash, "conflict_path", { path: rel });
    const next = setTaskState(doc.content, line, done);
    if (next === null) throw new PathError("not_task", { line });
    return this.write(rel, next, baseHash);
  }

  /** 모든 변경의 입구. 경로마다 최소 권한을 먼저 확인한 뒤, 연산 종류별 권한은 계획 단계에서 검사한다. */
  /**
   * 이동 때 링크 자동 갱신 설정: 에이전트는 자기가 볼 수 있는 경로만으로 해석하고 늘 전체 경로로 쓴다
   * (짧은 이름이 되는지 여부로 숨김 문서가 드러나지 않게). 고칠 문서는 guard(modify)를 지나야 한다.
   */
  private linkOptions(updateLinks: boolean): LinkUpdateOptions {
    if (!updateLinks) return { enabled: false };
    if (this.principal.kind === "owner") return { enabled: true };
    return { enabled: true, canSee: (p) => this.canRead(p), fullPaths: true };
  }

  async batch(
    ops: Op[],
    message?: string,
    opts: { updateLinks?: boolean; coalesce?: boolean; /** 통째로 옮기거나 지우는 노드(Vault.batch) */ nodes?: string[] } = {},
  ): Promise<BatchResult & { pending?: PendingInfo }> {
    if (!Array.isArray(ops)) throw new PathError("field_required", { field: "operations" });
    const level = (rel: string) => this.level(rel);
    checkOpLevels(ops, level);
    const allowed = opGuard(level);
    const { review } = this;
    // 검토하지 않고 바로 쓰는 에이전트: 검토 대상인지 본 뒤 쓰기 직전까지 그 노트가 공유됐을 수 있다. 다시 해 보면 검토로 간다
    const direct =
      this.principal.kind === "agent" && review?.sharing
        ? (action: Action, rel: string) => {
            allowed(action, rel);
            if (review.sharing?.goesOut([rel])) throw new ConflictError(null, "conflict_path", { path: rel });
          }
        : allowed;
    const links = this.linkOptions(opts.updateLinks !== false);
    // 잠긴 노트: 기기 토큰의 쓰기는 기기 볼트가 이미 판정한 것이라 막지 않는다(막으면 그 기기의 동기화가 멈춘다)
    const lock: LockRole = this.principal.kind === "agent" ? "agent" : this.principal.device ? "device" : "person";
    const nodes = opts.nodes;
    // 수정 시각: 동기화 기기(기기 토큰)의 쓰기는 기기의 로컬 볼트가 이미 적었으므로 다시 적지 않는다 — 다시 덮으면
    // 기기와 서버의 해시가 계속 어긋나 동기화마다 같은 노트를 다시 올린다. 그 밖의 쓰기(웹·에이전트·MCP·REST)는 늘 적는다
    const edited = this.principal.kind === "owner" && this.principal.device ? undefined : editedStamp(new Date());
    // 검토 대상 경로에 에이전트가 쓰면: 권한·충돌만 지금 검사하고, 적용은 사람이 승인할 때.
    if (this.principal.kind === "agent" && this.review) {
      const touched = ops.flatMap((op) => (op.op === "move" ? [op.from, op.to] : [op.path])).map((p) => normalizeVaultPath(p));
      const hasMove = ops.some((op) => op.op === "move");
      if (this.review.needsReview(touched) || (hasMove && this.review.enabled())) {
        // 이동이면 링크 갱신으로 바뀌는 문서까지 보고 검토 대상인지 정한다(그래서 이동은 늘 먼저 dry run)
        const dry = await this.vault.batch(ops, this.author, { message, guard: allowed, dryRun: true, links, edited, lock, nodes });
        if (this.review.needsReview([...touched, ...dry.files.map((f) => f.path)])) {
          if (!dry.preview || dry.preview.length === 0) return { rev: null, files: dry.files, linksUpdated: [], linkCount: 0, linksLeft: dry.linksLeft };
          const proposal = await this.review.create(this.author, ops, message, dry.preview, { enabled: links.enabled !== false, paths: dry.linksUpdated });
          return {
            rev: null,
            files: dry.files,
            linksUpdated: dry.linksUpdated,
            linkCount: dry.linkCount,
            linksLeft: dry.linksLeft,
            preview: dry.preview,
            pending: { proposal: proposal.id, message: translate(this.agentLang, "server.review_pending") },
          };
        }
        // 검토 대상이 아니면 바로 적용하되, 링크 갱신은 방금 본 문서로만(그 사이 검토 대상 문서가 끼어들지 않게)
        const only = new Set(dry.linksUpdated);
        const res = await this.vault.batch(ops, this.author, { message, guard: direct, links: { ...links, only }, edited, lock, nodes });
        return { ...res, linksLeft: [...new Set([...dry.linksLeft, ...res.linksLeft])] };
      }
    }
    // 자동 저장 묶기는 사람(소유자)의 웹 편집에만: 에이전트 쓰기는 하나하나 이력에 남긴다
    const coalesce = opts.coalesce === true && this.principal.kind === "owner";
    return this.vault.batch(ops, this.author, { message, guard: direct, links, coalesce, edited, lock, nodes });
  }

  /** 에이전트가 자기 제안의 처리 결과를 확인할 때. */
  async myProposals() {
    if (!this.review) return [];
    return this.review.list(this.principal.kind === "agent" ? { agent: this.principal.name } : {});
  }

  /**
   * 문서 하나를 바꾼다. 검토 대기열에 올라가면(pending) 볼트는 그대로이고,
   * content·hash는 제안한 내용의 것이다(승인할 때 수정 시각을 새로 적으므로 승인 뒤의 해시와 다르다).
   */
  private async single(
    op: Op,
    opts: { updateLinks?: boolean; coalesce?: boolean } = {},
  ): Promise<Doc & { rev: string | null; pending?: PendingInfo; linksUpdated: string[]; linkCount: number; linksLeft: string[]; changed?: LineRange[] }> {
    if (op.op === "put") throw new PathError("put_batch_only");
    const res = await this.batch([op], undefined, opts);
    const target = normalizeVaultPath(op.op === "move" ? op.to : op.path);
    const changed = op.op === "edit" ? { changed: res.files.find((f) => f.path === target)?.changed ?? [] } : {};
    if (res.pending) {
      const p = res.preview?.find((f) => f.path === target);
      return {
        path: target,
        content: p?.after ?? "",
        hash: p?.afterHash ?? "",
        ...changed,
        rev: null,
        pending: res.pending,
        linksUpdated: res.linksUpdated,
        linkCount: res.linkCount,
        linksLeft: res.linksLeft,
      };
    }
    if (!isMarkdown(target)) {
      // 첨부 이동: 내용 대신 해시만
      return {
        path: target,
        content: "",
        hash: res.files.find((f) => f.path === target)?.hash ?? "",
        rev: res.rev,
        linksUpdated: res.linksUpdated,
        linkCount: res.linkCount,
        linksLeft: res.linksLeft,
      };
    }
    const doc = await this.vault.read(target);
    return { ...doc, ...changed, rev: res.rev, linksUpdated: res.linksUpdated, linkCount: res.linkCount, linksLeft: res.linksLeft };
  }

  /** coalesce: 자동 저장. 같은 문서를 잇달아 저장하면 직전 커밋에 합친다(소유자만, Vault.COALESCE_WINDOW_MS 안) */
  write(path: string, content: string, baseHash: string | null, opts: { coalesce?: boolean } = {}) {
    return this.single({ op: "write", path, content, baseHash }, opts);
  }

  append(path: string, content: string, baseHash?: string | null) {
    return this.single({ op: "append", path, content, baseHash });
  }

  /** 문서 일부만 고친다(있는 문서만). changed: 바뀐 줄 범위(검토 대기열에 올라갔으면 승인 뒤의 번호) */
  edit(path: string, edits: DocEdit[], baseHash: string) {
    return this.single({ op: "edit", path, edits, baseHash });
  }

  /** 이동·이름 바꾸기. updateLinks(기본 켬)면 이 문서를 가리키던 링크를 같은 커밋에서 고친다(linksUpdated, 못 고친 노트는 linksLeft). */
  move(from: string, to: string, baseHash: string, opts: { updateLinks?: boolean } = {}) {
    return this.single({ op: "move", from, to, baseHash }, opts);
  }

  /** 노드에 드는 파일(노드 노트와 하위 전체) 중 볼 수 있는 것. 자동 생성 문서(위키 index·log)는 뺀다 */
  private async nodeFilesOf(node: string): Promise<string[]> {
    const all: string[] = [];
    const walk = (ns: TreeNode[]) => {
      for (const n of ns) {
        if (n.type === "dir") walk(n.children ?? []);
        else if (!this.wiki?.isGenerated(n.path)) all.push(n.path);
      }
    };
    walk(await this.tree());
    return nodeFiles(node, all);
  }

  /**
   * 노드 옮기기·이름 바꾸기: 노드 노트(`A.md`)와 하위(`A/` 아래 문서·첨부, 볼 수 있는 것)를 한 번의 일괄 쓰기(한 커밋)로
   * 옮기고 링크를 고친다. 각 파일의 baseHash는 지금 내용으로 정한다(노드 이동은 내용을 바꾸지 않는다).
   */
  async moveNode(fromInput: string, toInput: string, opts: { updateLinks?: boolean } = {}) {
    const from = normalizeVaultPath(fromInput).replace(/\.md$/i, "");
    const to = normalizeVaultPath(toInput).replace(/\.md$/i, "");
    if (from === to) throw new PathError("same_path");
    if (to.startsWith(from + "/")) throw new PathError("node_into_self");
    // 토픽의 wiki 폴더(앱 local.ts 의 moveNode 와 같은 판정): 옮기면 옛 자리에 index·log 가 다시 생겨 wiki 가 둘로 갈린다
    if (this.wiki?.isGenerated(`${from}/index.md`)) throw new ForbiddenError("wiki_folder_move");
    const files = await this.nodeFilesOf(from);
    if (files.length === 0) throw new NotFoundError("node_missing", { path: from });
    const ops: Op[] = [];
    const listings: Listings = new Map();
    for (const f of files) {
      const { data } = await this.vault.readRaw(f, listings);
      ops.push({ op: "move", from: f, to: moveNodePath(f, from, to), baseHash: hashContent(data) });
      // 다른 부모 안으로 옮기면 노드 노트의 rank(옛 부모 안의 순서)를 같은 커밋에서 지운다 → 새 부모에서 rank 없는 노드로 맨 뒤.
      // 고칠 권한이 없으면 rank 는 그대로 옮긴다(옮기기는 막지 않는다)
      const note = `${from}.md`;
      if (f === note && parentNode(from) !== parentNode(to) && atLeast(this.level(`${to}.md`), ACTION_LEVEL.modify)) {
        const content = data.toString("utf8");
        const next = withoutRank(content);
        if (next !== content) ops.push({ op: "write", path: `${to}.md`, content: next, baseHash: hashContent(data) });
      }
    }
    const res = await this.batch(ops, this.vault.text().commit.nodeMove(from, to), { ...opts, nodes: [from] });
    return { ...res, moved: ops.flatMap((o) => (o.op === "move" ? [[o.from, o.to]] : [])) as [string, string][] };
  }

  /**
   * 노드 삭제: 노드 노트와 하위 전체(볼 수 있는 것)를 한 커밋으로 지운다.
   * expect(화면이 지우기 전에 읽은 파일과 해시)를 주면 노드가 그 사이 바뀌었을 때(파일이 늘거나 내용이 바뀜) 충돌로 거부한다.
   */
  async deleteNode(input: string, expect?: { path: string; baseHash: string }[]): Promise<{ rev: string | null; deleted: string[]; pending?: PendingInfo }> {
    const node = normalizeVaultPath(input).replace(/\.md$/i, "");
    const files = await this.nodeFilesOf(node);
    if (files.length === 0) throw new NotFoundError("node_missing", { path: node });
    // 생성 문서(위키 index·log)는 트리에 있어 화면 목록에 끼지만 nodeFilesOf 가 빼고 지우지도 않으므로 대지 않는다
    // (로컬 볼트 deleteNode 와 같은 판정)
    const given = expect
      ? new Map(expect.filter((e) => !this.wiki?.isGenerated(normalizeVaultPath(e.path))).map((e) => [normalizeVaultPath(e.path), e.baseHash]))
      : null;
    if (given && (given.size !== files.length || files.some((f) => !given.has(f)))) throw new ConflictError(null, "node_children_changed", { path: node });
    const ops: Op[] = [];
    const listings: Listings = new Map();
    for (const f of files) ops.push({ op: "delete", path: f, baseHash: given?.get(f) ?? hashContent((await this.vault.readRaw(f, listings)).data) });
    const res = await this.batch(ops, this.vault.text().commit.nodeDelete(node), { nodes: [node] });
    return res.pending ? { rev: null, deleted: files, pending: res.pending } : { rev: res.rev, deleted: files };
  }

  /** 첨부 파일 새로 만들기(이미 있으면 충돌). 마크다운은 write로. */
  async putAttachment(input: string, data: Uint8Array): Promise<{ path: string; hash: string | null; rev: string | null; pending?: PendingInfo }> {
    const rel = normalizeVaultPath(input);
    const res = await this.batch([{ op: "put", path: rel, data }]);
    return { path: rel, hash: hashContent(Buffer.from(data)), rev: res.rev, pending: res.pending };
  }

  /** 첨부 내용 교체: 같은 경로에 새 바이트(지금 해시가 baseHash 여야 한다). 옛 내용은 이력에 남는다 */
  async replaceAttachment(
    input: string,
    data: Uint8Array,
    baseHash: string,
  ): Promise<{ path: string; hash: string | null; rev: string | null; pending?: PendingInfo }> {
    const rel = normalizeVaultPath(input);
    const res = await this.batch([{ op: "put", path: rel, data, baseHash }]);
    return { path: rel, hash: hashContent(Buffer.from(data)), rev: res.rev, pending: res.pending };
  }

  async delete(path: string, baseHash: string): Promise<{ rev: string | null; pending?: PendingInfo }> {
    const res = await this.batch([{ op: "delete", path, baseHash }]);
    return res.pending ? { rev: null, pending: res.pending } : { rev: res.rev };
  }

  /**
   * 문서 이력. 에이전트에게는 커밋의 실제 변경 목록(이동·노드 이동·일괄 쓰기 모두)에 볼 수 없는 경로가 끼어 있으면
   * 메시지를 가린다. 커밋 메시지(볼트 언어, 사람이 쓴 일괄 쓰기 메시지 포함)의 모양에 기대지 않는다.
   */
  async history(input: string): Promise<CommitInfo[]> {
    const rel = this.requireRead(input);
    if (this.principal.kind === "owner") return this.vault.history(rel);
    const commits = await this.vault.historyWithChanges(rel);
    return commits.map(({ files, ...c }) => (files.every((p) => this.safeCanRead(p)) ? c : { ...c, message: agentText(this.agentLang).hiddenCommit }));
  }

  private safeCanRead(p: string): boolean {
    try {
      return this.canRead(normalizeVaultPath(p));
    } catch {
      return false;
    }
  }

  async revision(input: string, rev: string) {
    return this.vault.revision(this.requireRead(input), rev);
  }

  /**
   * rev 가 바꾸기 바로 앞의 내용(이름이 바뀐 커밋이면 옛 경로의 것). 옛 경로를 볼 수 없는 에이전트에게는 첫 버전으로 보인다 —
   * 숨긴 경로의 이름도 내용도 알리지 않는다. 숨긴 노트와 없는 노트의 답(rev_missing)도 같아야 한다
   */
  async previousRevision(input: string, rev: string): Promise<{ path: string; content: string | null }> {
    const rel = normalizeVaultPath(input);
    if (!this.canRead(rel)) throw new NotFoundError("rev_missing", { rev });
    const r = await this.vault.previousRevision(rel, rev);
    return r.path === rel || this.safeCanRead(r.path) ? r : { path: rel, content: null };
  }

  /** 과거 리비전의 내용으로 되돌린다. 이력은 지우지 않고 새 커밋으로 남긴다. */
  async rollback(input: string, rev: string, baseHash: string | null) {
    const rel = this.requireRead(input);
    const old = await this.vault.git.show(rev, rel);
    if (old === null) throw new NotFoundError("rev_doc_missing", { path: rel });
    const res = await this.batch([{ op: "write", path: rel, content: old, baseHash }], this.vault.text().commit.restore(rel, rev.slice(0, 7)));
    return { path: rel, content: old, hash: hashContent(old), rev: res.rev };
  }

  // ── 휴지통(소유자 화면만. 에이전트 도구는 없다) ──

  private requireOwner() {
    if (this.principal.kind !== "owner") throw new ForbiddenError("trash_owner_only");
  }

  /** 지금 있는 파일(trashKey 로도 대 본다)과 휴지통에 넣을 경로 판정 */
  private async trashContext(folder: string) {
    const files: string[] = [];
    const walk = (ns: TreeNode[]) => {
      for (const n of ns) {
        if (n.type === "dir") walk(n.children ?? []);
        else files.push(n.path);
      }
    };
    walk(await this.vault.tree());
    const keys = files.map(trashKey);
    return {
      files,
      taken: new Set(keys),
      dirGone: (dir: string) => !keys.some((p) => p.startsWith(trashKey(dir) + "/")),
      keep: (p: string) => inTrashScope(p, folder) && !isVaultSettingsPath(p) && !this.wiki?.isGenerated(p),
    };
  }

  /**
   * S3로 간 첨부 중 이 커밋이 지운 것(경로 → 내용 해시). 첨부 목록 파일의 커밋 전후를 대 본다. 옮긴 것은 뺀다 —
   * 이동 트레일러가 있으면 그것으로, 없으면 같은 내용이 다른 경로에 새로 생겼는지로
   */
  private async s3Deleted(c: { rev: string; moves: [string, string][] | null }): Promise<Map<string, string>> {
    const parse = (text: string | null): Record<string, { sha256?: string }> => {
      try {
        return (JSON.parse(text ?? "{}") as { files?: Record<string, { sha256?: string }> }).files ?? {};
      } catch {
        return {};
      }
    };
    const [before, after] = (
      await this.vault.git.readMany([
        { rev: `${c.rev}^`, path: BLOB_INDEX },
        { rev: c.rev, path: BLOB_INDEX },
      ])
    ).map((b) => parse(b?.toString("utf8") ?? null));
    const movedFrom = new Set((c.moves ?? []).map(([f]) => f));
    const added = new Set(
      Object.entries(after)
        .filter(([p]) => !before[p])
        .map(([, e]) => e?.sha256),
    );
    const out = new Map<string, string>();
    for (const [p, e] of Object.entries(before)) {
      if (after[p] || typeof e?.sha256 !== "string" || movedFrom.has(p)) continue;
      if (c.moves === null && added.has(e.sha256)) continue;
      out.set(p, e.sha256);
    }
    return out;
  }

  /** only: 되살릴 때 화면이 본 노트(지금 그 자리에 파일이 생겼어도 그대로 두고 자리를 따로 정한다) */
  private async trashItem(
    c: CommitInfo & { deleted: string[]; blobIndex: boolean; moves: [string, string][] | null },
    ctx: Awaited<ReturnType<ScopedVault["trashContext"]>>,
    only?: Set<string>,
  ): Promise<{ item: TrashItem; s3: Map<string, string> } | null> {
    const md = c.deleted.filter((p) => isMarkdown(p) && ctx.keep(p));
    const inGit = c.deleted.filter((p) => !isMarkdown(p) && ctx.keep(p));
    const s3 = c.blobIndex ? new Map([...(await this.s3Deleted(c))].filter(([p]) => ctx.keep(p))) : new Map<string, string>();
    if (!md.length && !inGit.length && !s3.size) return null;
    const node = trashHead([...md, ...inGit, ...s3.keys()], ctx.dirGone);
    const notes = only ? md.filter((p) => only.has(p)) : md.filter((p) => !ctx.taken.has(trashKey(p)));
    const free = (p: string) => !ctx.taken.has(trashKey(p));
    // S3 보관 첨부는 S3를 쓰고 있을 때만 받을 수 있다(지금 꺼져 있으면 되살릴 수 없음으로 센다)
    const fromS3 = [...s3.keys()].filter(free);
    const canFetch = this.vault.blobSource !== null;
    // 노트가 든 삭제는 노트가 남았을 때만 줄이 된다. 첨부만 지운 삭제(첨부 하나 삭제 등)는 되살릴 첨부가 남았을 때만
    if (md.length ? !notes.length : !inGit.some(free) && !(canFetch && fromS3.length)) return null;
    return {
      item: {
        id: c.rev,
        date: c.date,
        author: c.author,
        node,
        notes: trashOrder(notes, node),
        attachments: [...inGit.filter(free), ...(canFetch ? fromS3 : [])].sort(),
        lost: canFetch ? 0 : fromS3.length,
      },
      s3,
    };
  }

  /**
   * 휴지통: 파일을 지운 커밋 중 지금 볼트에 없는 마크다운이 남은 것(최근 것부터). folder 를 주면 그 워크스페이스 안만.
   * cursor 는 앞 쪽에서 돌려준 next(그 쪽에서 마지막으로 훑은 커밋) — 그 다음 커밋부터 읽으므로 쪽 사이에 새로 지워도
   * 겹치지 않는다. 한 번에 훑는 후보 커밋은 limit 의 열 배까지
   */
  async trash(opts: { folder?: string; cursor?: string; limit?: number } = {}): Promise<TrashPage> {
    this.requireOwner();
    const limit = Math.min(Math.max(opts.limit ?? TRASH_PAGE, 1), 200);
    const ctx = await this.trashContext(normalizeFolder(opts.folder));
    const items: TrashItem[] = [];
    let after = opts.cursor || null;
    for (let round = 0; round < 10; round++) {
      const { commits, more, last } = await this.vault.git.deletions(after, limit);
      for (const [i, c] of commits.entries()) {
        const found = await this.trashItem(c, ctx);
        if (found) items.push(found.item);
        if (items.length >= limit) return { items, next: more || i < commits.length - 1 ? c.rev : null };
      }
      if (!more || !last) return { items, next: null };
      after = last;
    }
    return { items, next: after };
  }

  /** 지우기 직전 내용(휴지통 미리보기) */
  async trashPreview(id: string, input: string): Promise<{ path: string; content: string }> {
    this.requireOwner();
    const rel = normalizeVaultPath(input);
    const c = await this.vault.git.deletion(id);
    if (!c || !c.deleted.includes(rel) || !isMarkdown(rel)) throw new NotFoundError("rev_doc_missing", { path: rel });
    const content = await this.vault.git.show(`${c.rev}^`, rel);
    if (content === null) throw new NotFoundError("rev_doc_missing", { path: rel });
    return { path: rel, content };
  }

  /**
   * 지우기 직전 첨부 바이트(휴지통의 첨부 미리보기). Git 에 든 것은 그 커밋의 부모에서, S3 보관 첨부는 내용 해시로 받는다
   */
  async trashRaw(id: string, input: string): Promise<{ path: string; data: Buffer }> {
    this.requireOwner();
    const rel = normalizeVaultPath(input);
    const c = await this.vault.git.deletion(id);
    if (!c || isMarkdown(rel)) throw new NotFoundError("rev_doc_missing", { path: rel });
    if (c.deleted.includes(rel)) {
      const [data] = await this.vault.git.readMany([{ rev: `${c.rev}^`, path: rel }]);
      if (data) return { path: rel, data };
    }
    const sha = c.blobIndex ? (await this.s3Deleted(c)).get(rel) : undefined;
    const data = sha && this.vault.blobSource ? await this.vault.blobSource(sha) : null;
    if (!data) throw new NotFoundError("rev_doc_missing", { path: rel });
    return { path: rel, data: Buffer.from(data) };
  }

  /**
   * 휴지통에서 되살리기: 그 커밋에서 지운 노트(paths: 화면이 본 것, 없으면 지금 없는 것 전부)와 지금 없는 첨부를
   * 지우기 직전 내용으로 한 커밋에 만든다(노드는 통째로). 그 사이 자리에 다른 파일이 생겼으면 덮어쓰지 않고 " 2"…
   * (restoreTargets). 그 자리에 이미 같은 내용이 있으면(다른 창에서 먼저 되살림) 건너뛴다. restored: [원래 경로, 만든 경로]
   */
  async restoreTrash(id: string, paths?: string[]): Promise<{ restored: [string, string][]; lost: number; rev: string | null }> {
    this.requireOwner();
    const c = await this.vault.git.deletion(id);
    if (!c) throw new NotFoundError("rev_missing", { rev: id });
    const ctx = await this.trashContext("");
    const found = await this.trashItem(c, ctx, paths ? new Set(paths.map((p) => normalizeVaultPath(p))) : undefined);
    // 지우기 직전 내용은 git 한 번으로 읽는다(노트와 Git 에 든 첨부)
    const fromGit = [...(found?.item.notes ?? []), ...(found?.item.attachments ?? []).filter((p) => !found!.s3.has(p))];
    const bytes = new Map((await this.vault.git.readMany(fromGit.map((p) => ({ rev: `${c.rev}^`, path: p })))).map((b, i) => [fromGit[i], b] as const));
    const contents = new Map<string, string>();
    for (const p of found?.item.notes ?? []) {
      const content = bytes.get(p)?.toString("utf8") ?? null;
      if (content === null) throw new NotFoundError("rev_doc_missing", { path: p });
      const now = ctx.files.includes(p)
        ? await this.vault.read(p).then(
            (d) => d.content,
            () => null,
          )
        : null;
      // 되살리면 수정 시각이 새로 적히므로 그 줄은 빼고 견준다
      if (now === null || !sameExceptEdited(now, content)) contents.set(p, content);
    }
    // 노트가 든 삭제에서 노트가 모두 이미 있으면 되살릴 것이 없다(첨부만 지운 삭제는 첨부를 되살린다)
    if (!found || (found.item.notes.length ? !contents.size : !found.item.attachments.length)) throw new NotFoundError("trash_empty");
    const s3 = found.s3;
    const item = { ...found.item, notes: found.item.notes.filter((p) => contents.has(p)) };
    const targets = restoreTargets([...item.notes, ...item.attachments], item.node, ctx.files);
    const ops: Op[] = [];
    const restored: [string, string][] = [];
    let lost = item.lost;
    for (const p of item.notes) {
      ops.push({ op: "write", path: targets.get(p)!, content: contents.get(p)!, baseHash: null });
      restored.push([p, targets.get(p)!]);
    }
    for (const p of item.attachments) {
      const sha = s3.get(p);
      const data = sha ? await this.vault.blobSource!(sha) : bytes.get(p);
      if (!data) {
        lost++;
        continue;
      }
      ops.push({ op: "put", path: targets.get(p)!, data: new Uint8Array(data) });
      restored.push([p, targets.get(p)!]);
    }
    const res = await this.batch(ops, this.vault.text().commit.restoreDeleted(item.node ?? (item.notes[0] ?? item.attachments[0]).replace(/\.md$/i, "")));
    return { restored, lost, rev: res.rev };
  }

  // ── 안 쓰는 첨부 정리(소유자 화면만. 에이전트 도구는 없다) ──

  private cleaner(): UnusedCleaner {
    if (this.principal.kind !== "owner") throw new ForbiddenError("unused_owner_only");
    return new UnusedCleaner(this.vault, {
      wiki: this.wiki,
      pending: async () => (await this.review?.pendingContents()) ?? { texts: [], files: [] },
      trashed: () => this.trashedContents(),
    });
  }

  unusedAttachments(opts: { folder?: string } = {}): Promise<UnusedReport> {
    return this.cleaner().find(normalizeFolder(opts.folder));
  }

  deleteUnusedAttachments(files: UnusedAttachment[]): Promise<UnusedDeleteResult> {
    return this.cleaner().delete(files, this.author);
  }

  /** 휴지통에 있는(되살릴 수 있는) 노트와 글 첨부의 지우기 직전 내용. 큰 것은 흘려 읽고, 작은 것만 조금씩 모아 읽는다 */
  private async *trashedContents(): AsyncGenerator<TrashedFile> {
    const ctx = await this.trashContext("");
    const { git } = this.vault;
    let after: string | null = null;
    for (;;) {
      const page: Awaited<ReturnType<Vault["git"]["deletions"]>> = await git.deletions(after, 200);
      const specs: { rev: string; path: string }[] = [];
      for (const c of page.commits) {
        const found = await this.trashItem(c, ctx);
        if (!found) continue;
        for (const p of [...found.item.notes, ...found.item.attachments.filter(isTextAttachment)]) {
          const sha = found.s3.get(p);
          if (sha) yield* this.trashedBlob(p, sha);
          else specs.push({ rev: `${c.rev}^`, path: p });
        }
      }
      const sizes = await git.sizes(specs);
      for (let i = 0; i < specs.length;) {
        const { rev, path: p } = specs[i];
        if ((sizes[i] ?? 0) > SMALL_FILE) {
          yield { path: p, open: () => git.stream(rev, p) };
          i++;
          continue;
        }
        const from = i;
        for (let bytes = 0; i < specs.length && (sizes[i] ?? 0) <= SMALL_FILE && bytes < 8 * SMALL_FILE; i++) bytes += sizes[i] ?? 0;
        const group = specs.slice(from, i);
        for (const [k, data] of (await git.readMany(group)).entries()) if (data) yield { path: group[k].path, open: () => [data] };
      }
      if (!page.more || !page.last) return;
      after = page.last;
    }
  }

  /** S3 에 둔 휴지통의 글 첨부 하나를 임시 파일로 받아 준다. 저장소에 없는 것은 되살릴 수도 없으므로 건너뛴다 */
  private async *trashedBlob(p: string, sha: string): AsyncGenerator<TrashedFile> {
    const dir = await mkdtemp(path.join(os.tmpdir(), "keyring-trash-"));
    try {
      const file = path.join(dir, "blob");
      let got: boolean;
      try {
        got = (await this.vault.blobFile?.(sha, file)) ?? false;
      } catch {
        yield { path: p, open: null };
        return;
      }
      if (got) yield { path: p, open: () => fileChunks(file) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** 에이전트가 자기 권한 표를 확인할 때. 하위 토큰이면 발급자 이름을 함께 준다 */
  whoami() {
    if (this.principal.kind === "owner") return { name: this.principal.name, kind: "owner", rules: { "/": "delete" as Level } };
    const me = { name: this.principal.name, kind: "agent", rules: this.principal.policy.toJSON() };
    return this.principal.issuedBy === undefined ? me : { ...me, issuedBy: this.principal.issuedBy };
  }

  // ── 하위 토큰 발급: 에이전트만. 소유자는 관리 API 를 쓴다 ──

  private issuer() {
    if (this.principal.kind !== "agent" || !this.tokens) throw new ForbiddenError("issue_agent_only");
    return { name: this.principal.name, tokens: this.tokens };
  }

  /**
   * 하위 토큰 `<발급자>-<suffix>` 를 만든다. 토큰 원문과 MCP 설정 예시는 이때 한 번만 준다.
   * baseUrl 은 /llms.txt 와 같은 PUBLIC_URL(끝 슬래시 없음)이고, 없으면 상대 경로(/mcp)가 된다
   */
  issueToken(suffix: string, rules: Record<string, Level>, baseUrl: string) {
    const { name: issuer, tokens } = this.issuer();
    const { name, token } = tokens.createChild(issuer, suffix, rules);
    return issued(name, token, baseUrl);
  }

  /** 자기가 발급한 하위 토큰 목록(토큰 원문은 없다) */
  issuedTokens(): { name: string; rules: Record<string, Level>; createdAt: string; lastUsed: string | null }[] {
    const { name: issuer, tokens } = this.issuer();
    return tokens
      .childrenOf(issuer)
      .map((a) => ({ name: a.name, rules: a.rules, createdAt: a.createdAt, lastUsed: tokens.lastUsed.get(a.name)?.toISOString() ?? null }));
  }

  /** 자기가 발급한 하위 토큰을 새로 발급한다(이전 토큰은 바로 무효). 남의 이름은 없는 에이전트와 같다 */
  rotateIssued(name: string, baseUrl: string) {
    const { name: issuer, tokens } = this.issuer();
    const token = notFoundIfMissing(() => tokens.rotateChild(issuer, name));
    return issued(name, token, baseUrl);
  }

  /** 자기가 발급한 하위 토큰을 지운다. 남의 이름은 없는 에이전트와 같다 */
  revokeIssued(name: string): { ok: true } {
    const { name: issuer, tokens } = this.issuer();
    notFoundIfMissing(() => tokens.removeChild(issuer, name));
    return { ok: true };
  }
}

function issued(name: string, token: string, baseUrl: string) {
  return { name, token, mcp: { url: `${baseUrl}/mcp`, headers: { Authorization: `Bearer ${token}` } } };
}

/** ConfigStore 는 없는 이름을 PathError(400)로 낸다. 에이전트에게는 다른 없는 문서처럼 404 로 준다 */
function notFoundIfMissing<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof PathError && e.code === "agent_missing") throw new NotFoundError("agent_missing", e.params);
    throw e;
  }
}
