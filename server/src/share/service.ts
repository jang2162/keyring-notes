import { buildNodeTree, findNode, foldPath, isVaultSettingsPath, sortChildren, stripMd, type VaultNode, type ZipSource } from "@keyring-notes/core";
import { splitFrontmatter } from "@keyring-notes/markdown";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import { atLeast } from "../access.js";
import { hashPassword, verifyPassword, type ConfigStore } from "../config.js";
import type { VaultChange } from "../events.js";
import { LoginLimiter, PASSWORD_LIMIT } from "../loginLimit.js";
import type { ScopedVault } from "../scoped.js";
import { ConflictError, KeyedError, NotFoundError, type ChangeDetail, type Vault } from "../vault.js";
import type { Wiki } from "../wiki.js";
import type { ShareFiles } from "./files.js";
import { hasLocation } from "./location.js";
import { notesOf, SharePages, type Page } from "./pages.js";
import { MAX_NOTE, Renderer } from "./renderer.js";
import type { ShareReport } from "./render.js";
import type { Item, Share, ShareStore } from "./store.js";
import { fileKey, tableKey, type LinkTable, type Rendered } from "./worker.js";

export interface ShareInput {
  path: string;
  /** 함께 공유할 하위 노트(공유한 노트는 늘 든다) */
  notes: string[];
  pinned: boolean;
  access: "link" | "password";
  /** 없으면 지금 비밀번호를 그대로 쓴다 */
  password?: string;
  /** 며칠 뒤 닫을지. null 이면 중지할 때까지. 없으면 지금 값 그대로 */
  days?: number | null;
}

export interface OpenPage {
  share: Share;
  item: Item;
  notes: Item[];
  /** 그릴 수 없는 노트면 null */
  html: string | null;
}

export const MAX_NOTES = 500;
const DAY_MS = 86400_000;
/** 촬영 위치를 볼 파일의 크기 */
const MAX_PHOTO = 64_000_000;
const RETRY_MS = 5000;
/** 비밀번호를 입력한 뒤 다시 묻지 않는 시간 */
export const PASS_HOURS = 12;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
export const titleOf = (p: string) => stripMd(p).split("/").pop()!;
const under = (root: string, p: string) => p.startsWith(`${stripMd(root)}/`);
/** 한 노트를 고친 사람인가. 에이전트의 메일은 `<이름>@agent.keyring-notes.local` 이다(config.ts) */
const isPerson = (email: string) => email.endsWith("@keyring-notes.local");
const bodyOf = (text: string) => splitFrontmatter(text).body;

type Change = { paths: readonly string[] } & ChangeDetail;

/**
 * 링크로 공유한 노트. 목록은 PostgreSQL(store.ts), 키와 고정한 내용은 조직 폴더(files.ts), 그리기는 다른 스레드(renderer.ts)에 있다.
 *
 * **지키는 것**
 *
 * - 공유에 든 노트는 목록이다. 폴더나 규칙으로 정하지 않아, 새로 생기거나 옮겨 온 노트가 저절로 나가지 않는다.
 * - 메모리의 상태가 먼저다. 닫기, 삭제, 이동은 메모리에서 바로 반영하고 DB 에는 뒤이어 적는다(flush). DB 에 적지 못한 채 서버가 꺼지면
 *   `seen` 이 옛 커밋에 남아, 다음에 켤 때 catchUp 이 그 사이의 일을 살핀다.
 * - 열지는 메모리, DB, `closed` 파일 셋이 모두 열렸다고 할 때만 연다. DB 가 끊기면 닫힌다.
 * - 모르면 닫거나 멈춘다. 멈춘 것은 사람이 다시 연다.
 */
export class ShareService {
  /** 첨부 주소의 서명 자리. 그린 HTML 을 내보낼 때마다 새 서명으로 바꾼다. 무작위라 노트가 지어내 서명을 얻지 못한다 */
  readonly signSlot = randomBytes(18).toString("hex");
  /** 로그인의 한도(app.ts)와 따로 만든다. 기다리는 수의 한도와 줄이 하나라, 함께 쓰면 바깥 사람이 주인의 로그인을 막을 수 있다 */
  readonly limiter = new LoginLimiter();

  private shares = new Map<string, Share>();
  private readonly pages: SharePages;
  private readonly renderer = new Renderer();

  private loaded = false;
  private loading: Promise<void> | null = null;
  private failedAt = -Infinity;
  /** 여는 사이에 볼트가 바뀌었다 */
  private missed = false;
  /** 백업에서 복원하는 중 */
  private restoring = false;
  private restores = 0;
  /** 모두 중지한 횟수. 아직 목록에 없는, 만드는 중인 공유까지 닫는다 */
  private stops = 0;
  /** 고정한 내용이 지금 노트와 다른지 본 결과. 그 노트나 첨부가 바뀌면 버린다 */
  private diffs = new Map<string, boolean>();
  /** 저장하는 사이의 변경. 저장한 공유에 이어서 적용한다 */
  private late: Change[] | null = null;

