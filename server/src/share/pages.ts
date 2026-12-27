import { foldPath, VAULT_SETTINGS_PATH, workspaceOf } from "@keyring-notes/core";
import { errorText } from "../logText.js";
import { NotFoundError, type Vault } from "../vault.js";
import type { ShareFiles } from "./files.js";
import { MAX_NOTE, type Renderer } from "./renderer.js";
import type { Item, Share } from "./store.js";
import type { DailySource, Ref, Rendered } from "./worker.js";

/** 기억하는 HTML 의 합(글자 수). 넘으면 오래된 것부터 버리고 다시 그린다 */
const MAX_HTML = 64_000_000;

export interface Page {
  /** 이 화면을 그린 공유 */
  share: Share;
  item: Item;
  rendered: Rendered;
  /** 아직 그 공유가 지금의 것인가 */
  fresh: () => boolean;
}

interface Entry {
  /** 이것으로 그렸다. 지금의 공유와 다르면 쓰지 않는다 */
  share: Share;
  /** 그리는 중이거나 그린 것. 노트가 없으면 null */
  result: Promise<Rendered | null>;
  /** 그리기가 끝났다 */
  done?: Rendered | null;
  /** 이 노트가 가리키는 파일의 이름(접은 것). 모르면(그리지 못했다) null */
  names?: Set<string> | null;
}

const base = (p: string) => p.split("/").pop()!;
const keyOf = (s: Share, item: Item) => `${s.id}\0${item.key}`;
export const notesOf = (s: Share): Item[] => s.items.filter((i) => i.kind === "note");

/**
 * 그린 노트를 기억하고, 볼트가 바뀌면 달라질 수 있는 것만 버린다.
 *
 * 버리는 것: 바뀐 노트, 그것을 끼워 넣은 노트, 파일이 늘거나 줄어 링크가 다른 곳을 가리키게 된 노트. 고정한 공유는 볼트와 상관없다.
 */
export class SharePages {
  private cache = new Map<string, Entry>();
  private html = 0;
  /** 볼트의 파일 경로. 처음 그릴 때 읽고, 그 뒤로는 바뀐 것만 고친다 */
  private paths: Set<string> | null = null;
  private listing: Promise<void> | null = null;
  /** 링크가 가리키는 곳을 다시 보는 중. 끝나야 기억한 것을 내보낸다 */
  private settled: Promise<void> = Promise.resolve();

  constructor(
    private vault: Vault,
    private files: ShareFiles,
    private renderer: Renderer,
    /** 지금 등록된 공유 */
    private current: (id: string) => Share | undefined,
    /** 공유마다 다른 주소와 비밀 */
    private address: (s: Share) => { base: string; secret: string; suffix: string },
  ) {}

  private daily(): DailySource {
    const roots = new Set<string>();
    for (const p of this.paths ?? []) {
      const at = p.indexOf("/");
      const ws = at < 0 ? workspaceOf(p) : p.slice(0, at);
      if (ws) roots.add(ws);
    }
    return { settings: this.vault.sharedSettings(), roots: [...roots].sort(), lang: this.vault.fallbackLang };
  }

  /** 볼트의 파일 목록을 그리는 스레드에 준다. 링크를 풀기 전에 부른다 */
  list(): Promise<void> {
    if (this.paths) return Promise.resolve();
    this.listing ??= (async () => {
      for (;;) {
        const seq = this.vault.changeSeq;
        const paths = new Set(await this.vault.allFiles());
        if (seq !== this.vault.changeSeq) continue;
        this.paths = paths;
        this.renderer.setPaths(paths, this.daily());
        return;
      }
    })().finally(() => (this.listing = null));
    return this.listing;
  }

  /**
   * 지금 등록된 공유의 노트 하나. 공유나 노트가 없으면 null.
   *
   * **옛 Share 로 그린 것은 기억하지도 내보내지도 않는다.** 그리는 사이에 하위 노트를 빼거나 고정하거나 옮기면 Share 가 새것으로
   * 바뀐다. 그때는 지금의 Share 로 다시 그린다. 받은 쪽도 기다린 뒤에는 내보내기 직전에 fresh 를 본다
   */
  async page(id: string, pick: (s: Share) => Item | undefined): Promise<Page | null> {
    for (let tries = 0; ; tries++) {
      if (!this.current(id)?.links) await this.list();
      await this.settled;
      const s = this.current(id);
      const item = s && pick(s);
      if (!item) return null;
      const key = keyOf(s, item);
      let e = this.cache.get(key);
      if (e?.share !== s) {
        this.drop(key);
        this.cache.set(key, (e = this.start(s, item, key)));
      }
      const rendered = await e.result;
      const same = () => this.current(id) === s;
      // 같은 공유에서 노트의 글만 계속 바뀌면 몇 번 뒤에는 마지막에 그린 것을 준다
      if (same() && (this.cache.get(key) === e || tries >= 4)) return rendered && { share: s, item, rendered, fresh: same };
    }
  }

