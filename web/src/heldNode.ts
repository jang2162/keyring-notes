/**
 * 사람의 답을 기다리는 동안(메뉴, 확인 창, 고르는 창, 알림의 단추) 쥐고 있는 노드.
 * 그사이 노트가 옮겨지거나 그 자리에 다른 노트가 올 수 있다. 처음의 경로를 그대로 쓰면 옛 자리에 노트가 생기거나 남의 노트를 고친다
 */
import { stripMd } from "@keyring-notes/core";
import type { FileState, OwnWrite } from "./api";
import { isUnsaved, type DocStore } from "./openDocs";

/** 이 창이 아는 옮김을 순서대로 적어 둔다 */
export class MoveTrail {
  private moves: [from: string, to: string][] = [];

  add(from: string, to: string): void {
    this.moves.push([from, to]);
  }

  /** 지금의 경로(노트나 노드)가 나중에 어디로 갔는지 알려 주는 함수 */
  follow(): (path: string) => string {
    const start = this.moves.length;
    return (path) => this.moves.slice(start).reduce((p, [from, to]) => (p === from ? to : p === stripMd(from) ? stripMd(to) : p), path);
  }
}

export interface HoldEnv {
  trail: MoveTrail;
  docs(): DocStore;
  states(paths: string[]): Promise<FileState[]>;
  /** 열린 노트를 서버에 맞춘다(noteRefresh.ts) */
  refresh(paths: string[]): Promise<void>;
  /** 트리에 있는 노드인가 */
  exists(node: string): boolean;
  /** 이 창이 몰랐던 옮김: 탭과 기록을 옮긴다 */
  moved(from: string, to: string): Promise<void>;
}

export interface Held {
  /** 이 창이 아는 지금 자리 */
  at(): string;
  /** 서버에 물어 지금 자리를 준다. 없어졌거나 다른 노트가 됐으면 null */
  now(): Promise<string | null>;
  /** 마지막 now() 에서 서버가 답한, 그 자리를 잠근 노트(맨 위 것). 안 잠겼거나 답이 없었으면 null */
  lock(): string | null;
}

/** 서버가 답하지 않아도 사람이 누른 일이 멈추지 않게 한다. 뒤따르는 요청이 실패를 알린다 */
export const ASK_MS = 3000;
const within = <T>(work: Promise<T>): Promise<T | null> => Promise.race([work.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ASK_MS))]);

export function holdNode(node: string, env: HoldEnv): Held {
  const follow = env.trail.follow();
  const at = () => follow(node);
  const ask = (n: string) => within(env.states([`${n}.md`]).then((s) => s[0]));
  const open = env.docs()[`${node}.md`]?.doc;
  // 열린 노트는 번호로, 닫힌 노트는 내용의 해시로 알아본다
  const seen = open ? null : ask(node);

  let lock: string | null = null;
  const now = async (): Promise<string | null> => {
    const before = at();
    if (env.docs()[`${before}.md`]) await within(env.refresh([`${before}.md`]));
    const n = at();
    const state = await ask(n);
    if (at() !== n) return now();
    lock = state?.locked ?? null;
    if (!state) return n;
    if (state.movedTo) {
      await env.moved(state.path, state.movedTo);
      const to = stripMd(state.movedTo);
      lock = (await ask(to))?.locked ?? null;
      return to;
    }
    const here = env.docs()[state.path]?.doc;
    if (open) {
      if (here && here.id !== open.id) return null;
      // 아직 서버에 없는 노트(빈 노드, 오프라인에서 만든 노트)
      if (state.hash === null) return open.hash === "" && (!open.virtual || env.exists(n)) ? n : null;
      return n;
    }
    const was = await seen;
    if (state.hash === null) return was?.hash ? null : env.exists(n) ? n : null;
    return was?.hash && was.hash !== state.hash ? null : n;
  };
  return { at, now, lock: () => lock };
}

/** 지우기 전에 물을 수 있는 시간. 큰 첨부는 서버가 읽어 해시를 내야 한다 */
const LIST_MS = 20_000;
/** 한 번에 물을 수 있는 수(서버의 한도) */
const LIST_MAX = 500;

export interface HeldFiles {
  /** 물을 때의 목록을 얻으면 끝난다. 얻지 못하면 던진다 — 무엇을 지우는지 모르니 지우지 않는다 */
  ready: Promise<void>;
  /** 지워도 되는 것: 물을 때의 파일과 해시(이 창이 그 위에 저장한 것은 따라간다). 그사이 달라졌으면 null */
  files(): Map<string, string> | null;
  /** 파일 하나의 해시(이 창이 그 위에 저장한 것은 따라간다). 물을 때 없던 파일이면 null, 모르거나 그사이 옮겨졌거나 본 것과 다르면 undefined */
  hash(path: string): string | null | undefined;
  /** 열린 노트의 화면이 물을 때의 글 그대로인가(이 창이 저장한 것은 따라간다). 그때 열려 있었으면 서버의 답이 없어도 안다 */
  shown(path: string): boolean;
  /** 달라졌다고 사람에게 알렸다. 다음 시도는 이때의 것을 본 것으로 친다. newer: 목록보다 나중에 안 해시 */
  refused(newer?: { path: string; hash: string }): void;
  release(): void;
}