  private queue: Promise<unknown> = Promise.resolve();
  /** 아직 DB 에 적지 못한 것 */
  private dirty = new Map<string, Share>();
  private removed = new Map<string, string>();
  private rev: string | null = null;
  private flushing: Promise<void> = Promise.resolve();
  private retry: NodeJS.Timeout | null = null;
  private daily: NodeJS.Timeout | null = null;
  private warming: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private d: {
      store: ShareStore;
      files: ShareFiles;
      vault: Vault;
      wiki: Wiki;
      config: ConfigStore;
      owner: () => ScopedVault;
      base: string | null;
    },
  ) {
    this.pages = new SharePages(
      d.vault,
      d.files,
      this.renderer,
      (id) => this.shares.get(id),
      (s) => this.address(s),
    );
  }

  // ── 켜고 끄기 ──

  /** 공유를 읽는다. DB 에 닿지 않으면 던지고, 다음에 부를 때 다시 해 본다. 읽기 전에는 아무것도 열리지 않는다 */
  ready(): Promise<void> {
    if (this.loaded) return Promise.resolve();
    if (this.stopped || this.restoring || performance.now() - this.failedAt < RETRY_MS) return Promise.reject(new KeyedError("share_unavailable"));
    this.loading ??= this.load()
      .catch((e) => {
        console.error("shares are unavailable:", e instanceof Error ? e.message : e);
        this.failedAt = performance.now();
        throw new KeyedError("share_unavailable");
      })
      .finally(() => (this.loading = null));
    return this.loading;
  }

  private async load(): Promise<void> {
    const { store, files, vault } = this.d;
    await files.load();
    const stored = await store.all();
    // 키만 잃은 서버. 보낸 링크는 해시로 찾으므로 계속 열리지만 주소를 다시 보일 수 없다
    if (stored.length > 0) await files.makeKey();
    const seen = await files.seen();
    for (;;) {
      this.missed = false;
      this.dirty.clear();
      this.removed.clear();
      this.shares = new Map(stored.map((s) => [s.id, s]));
      for (const s of stored) if (files.closed.has(s.hash)) this.drop(s);
      const head = await vault.git.head();
      if (this.shares.size > 0) await this.catchUp(seen, head);
      if (this.missed) continue;
      this.rev = head;
      this.loaded = true;
      break;
    }
    this.flushSoon();
    this.warm();
    const sweep = () => void this.exclusive(() => this.sweep()).catch((e) => console.error("share cleanup failed", e));
    sweep();
    this.daily ??= setInterval(sweep, DAY_MS).unref();
  }

  /**
   * 공유가 보지 못한 사이의 커밋을 살핀다: 앞 버전으로 돌던 동안, DB 가 끊긴 동안, 적기 전에 꺼진 때.
   * 그 사이 에이전트가 고친 것은 검토를 지나지 않았을 수 있고(앞 버전은 공유를 모른다), 지웠다 다시 만든 노트는 다른 노트다
   */
  private async catchUp(seen: string | null, head: string | null): Promise<void> {
    const commits = seen && head ? await this.d.vault.git.since(seen, head) : null;
    const present = new Set((await this.d.vault.allFiles()).map(foldPath));
    const gone = new Set<string>();
    const byAgent = new Set<string>();
    for (const c of commits ?? []) {
      for (const [status, p] of c.files) {
        if (status === "D") gone.add(foldPath(p));
        if (!isPerson(c.email)) byAgent.add(foldPath(p));
      }
    }
    // 어느 첨부가 보이는지는 그려 봐야 안다. 에이전트가 첨부를 바꿨으면 모두 멈춘다
    const attachment = [...byAgent].some((p) => !p.endsWith(".md"));
    const lost = (p: string) => gone.has(foldPath(p)) || !present.has(foldPath(p));
    for (const s of this.shares.values()) {
      const next = this.settle(s, { moves: new Map(), lost });
      if (!next) continue;
      if (next.pinned || next.paused) continue;
      if (!commits) this.put({ ...next, paused: "restored" });
      else if (attachment || notesOf(next).some((i) => byAgent.has(foldPath(i.path)))) this.put({ ...next, paused: "agent" });
    }
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.daily) clearInterval(this.daily);
    await this.queue;
    await this.warming;
    await this.flush().catch(() => undefined);
    if (this.retry) clearTimeout(this.retry);
    this.loaded = false;
    await this.renderer.close();
    await this.d.store.close();
  }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(work);
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** 쓰지 않는 고정 내용을 지운다 */
  sweep = (now?: number): Promise<number> =>
    this.loaded ? this.d.files.sweep(new Set([...this.shares.values()].flatMap((s) => s.items.flatMap((i) => i.blob ?? []))), now) : Promise.resolve(0);

  // ── 상태를 바꾸고 적기 ──

  private put(s: Share): void {
    this.shares.set(s.id, s);
    this.dirty.set(s.id, s);
  }
  private drop(s: Share): void {
    this.shares.delete(s.id);
    this.dirty.delete(s.id);
    this.removed.set(s.id, s.hash);
    this.pages.forget(s.id);
    this.diffs.delete(s.id);
  }

  private flush(): Promise<void> {
    const turn = this.flushing.then(async () => {
      const write = [...this.dirty];
      const remove = [...this.removed];
      const { rev } = this;
      for (const [, hash] of remove) await this.d.files.addClosed(hash);
      if (write.length + remove.length > 0) {
        await this.d.store.apply(
          write.map(([, s]) => s),
          remove.map(([id]) => id),
        );
      }
      for (const [id, s] of write) if (this.dirty.get(id) === s) this.dirty.delete(id);
      for (const [id] of remove) this.removed.delete(id);
      // 적은 뒤에만 앞으로 옮긴다. 순서가 바뀌면 그 사이의 이동과 삭제를 다음에 켤 때 모른다
      if (rev !== null && this.shares.size > 0) await this.d.files.setSeen(rev);
      if (this.rev === rev) this.rev = null;
    });
    this.flushing = turn.catch(() => undefined);
    return turn;
  }
  private flushSoon(): void {
    void this.flush().catch((e) => {
      console.error("shares could not be saved, will retry:", e instanceof Error ? e.message : e);
      if (this.stopped || this.retry) return;
      this.retry = setTimeout(() => {
        this.retry = null;
        this.flushSoon();
      }, RETRY_MS).unref();
    });
  }

  // ── 볼트가 바뀌었을 때 ──

  /** 이 서버의 쓰기 하나(Vault.onChange). 다음 쓰기와 응답이 이것을 기다리므로 메모리만 고친다 */
  onChange(paths: readonly string[], { moves, gone }: ChangeDetail): void {
    if (!this.loaded) {
      this.missed = true;
      return;
    }
    const change = { paths, moves, gone };
    this.late?.push(change);
    const hit = new Set(paths.map(foldPath));
    for (const s of this.shares.values()) {
      if (s.items.some((i) => hit.has(foldPath(i.path)))) this.diffs.delete(s.id);
      this.applyChange(s, change);
    }
    this.pages.changed(this.live(), paths, gone);
    this.warm();
  }

  private applyChange(s: Share, { moves, gone }: Change): Share | null {
    const goneFolded = new Set([...gone].map(foldPath));
    return this.settle(s, { moves, lost: (p) => goneFolded.has(foldPath(p)) });
  }

  /** 옮기거나 지운 노트를 목록에 반영한다. 닫혔으면 null */
  private settle(s: Share, { moves, lost }: { moves: ReadonlyMap<string, string>; lost: (p: string) => boolean }): Share | null {
    if (s.root === null) return s;
    const to = new Map([...moves].map(([from, dest]) => [foldPath(from), dest]));
    const now = (p: string): string | null => {
      const dest = to.get(foldPath(p));
      if (dest !== undefined) return dest;
      return lost(p) ? null : p;
    };
    const root = now(s.root);
    if (s.pinned) {
      if (root === s.root) return s;
      const next = { ...s, root };
      this.put(next);
      return next;
    }
    if (root === null) {
      this.drop(s);
      return null;
    }
    // 공유한 노트의 아래를 벗어난 하위 노트는 빠진다. 돌아와도 저절로 들어오지 않는다
    const items = s.items.flatMap((i, n) => {
      const p = n === 0 ? root : now(i.path);
      return p === null || (n > 0 && !under(root, p)) ? [] : [p === i.path ? i : { ...i, path: p }];
    });
    if (root === s.root && items.length === s.items.length && items.every((i, n) => i === s.items[n])) return s;
    const next = { ...s, root, items };
    this.put(next);
    this.pages.forget(s.id);
    return next;
  }

  /** 커밋을 알린 뒤(Vault.onAnnounce). 서버 밖에서 바뀐 것은 onChange 가 듣지 못해 여기서 받는다 */
  async onAnnounce({ rev, paths, outside }: VaultChange): Promise<void> {
    if (outside && paths) {
      const found = await Promise.all(
        paths.map((p) =>
          access(path.join(this.d.vault.root, p)).then(
            () => true,
            () => false,
          ),
        ),
      );
      this.onChange(paths, { moves: new Map(), gone: new Set(paths.filter((_, i) => !found[i])) });
    }
    if (!this.loaded) return;
    if (rev !== null) this.rev = rev;
    this.flushSoon();
  }

  /** 백업에서 복원하기 전에 부른다. 노트가 통째로 바뀌므로 고정하지 않은 공유는 사람이 다시 볼 때까지 멈춘다 */
  async beforeRestore(): Promise<void> {
    // 먼저 막는다. 여는 중이던 것이 있으면 끝난 뒤에 멈춘다
    this.restoring = true;
    this.restores++;
    await this.loading?.catch(() => undefined);
    if (!this.loaded) return;
    for (const s of this.live()) this.put({ ...s, paused: "restored" });
    // DB 에 적지 못해도 복원은 한다. 다음에 켤 때 이력이 이어지지 않는 것을 보고 멈춘다(catchUp)
    await this.flush().catch(() => this.flushSoon());
  }

  /** 복원이 끝났거나 실패했다 */
  async afterRestore(): Promise<void> {
    if (!this.loaded) {
      this.restoring = false;
      return;
    }
    const present = new Set((await this.d.vault.allFiles()).map(foldPath));
    this.pages.reset();
    this.diffs.clear();
    for (const s of this.shares.values()) this.settle(s, { moves: new Map(), lost: (p) => !present.has(foldPath(p)) });
    this.rev = await this.d.vault.git.head();
    this.restoring = false;
    await this.flush().catch(() => this.flushSoon());
  }

  // ── 에이전트의 변경 ──

  private isOpen = (s: Share): boolean => s.paused === null && !this.expired(s) && (s.pinned || !this.restoring);
  private expired = (s: Share): boolean => s.expiresAt !== null && s.expiresAt.getTime() <= Date.now();
  /** 볼트의 지금 내용을 내보내는 공유 */
  private live = (): Share[] => [...this.shares.values()].filter((s) => !s.pinned && s.paused === null);

  /** 고정하지 않은 공유가 하나라도 열려 있는가 */
  anyOut = (): boolean => this.live().some(this.isOpen);

  /** 이 경로가 바뀌면 바깥에 보이는 것이 달라지는가. 에이전트의 이런 변경은 사람이 승인한 뒤에 들어간다(ReviewQueue) */
  goesOut = (paths: readonly string[]): boolean =>
    this.live()
      .filter(this.isOpen)
      .some((s) => {
        const notes = new Set(notesOf(s).map((i) => foldPath(i.path)));
        return paths.some((p) => (/\.md$/i.test(p) ? notes.has(foldPath(p)) : this.pages.mayShow(s, p)));
      });

  /** 바뀐 노트를 뒤에서 미리 그린다. 어느 첨부가 나가는지 알아야 에이전트의 다른 첨부를 검토로 보내지 않는다 */
  private warm(): void {
    if (this.warming) return;
    this.warming = (async () => {
      for (const { id } of this.live()) {
        for (let n = 0; !this.stopped; n++) if (!(await this.pages.page(id, (s) => (s.pinned ? undefined : notesOf(s)[n]))) && !this.hasNote(id, n)) break;
      }
    })()
      .catch((e) => console.error("share render failed", e))
      .finally(() => (this.warming = null));
  }

  private hasNote = (id: string, n: number): boolean => {
    const s = this.shares.get(id);
    return !!s && !s.pinned && n < notesOf(s).length;
  };

  // ── 무엇이 나가는가 ──

  /** 노트와 그 아래의 노트(보이는 순서). 위키가 저절로 만드는 문서는 뺀 노트의 이름까지 늘어놓아 넣지 않는다 */
  private async nodes(root: string, tree?: VaultNode[]): Promise<{ path: string; depth: number }[]> {
    const top = findNode(tree ?? (await this.tree()), stripMd(root));
    const out: { path: string; depth: number }[] = [];
    const usable = (p: string | null): p is string => p !== null && !this.d.wiki.isGenerated(p) && !isVaultSettingsPath(p);
    if (!usable(top?.note ?? null) || top!.note !== root) throw new NotFoundError("doc_missing", { path: root });
    const walk = (n: VaultNode, depth: number) => {
      if (usable(n.note)) out.push({ path: n.note, depth });
      for (const c of sortChildren(n.children, n.sort ?? null, () => undefined)) walk(c, depth + 1);
    };
    walk(top!, 0);
    return out;
  }
  private tree = async (): Promise<VaultNode[]> => buildNodeTree((await this.d.owner().tree()) as Parameters<typeof buildNodeTree>[0]);

  /** 공유하지 않은 채로 한 번 그린다(미리보기, 고정). 실제로 내보내는 것과 같은 길이다 */
  private async trial(p: string, members: readonly string[], read: (p: string) => Promise<string | null>): Promise<Rendered> {
    await this.pages.list();
    return this.renderer.render({ path: p, members: members.map((m) => [m, m]), base: "", secret: this.signSlot, suffix: "" }, read);
  }

  /** 공유 창의 목록 */
  async preview(input: string) {
    await this.ready();
    const nodes = await this.nodes(input);
    if (nodes.length > MAX_NOTES) throw new KeyedError("share_too_many", { max: MAX_NOTES });
    const members = nodes.map((n) => n.path);
    const read = async (p: string) => {
      const text = await this.pages.note(p);
      return text !== null && text.length > MAX_NOTE ? null : text;
    };
    const notes = [];
    for (const n of nodes) {
      const r = await this.trial(n.path, members, read).catch(() => null);
      const found: ShareReport[] = r?.report ?? [];
      const labels = (kind: "link" | "embed" | "external") => [...new Set(found.flatMap((f) => (f.kind === kind ? [f.label] : [])))];
      const files = [];
      for (const [, p] of r?.files ?? []) {
        const data = (await this.d.vault.openRaw(p).catch(() => null))?.data;
        const size = !data ? 0 : data instanceof Uint8Array ? data.byteLength : data.size;
        const location = size > 0 && size <= MAX_PHOTO && hasLocation(p, data instanceof Uint8Array ? data : (await this.d.vault.readRaw(p)).data);
        files.push({ path: p, size, location });
      }
      notes.push({
        path: n.path,
        title: titleOf(n.path),
        depth: n.depth,
        /** 너무 길거나 깊어 보일 수 없다 */
        broken: r === null || r.html === null,
        files,
        /** 함께 고를 수 있는 노트로 가는 링크. 그 노트를 빼면 글자로만 보인다 */
        links: [...new Set(found.flatMap((f) => (f.kind === "note" && f.path !== n.path ? [f.path] : [])))],
        hiddenLinks: labels("link"),
        hiddenEmbeds: labels("embed"),
        external: labels("external"),
        widgets: found.filter((f) => f.kind === "widget").length,
      });
    }
    const { config } = this.d;
    const agents = config.get().agents.filter((a) => {
      const policy = config.policyOf(a.name);
      return policy && nodes.some((n) => atLeast(policy.level(n.path), "append"));
    }).length;
    const share = [...this.shares.values()].find((s) => s.root === input);
    return { path: input, notes, agents, devices: config.get().devices.length, base: this.d.base, share: share ? await this.describe(share) : null };
  }

  async describe(s: Share, tree?: VaultNode[]) {
    const notes = notesOf(s);
    const token = this.token(s.id);
    const known = new Set(s.items.filter((i) => i.kind !== "file").map((i) => i.path));
    const now = s.root === null ? [] : await this.nodes(s.root, tree).catch(() => []);
    return {
      id: s.id,
      path: s.root ?? notes[0]!.path,
      title: titleOf(s.root ?? notes[0]!.path),
      /** 키를 잃은 서버에서는 주소를 다시 보일 수 없다 */
      address: sha256(token) === s.hash ? `/s/${token}` : null,
      /** 바깥에 줄 전체 주소. PUBLIC_URL 이 없으면 null 이고, 화면이 자기 주소를 붙인다 */
      url: sha256(token) === s.hash && this.d.base ? `${this.d.base}/s/${token}` : null,
      pinned: s.pinned,
      pinnedAt: s.pinnedAt?.toISOString() ?? null,
      access: s.password ? ("password" as const) : ("link" as const),
      expiresAt: s.expiresAt?.toISOString() ?? null,
      expired: this.expired(s),
      paused: s.paused,
      createdAt: s.createdAt.toISOString(),
      notes: notes.map((i) => i.path),
      /** 고정한 내용이 지금 노트와 다르다 */
      differs: s.pinned && s.root !== null && (await this.differs(s)),
      /** 공유한 뒤에 생긴 하위 노트 */
      added: now.map((n) => n.path).filter((p) => !known.has(p)),
      exists: s.root !== null,
    };
  }

  /** 바깥에 보이지 않는 속성만 다른 것은 같은 것으로 본다 */
  private async differs(s: Share): Promise<boolean> {
    const known = this.diffs.get(s.id);
    if (known !== undefined) return known;
    const seq = this.d.vault.changeSeq;
    const value = await this.compare(s);
    if (seq === this.d.vault.changeSeq && this.shares.get(s.id) === s) this.diffs.set(s.id, value);
    return value;
  }
  private async compare(s: Share): Promise<boolean> {
    for (const i of s.items) {
      if (!i.blob) continue;
      if (i.kind === "note") {
        const [then, now] = [await this.d.files.text(i.blob), await this.pages.note(i.path)];
        if (then === null || now === null) return true;
        if (then !== now && bodyOf(then) !== bodyOf(now)) return true;
        continue;
      }
      const data = (await this.d.vault.openRaw(i.path).catch(() => null))?.data;
      if (!data || (await hashOf(data)) !== i.blob) return true;
    }
    return false;
  }

  async list() {
    await this.ready();
    const tree = await this.tree();
    const all = [...this.shares.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const out = [];
    for (const s of all) out.push(await this.describe(s, tree));
    return out;
  }

  // ── 사람이 하는 일 ──

  private get(id: string): Share {
    const s = this.shares.get(id);
    if (!s) throw new NotFoundError("share_missing");
    return s;
  }

  /**
   * 만들거나 바꾼다. 멈춘 공유는 열린다. 고정한 공유의 내용은 repin 이거나 노트를 더할 때만 새로 담는다 — 더한 노트만 새것으로
   * 담으면 서로 다른 때의 글이 섞인다
   */
  save(input: ShareInput, id?: string, repin = false) {
    return this.exclusive(async () => {
      await this.ready();
      // 적지 못한 것이 남아 있으면 먼저 적는다(지운 노트의 자리에 새 노트를 공유할 때 겹치지 않게)
      await this.flush().catch(() => {
        throw new KeyedError("share_unavailable");
      });
      const password = await this.passwordOf(input, id);
      if (this.shares.size === 0) {
        await this.d.files.makeKey();
        const head = await this.d.vault.git.head();
        if (head) await this.d.files.setSeen(head);
      }
      const { stops } = this;
      const ended = () => stops !== this.stops || (id !== undefined && !this.shares.has(id));
      for (let tries = 0; tries < 5; tries++) {
        if (this.restoring) break;
        const seq = this.d.vault.changeSeq;
        const { restores } = this;
        this.late = [];
        try {
          const built = await this.build(input, id ? this.get(id) : null, repin, password);
          if (ended()) throw new NotFoundError("share_missing");
          if (built.read && this.touched(seq, built.read)) continue;
          await this.d.store.apply([built.share], []).catch((e) => {
            console.error("share could not be saved:", e instanceof Error ? e.message : e);
            throw new KeyedError("share_unavailable");
          });
          if (ended()) {
            // 적는 사이에 중지했거나 노트를 지웠다. 방금 적은 행을 다시 지운다
            this.drop(built.share);
            await this.flush().catch(() => this.flushSoon());
            throw new NotFoundError("share_missing");
          }
          this.pages.forget(built.share.id);
          this.shares.set(built.share.id, built.share);
          this.diffs.delete(built.share.id);
          let s: Share | null = built.share;
          for (const change of this.late) s = s && this.applyChange(s, change);
          // 저장하는 사이에 복원이 시작됐으면 그 멈춤을 덮지 않는다
          if (s && restores !== this.restores && !s.pinned) this.put({ ...s, paused: "restored" });
          this.flushSoon();
          this.warm();
          return await this.describe(this.get(built.share.id));
        } finally {
          this.late = null;
        }
      }
      throw new ConflictError(null, "share_busy");
    });
  }

  private async passwordOf(input: ShareInput, id?: string): Promise<string | null> {
    if (input.access === "link") return null;
    if (input.password === undefined) {
      const kept = id ? this.get(id).password : null;
      if (kept) return kept;
    }
    // 한글은 기기마다 다른 글자로 들어온다(NFC, NFD)
    const given = (input.password ?? "").normalize("NFC");
    if (given.length < PASSWORD_MIN || given.length > PASSWORD_MAX) throw new KeyedError("share_password", { min: PASSWORD_MIN, max: PASSWORD_MAX });
    return hashPassword(given);
  }

  /** 읽는 사이에 바뀌었으면 다시 담는다. 고정한 것은 한때의 내용이어야 한다 */
  private touched(seq: number, read: ReadonlySet<string>): boolean {
    const since = this.d.vault.changesSince(seq);
    return since === null || since.some((p) => read.has(foldPath(p)));
  }

  private async build(input: ShareInput, old: Share | null, repin: boolean, password: string | null): Promise<{ share: Share; read?: Set<string> }> {
    const root = old ? old.root : input.path;
    if (!old && [...this.shares.values()].some((s) => s.root === root)) throw new ConflictError(null, "share_exists");
    const present = root === null ? [] : (await this.nodes(root)).map((n) => n.path);
    const keep = old?.pinned && input.pinned && !repin ? notesOf(old) : null;
    const wants = new Set(input.notes);
    const chosen = present.filter((p, n) => n === 0 || wants.has(p));
    const adds = keep !== null && chosen.some((p) => wants.has(p) && !keep.some((i) => i.path === p));
    // 노트를 지운 뒤의 고정한 공유는 있는 내용 안에서만 바꾼다
    if (root === null && !keep) throw new NotFoundError("doc_missing", { path: notesOf(old!)[0]!.path });
    if (chosen.length > MAX_NOTES) throw new KeyedError("share_too_many", { max: MAX_NOTES });

    const id = old?.id ?? randomUUID();
    const share = {
      id,
      root,
      pinned: input.pinned,
      hash: old?.hash ?? sha256(this.token(id)),
      password,
      passwordRev: (old?.passwordRev ?? 0) + (old && password !== old.password ? 1 : 0),
      expiresAt: input.days === undefined ? (old?.expiresAt ?? null) : input.days === null ? null : new Date(Date.now() + input.days * DAY_MS),
      paused: null,
      createdAt: old?.createdAt ?? new Date(),
    };
    const keyOf = (p: string) => old?.items.find((i) => i.path === p && i.kind !== "file")?.key ?? randomBytes(9).toString("base64url");
    const left = (items: Item[]): Item[] => [
      ...items,
      ...present.filter((p) => !items.some((i) => i.path === p)).map((p): Item => ({ key: keyOf(p), kind: "left", path: p, blob: null })),
    ];
    if (keep && (!adds || root === null)) {
      const notes = keep.filter((i, n) => n === 0 || wants.has(i.path));
      return { share: { ...share, links: old!.links, pinnedAt: old!.pinnedAt, items: left([...notes, ...old!.items.filter((i) => i.kind === "file")]) } };
    }
    const notes = chosen.map((p): Item => ({ key: keyOf(p), kind: "note", path: p, blob: null }));
    if (!input.pinned) return { share: { ...share, links: null, pinnedAt: null, items: left(notes) } };
    const { items, links } = await this.freeze(notes, this.address({ id, password }).secret);
    return { share: { ...share, links, pinnedAt: new Date(), items: left(items) }, read: new Set(items.map((i) => foldPath(i.path))) };
  }

  /** 지금 내용을 담는다: 글, 나가는 첨부, 링크가 가리키는 곳 */
  private async freeze(notes: Item[], secret: string): Promise<{ items: Item[]; links: LinkTable }> {
    const { files, vault } = this.d;
    const texts = new Map<string, string>();
    for (const i of notes) {
      const text = await this.pages.note(i.path);
      if (text === null) throw new NotFoundError("doc_missing", { path: i.path });
      texts.set(i.path, text);
    }
    const members = notes.map((i) => i.path);
    const out = new Set<string>();
    const links: LinkTable = {};
    for (const i of notes) {
      const r = await this.trial(i.path, members, async (p) => {
        const text = texts.get(p) ?? null;
        return text !== null && text.length > MAX_NOTE ? null : text;
      });
      const shown = new Set(r.files.map(([, p]) => p));
      for (const p of shown) out.add(p);
      // 공유에 들지 않은 노트를 가리킨 것은 적지 않는다
      for (const { target, from, exact, to } of r.refs) if (to && (texts.has(to) || shown.has(to))) (links[from] ??= {})[tableKey(target, exact)] = to;
    }
    const items: Item[] = [];
    for (const i of notes) items.push({ ...i, blob: await files.store(Buffer.from(texts.get(i.path)!)) });
    for (const p of out) {
      const { data } = await vault.openRaw(p);
      items.push({ key: fileKey(secret, p), kind: "file", path: p, blob: await files.store(data) });
    }
    return { items, links };
  }

  /**
   * 중지한다. 옛 주소는 다시 쓰지 않는다. DB 가 끊겨 있어도 닫힌다. **저장의 줄에서 기다리지 않는다** — 큰 공유를 고정하는 동안에도 바로
   * 닫히고, 하던 저장은 끝에서 닫힌 것을 보고 그만둔다(save)
   */
  stop = (id: string): Promise<void> => this.ready().then(() => this.end([this.get(id)]));
  stopAll = (): Promise<void> =>
    this.ready().then(() => {
      this.stops++;
      return this.end([...this.shares.values()]);
    });
  private async end(shares: Share[]): Promise<void> {
    for (const s of shares) this.drop(s);
    try {
      for (const s of shares) await this.d.files.addClosed(s.hash);
    } catch (e) {
      // 지금은 닫혔지만 닫은 기록이 없다. 다시 켜면 열릴 수 있으니 알리고, 적힐 때까지 다시 해 본다
      this.flushSoon();
      throw e;
    }
    await this.flush().catch(() => this.flushSoon());
  }

  // ── 바깥에서 온 요청 ──

  private token = (id: string) => createHmac("sha256", this.d.files.key).update(`address\0${id}`).digest().subarray(0, 24).toString("base64url");
  private address(s: Pick<Share, "id" | "password">) {
    const secret = createHmac("sha256", this.d.files.key).update(`names\0${s.id}`).digest("base64url");
    return { base: `/s/${this.token(s.id)}`, secret, suffix: s.password ? `?t=${this.signSlot}` : "" };
  }

  /** 열린 공유. 없음, 중지, 만료, 멈춤, 틀린 주소, 끊긴 DB 를 가르지 않고 null */
  async find(token: string): Promise<Share | null> {
    if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return null;
    try {
      await this.ready();
      const hash = sha256(token);
      const id = await this.d.store.find(hash);
      const s = id === null ? undefined : this.shares.get(id);
      return s && s.hash === hash && !this.d.files.closed.has(hash) && this.isOpen(s) ? s : null;
    } catch (e) {
      if (!(e instanceof KeyedError)) console.error("share lookup failed:", e instanceof Error ? e.message : e);
      return null;
    }
  }

  /**
   * 내보내기 직전에 본다. 기다리는 사이에 중지, 만료, 멈춤, 비밀번호나 목록의 변경이 있었을 수 있다. asked 는 요청이 들어올 때
   * 비밀번호를 확인한 공유다
   */
  private mayLeave = (p: Page, asked: Share): boolean =>
    p.fresh() && this.isOpen(p.share) && p.share.password === asked.password && p.share.passwordRev === asked.passwordRev;

  /** key 가 null 이면 맨 위 노트 */
  async page(asked: Share, key: string | null): Promise<OpenPage | null> {
    const p = await this.pages.page(asked.id, (s) => notesOf(s).find((i, n) => (key === null ? n === 0 : n > 0 && i.key === key)));
    return p && this.mayLeave(p, asked) ? { share: p.share, item: p.item, notes: notesOf(p.share), html: p.rendered.html } : null;
  }

  /** 공유한 노트가 보이는 첨부 */
  async file(asked: Share, key: string): Promise<{ path: string; data: Uint8Array | ZipSource } | null> {
    for (const { key: note } of notesOf(asked)) {
      const p = await this.pages.page(asked.id, (s) => notesOf(s).find((i) => i.key === note));
      const at = p?.rendered.files.find(([k]) => k === key)?.[1];
      if (!p || at === undefined) continue;
      const blob = p.share.items.find((i) => i.kind === "file" && i.path === at)?.blob;
      const data = p.share.pinned
        ? blob && (await this.d.files.source(blob))
        : await this.d.vault.openRaw(at).then(
            (r) => r.data,
            () => null,
          );
      return data && this.mayLeave(p, asked) ? { path: at, data } : null;
    }
    return null;
  }

  /** 맞으면 true. 한도에 닿으면 TooManyAttemptsError */
  checkPassword = (s: Share, given: string, signal?: AbortSignal): Promise<boolean> =>
    this.limiter.check({
      bucket: `share:${s.id}`,
      max: PASSWORD_LIMIT,
      signal,
      compare: async () => s.password !== null && (await verifyPassword(given.normalize("NFC"), s.password)),
    });

  /** 비밀번호를 입력했다는 표. 비밀번호를 바꾸면 모두 못 쓴다. page 는 쿠키에, file 은 첨부 주소에 쓰고 서로 바꿔 쓰지 못한다 */
  pass(s: Share, use: "page" | "file", now = Date.now()): string {
    const until = now + PASS_HOURS * 3600_000;
    return `${until.toString(36)}.${this.passSig(s, use, until)}`;
  }
  private passSig = (s: Share, use: string, until: number) =>
    createHmac("sha256", this.d.files.key).update(`pass\0${use}\0${s.id}\0${s.passwordRev}\0${until}`).digest("base64url");
  passed(s: Share, use: "page" | "file", value: string | undefined, now = Date.now()): boolean {
    const m = /^([0-9a-z]{1,11})\.([\w-]{43})$/.exec(value ?? "");
    if (!m) return false;
    const until = Number.parseInt(m[1]!, 36);
    const want = Buffer.from(this.passSig(s, use, until));
    const got = Buffer.from(m[2]!);
    return until > now && timingSafeEqual(want, got);
  }
}

async function hashOf(data: Uint8Array | ZipSource): Promise<string> {
  if (data instanceof Uint8Array) return sha256(data);
  const h = createHash("sha256");
  for await (const chunk of data.read()) h.update(chunk);
  return h.digest("hex");
}