  private start(s: Share, item: Item, key: string): Entry {
    let missing = false;
    const read = async (p: string): Promise<string | null> => {
      const i = s.items.find((x) => x.kind === "note" && x.path === p);
      const text = !i ? null : s.pinned ? i.blob && (await this.files.text(i.blob)) : await this.note(i.path);
      if (p === item.path && text === null) missing = true;
      return text !== null && text.length > MAX_NOTE ? null : text;
    };
    const members = notesOf(s).map((i, n): [string, string] => [i.path, n === 0 ? "" : i.key]);
    const job = { path: item.path, members, ...this.address(s), ...(s.links ? { links: s.links } : {}) };
    const e: Entry = {
      share: s,
      result: this.renderer.render(job, read).then(
        (r) => {
          e.names = new Set(r.refs.flatMap((x) => fileNames(x)));
          return missing ? null : r;
        },
        (error) => {
          console.error("share render failed", errorText(error));
          e.names = null;
          return { html: null, files: [], embeds: [], refs: [], report: [] };
        },
      ),
    };
    void e.result.then((r) => {
      e.done = r;
      if (this.cache.get(key) === e) this.keep(r?.html?.length ?? 0, key);
    });
    return e;
  }

  private keep(size: number, key: string): void {
    this.html += size;
    for (const [k, e] of this.cache) {
      if (this.html <= MAX_HTML) return;
      if (k !== key && e.done?.html) this.drop(k);
    }
  }
  private drop(key: string): void {
    this.html -= this.cache.get(key)?.done?.html?.length ?? 0;
    this.cache.delete(key);
  }

  note = (p: string): Promise<string | null> =>
    this.vault.read(p).then(
      (d) => d.content,
      (e) => {
        if (e instanceof NotFoundError) return null;
        throw e;
      },
    );

  /** 이 공유의 것을 모두 버린다(목록이나 주소가 바뀌었다) */
  forget(id: string): void {
    for (const key of this.cache.keys()) if (key.startsWith(`${id}\0`)) this.drop(key);
  }

  /** 볼트 전체가 바뀌었을 수 있다 */
  reset(): void {
    this.cache.clear();
    this.html = 0;
    this.paths = null;
  }

  /** 볼트가 바뀌었다. live 는 고정하지 않은 공유. 곧바로 버리고, 링크를 다시 보는 일은 뒤에서 한다 */
  changed(live: readonly Share[], paths: readonly string[], gone: ReadonlySet<string>): void {
    const hit = new Set(paths.map(foldPath));
    for (const s of live) {
      for (const item of notesOf(s)) {
        const key = keyOf(s, item);
        const e = this.cache.get(key);
        // 그리는 중인 것은 무엇을 끼워 넣는지 아직 모른다
        if (e && (!e.done || hit.has(foldPath(item.path)) || e.done.embeds.some((p) => hit.has(foldPath(p))))) this.drop(key);
      }
    }
    if (!this.paths) return;
    const add = paths.filter((p) => !gone.has(p) && !this.paths!.has(p));
    const remove = paths.filter((p) => gone.has(p) && this.paths!.has(p));
    if (add.length + remove.length === 0 && !hit.has(foldPath(VAULT_SETTINGS_PATH))) return;
    for (const p of remove) this.paths.delete(p);
    for (const p of add) this.paths.add(p);
    this.renderer.setPaths(this.paths, this.daily(), { add, remove });
    this.settled = this.settled.then(() => this.recheck(live));
  }

  private async recheck(live: readonly Share[]): Promise<void> {
    const entries = live.flatMap((s) =>
      notesOf(s).flatMap((i) => {
        const e = this.cache.get(keyOf(s, i));
        return e?.done ? [{ key: keyOf(s, i), e, refs: e.done.refs }] : [];
      }),
    );
    if (entries.length === 0) return;
    const stale = await this.renderer.check(entries.map(({ key, refs }): [string, Ref[]] => [key, refs])).catch(() => entries.map(({ key }) => key));
    for (const { key, e } of entries) if (stale.includes(key) && this.cache.get(key) === e) this.drop(key);
  }

  /**
   * 이 경로의 파일이 공유에서 보일 수 있는가. 이름만 본다 — 링크는 이름으로 풀려서, 지금 다른 파일을 가리키거나 깨진 링크도 새 파일이
   * 생기면 그것을 가리킨다. 아직 그리지 않은 노트가 있으면 모두 그렇다고 본다
   */
  mayShow(s: Share, file: string): boolean {
    const name = foldPath(base(file));
    return notesOf(s).some((i) => {
      const e = this.cache.get(keyOf(s, i));
      return e?.share !== s || !e.names || e.names.has(name);
    });
  }
}

const fileNames = (r: Ref): string[] => [r.target, r.to].flatMap((p) => (p && !/\.md$/i.test(p) ? [foldPath(base(p))] : []));