export interface HoldFilesEnv extends Pick<HoldEnv, "trail" | "docs" | "states"> {
  onOwnWrite(heard: (w: OwnWrite) => void): () => void;
  /** 남이 바꾼 경로. 어디인지 모르면 null */
  onOthersChange(heard: (paths: string[] | null) => void): () => void;
  /** 마지막으로 달라졌다고 알렸을 때의 해시. 화면이 따라갈 수 없는 노트(과거 버전을 보는 중)도 다시 시도하면 되게 한다 */
  told: Map<string, string>;
  within(path: string): boolean;
}

/** 메뉴를 연 노드. 노드 노트의 파일도 함께 쥔다(잠그기·풀기). key: 그때 열려 있던 편집기의 판(docKeyOf) */
export interface MenuHeld extends Held {
  note: { path: string; file: HeldFiles; key: string | null };
}

/**
 * 지우거나 잠그려는 동안 쥐고 있는 파일들. 되돌리기 어려운 일이므로 새 자리를 따라가지 않고, 물을 때 본 것과 다르면 하지 않는다.
 * 확인한 다음에 새로 읽은 해시로 지우면 그사이 그 자리에 온 다른 노트가 지워진다.
 * 물음이 서버에 닿기 전에 바뀐 것은 목록에 새 해시로 온다. 그래서 쥔 뒤에 남이 바꿨다는 알림이 온 파일은, 이미 알던 해시일 때만 본 것으로 친다
 */
export function holdFiles(paths: string[], env: HoldFilesEnv, limit = LIST_MS): HeldFiles {
  const follow = env.trail.follow();
  const own: OwnWrite[] = [];
  const touched = new Set<string>();
  const unhear = [env.onOwnWrite((w) => void own.push(w)), env.onOthersChange((changed) => (changed ?? paths).forEach((p) => touched.add(p)))];
  const release = () => unhear.forEach((off) => off());
  const latest = (path: string, hash: string | null) => own.reduce((h, w) => (w.path === path && w.base === h ? w.hash : h), hash);
  // 이 창의 화면이 서버보다 늦었으면 사람이 본 글이 아니다
  const seen = paths.flatMap((p) => {
    const d = env.docs()[p]?.doc;
    return d && !d.generated && d.hash ? [{ path: p, hash: d.hash, unsaved: isUnsaved(env.docs()[p]) }] : [];
  });
  const screen = new Map(paths.flatMap((p) => (env.docs()[p] ? [[p, env.docs()[p].doc.hash || null] as const] : [])));
  const listed = new Map<string, string | null>();
  const list = async () => {
    const chunks = Array.from({ length: Math.ceil(paths.length / LIST_MAX) }, (_, i) => paths.slice(i * LIST_MAX, (i + 1) * LIST_MAX));
    for (const states of await Promise.all(chunks.map((c) => env.states(c)))) for (const s of states) if (!s.movedTo) listed.set(s.path, s.hash);
  };
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new TypeError("no answer")), limit)));
  const ready = Promise.race([list(), late]).finally(() => clearTimeout(timer));
  ready.catch(() => undefined);

  const told = (p: string) => env.told.has(p) && listed.get(p) === env.told.get(p);
  /** 목록의 것이 이 창이 이미 알던 글이다. 남이 바꿨다는 알림이 와도 앞선 변경의 것이거나, 그 뒤의 변경이면 서버가 해시로 거른다 */
  const known = (p: string) => {
    const h = listed.get(p);
    return told(p) || seen.some((s) => s.path === p && s.hash === h) || own.some((w) => w.path === p && (w.base === h || w.hash === h));
  };
  const now = (p: string) => (listed.has(p) && follow(p) === p && (!touched.has(p) || known(p)) ? latest(p, listed.get(p)!) : undefined);
  const asSeen = (s: (typeof seen)[number]) => told(s.path) || latest(s.path, s.hash) === now(s.path);
  // 저장 안 한 글이 있으면 화면은 서버를 따라가지 못한다(잠긴 노트에 남은 글). 그때도 풀 수 있어야 한다
  const hash = (p: string) => (seen.every((s) => s.path !== p || s.unsaved || asSeen(s)) ? now(p) : undefined);
  const shown = (p: string) => {
    const d = env.docs()[p]?.doc;
    return !!d && (d.hash || null) === (screen.has(p) ? latest(p, screen.get(p)!) : hash(p));
  };
  const files = () => {
    const out = new Map<string, string>();
    for (const p of paths) {
      const h = now(p);
      if (!h) return null;
      out.set(p, h);
    }
    if (!seen.every(asSeen)) return null;
    // 묻기 전에 시작한 저장이 만든 노트
    for (const w of own) if (w.base === null && !out.has(w.path) && env.within(w.path)) out.set(w.path, latest(w.path, w.hash)!);
    return out;
  };
  const refused = (newer?: { path: string; hash: string }) => {
    env.told.clear();
    for (const [p, h] of listed) if (h !== null) env.told.set(p, h);
    if (newer) env.told.set(newer.path, newer.hash);
  };
  return { ready, files, hash, shown, refused, release };
}
