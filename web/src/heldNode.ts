/**
 * 사람의 답을 기다리는 동안(메뉴, 확인 창, 고르는 창, 알림의 단추) 쥐고 있는 노드.
 * 그사이 노트가 옮겨지거나 그 자리에 다른 노트가 올 수 있다. 처음의 경로를 그대로 쓰면 옛 자리에 노트가 생기거나 남의 노트를 고친다
 */
import { stripMd } from "@keyring-notes/core";
import type { FileState } from "./api";
import type { DocStore } from "./openDocs";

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
const ASK_MS = 3000;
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
