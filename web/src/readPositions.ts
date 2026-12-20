import { localContext } from "./local/boot";
import type { ScrollAnchor } from "./scrollAnchor";
import { SOLO } from "./soloWindow";
import { readStored } from "./stored";

/**
 * 노트마다 읽던 자리(화면 맨 위의 본문 줄과 그 안의 비율. 앞머리를 뺀 줄이다 — contentSync.ts 의 toBodyAnchor). 이 기기(localStorage)에만, 볼트마다 따로 둔다 —
 * 볼트에 쓰면 읽기만 해도 파일이 바뀌어 동기화·커밋이 생긴다.
 * 노트마다 마지막 자리 하나(최근 300개)와, 같은 노트를 두 칸에 열었을 때 칸마다의 자리를 함께 둔다.
 * 칸의 자리는 그 칸에 탭이 남아 있는 동안만 산다(retainPanes). 닫았다 다시 열면 마지막 자리다.
 */
type Spot = [line: number, ratio: number];

interface Stored {
  notes: Record<string, Spot>;
  panes: Record<string, Record<string, Spot>>;
}

const MAX_NOTES = 300;
const SAVE_DELAY_MS = 400;
const PREFIX = "keyring:read-positions:";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSpots = (v: unknown): v is Record<string, Spot> =>
  isObject(v) && Object.values(v).every((s) => Array.isArray(s) && s.length === 2 && s.every((n) => Number.isFinite(n) && n >= 0));
const isStored = (v: unknown): v is Stored => isObject(v) && isSpots(v.notes) && isObject(v.panes) && Object.values(v.panes).every(isSpots);

const toSpot = (a: ScrollAnchor): Spot => [a.line, Math.round(a.ratio * 1e4) / 1e4];

export class ReadPositions {
  /** 아직 저장하지 않은 노트 자리(null 은 지움). 저장할 수 없는 환경에서는 여기에 남아 이 창에서만 쓴다 */
  private changed = new Map<string, Spot | null>();
  private panes: Stored["panes"];
  private panesChanged = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** solo: 노트 하나만 띄운 새 창. 칸 배치를 기억하지 않으므로 칸의 자리도 남기지 않는다(원래 창의 것을 덮는다) */
  constructor(
    private storage: Pick<Storage, "getItem" | "setItem"> | null,
    private key: string,
    private solo = false,
  ) {
    this.panes = solo ? {} : this.load().panes;
  }

  private load(): Stored {
    let raw: string | null = null;
    try {
      raw = this.storage?.getItem(this.key) ?? null;
    } catch {
      /* 저장소를 못 쓰는 환경: 이 창에서만 */
    }
    return readStored<Stored>(raw, { notes: {}, panes: {} }, isStored);
  }

  get(pane: string, path: string): ScrollAnchor | null {
    const changed = this.changed.get(path);
    const spot = this.panes[pane]?.[path] ?? (changed === undefined ? this.load().notes[path] : changed);
    return spot ? { line: spot[0], ratio: spot[1] } : null;
  }

  set(pane: string, path: string, anchor: ScrollAnchor): void {
    const spot = toSpot(anchor);
    this.panes[pane] = { ...this.panes[pane], [path]: spot };
    this.panesChanged = true;
    // 맨 위는 기억하지 않은 것과 같다
    this.note(path, spot[0] === 0 && spot[1] === 0 ? null : spot);
  }

  private note(path: string, spot: Spot | null) {
    // 최근 것이 뒤로 가게 지웠다 넣는다
    this.changed.delete(path);
    this.changed.set(path, spot);
    this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** 노트의 내용이 바뀌어 줄이 밀렸다: 모든 칸의 자리와 마지막 자리를 옮긴다 */
  remap(path: string, move: (a: ScrollAnchor) => ScrollAnchor): void {
    const moved = ([line, ratio]: Spot) => toSpot(move({ line, ratio }));
    for (const spots of Object.values(this.panes))
      if (spots[path]) {
        spots[path] = moved(spots[path]);
        this.panesChanged = true;
      }
    const spot = this.changed.has(path) ? this.changed.get(path)! : this.load().notes[path];
    if (spot) this.note(path, moved(spot));
  }

  /** 노트를 옮기거나 이름을 바꾼 뒤 */
  move(from: string, to: string): void {
    if (from === to) return;
    for (const spots of Object.values(this.panes)) {
      if (!spots[from]) continue;
      spots[to] = spots[from];
      delete spots[from];
      this.panesChanged = true;
    }
    const spot = this.changed.has(from) ? this.changed.get(from)! : this.load().notes[from];
    if (!spot) return;
    this.note(from, null);
    this.note(to, spot);
  }

  /** 지운 노트의 자리를 치운다 */
  forget(gone: (path: string) => boolean): void {
    for (const spots of Object.values(this.panes))
      for (const path of Object.keys(spots).filter(gone)) {
        delete spots[path];
        this.panesChanged = true;
      }
    for (const path of new Set([...Object.keys(this.load().notes), ...this.changed.keys()])) if (gone(path)) this.note(path, null);
  }

  /** 칸에서 탭이 사라졌으면 그 칸의 자리를 치운다 */
  retainPanes(has: (pane: string, path: string) => boolean): void {
    for (const [pane, spots] of Object.entries(this.panes)) {
      for (const path of Object.keys(spots)) {
        if (has(pane, path)) continue;
        delete spots[path];
        this.panesChanged = true;
      }
      if (!Object.keys(spots).length) delete this.panes[pane];
    }
    if (this.panesChanged) this.timer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  /** 저장한다. 저장소의 지금 값에 이 창이 바꾼 노트만 얹는다 — 다른 창이 바꾼 것을 덮지 않게 */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.storage || (!this.changed.size && !this.panesChanged)) return;
    const { notes, panes } = this.load();
    for (const [path, spot] of this.changed) {
      delete notes[path];
      if (spot) notes[path] = spot;
    }
    for (const path of Object.keys(notes).slice(0, -MAX_NOTES)) delete notes[path];
    try {
      this.storage.setItem(this.key, JSON.stringify({ notes, panes: this.solo ? panes : this.panes } satisfies Stored));
      this.changed.clear();
      this.panesChanged = false;
    } catch {
      /* 저장소를 못 쓰는 환경: 이 창에서만 */
    }
  }
}

/** 볼트를 가르는 이름: 서버 주소, 기기 폴더, 브라우저 볼트 */
export function vaultKey(local: { kind: "app" | "browser"; vaultDir: string | null } | null, origin: string): string {
  return PREFIX + (local ? (local.vaultDir ?? "browser") : origin);
}

let shared: ReadPositions | null = null;

/** 지금 볼트의 자리(볼트는 새로고침해야 바뀐다) */
export function readPositions(): ReadPositions {
  if (shared) return shared;
  let storage: Storage | null = null;
  try {
    storage = localStorage;
  } catch {
    /* 저장소를 못 쓰는 환경 */
  }
  const positions = new ReadPositions(storage, vaultKey(localContext, location.origin), SOLO);
  window.addEventListener("pagehide", () => positions.flush());
  document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && positions.flush());
  return (shared = positions);
}
