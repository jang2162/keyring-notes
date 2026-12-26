import { StateEffect, type Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { LinkResolver } from "./markdown";

/**
 * Live Preview 가 그리며 파일 목록에 물은 것과 받은 답. 목록이 새로 오면 같은 것을 다시 물어 답이 달라진 것만 다시 그린다 —
 * 목록은 저장·동기화마다 새로 오므로 올 때마다 편집기를 그리면 안 된다. 물은 것을 원문에서 짐작하지 않고 그대로 적어 둔다
 */
export class LinkAnswers {
  private readonly asked = new Map<string, { ask: (files: LinkResolver) => string | null; got: string | null }>();

  /** files 와 같은 것. 물음과 답이 적힌다 */
  noting(files: LinkResolver): LinkResolver {
    const note = (key: string, ask: (files: LinkResolver) => string | null) => {
      const got = ask(files);
      this.asked.set(key, { ask, got });
      return got;
    };
    return Object.create(files, {
      exact: { value: (path: string) => note(`=${path}`, (f) => f.exact(path)) },
      resolve: { value: (target: string, from?: string | null) => note(`${target}\0${from ?? ""}`, (f) => f.resolve(target, from)) },
    }) as LinkResolver;
  }

  changedIn(files: LinkResolver): boolean {
    for (const { ask, got } of this.asked.values()) if (ask(files) !== got) return true;
    return false;
  }
}

interface Drawn {
  answers: LinkAnswers;
  redraw: () => void;
}

/** 그린 자리(블록, 표의 칸). 화면 밖으로 나가 치워진 것은 다음에 새 목록으로 그려지므로 붙어 있는 것만 본다 */
const drawn = new WeakMap<HTMLElement, Drawn>();
export const noteDrawn = (el: HTMLElement, answers: LinkAnswers, redraw: () => void) => void drawn.set(el, { answers, redraw });
export const forgetDrawn = (el: HTMLElement) => void drawn.delete(el);

/** 줄 안의 이미지는 DOM 이 아니라 장식이라 편집기가 다시 정해야 한다 */
export const linksChanged = StateEffect.define<null>();
export const changesLinks = (tr: Transaction): boolean => tr.effects.some((e) => e.is(linksChanged));
export const inlineAnswers = new WeakMap<EditorView, LinkAnswers>();

/** 새 목록에서 답이 달라진 것을 다시 그리는 일. 없으면 null */
export function linkRedraw(view: EditorView, files: LinkResolver): (() => void) | null {
  const stale: Drawn[] = [];
  for (const el of view.contentDOM.querySelectorAll<HTMLElement>(".cm-lp-block, .cm-lp-table :is(td, th)")) {
    const d = drawn.get(el);
    if (d?.answers.changedIn(files)) stale.push(d);
  }
  const inline = inlineAnswers.get(view)?.changedIn(files) ?? false;
  if (!stale.length && !inline) return null;
  return () => {
    for (const d of stale) d.redraw();
    if (inline) view.dispatch({ effects: linksChanged.of(null) });
    else view.requestMeasure();
  };
}
