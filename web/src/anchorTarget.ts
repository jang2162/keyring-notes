import { bodyOf } from "@keyring-notes/markdown";
import { blockRange, headings, stripComments } from "@keyring-notes/core";

/** 문서 안에서 갈 자리. headingLine 은 같은 이름의 제목을 가르는 줄 번호(목차 링크가 준다) */
export interface LinkAnchor {
  heading?: string;
  headingLine?: number;
  block?: string;
}

/** 링크 요소가 가리키는 자리. 없으면 null */
export function anchorOf(a: HTMLElement): LinkAnchor | null {
  const { block, heading, headingLine } = a.dataset;
  if (block) return { block };
  // `-->` 나 `</script>` 가 든 제목은 정화가 data-heading 을 지운다. 목차 링크에는 줄 번호가 남는다
  if (headingLine) return { heading, headingLine: Number(headingLine) };
  return heading ? { heading } : null;
}

/** 원문에서 그 자리의 줄(1부터). 없으면 0 */
export function anchorLine(content: string, anchor: LinkAnchor): number {
  if (anchor.block) return blockRange(content, anchor.block)?.start ?? 0;
  const want = (anchor.heading ?? "").toLowerCase();
  // core 의 headings 는 `#` 제목만 본다. 목차에는 밑줄 제목도 있으므로 줄 번호가 있으면 그 줄의 글로 확인한다.
  // 목차의 이름은 주석을 뺀 것이라 줄도 주석을 빼고 견준다
  if (anchor.headingLine) {
    const { body, lineOffset } = bodyOf(content);
    const line = stripComments(body).split("\n")[anchor.headingLine - 1 - lineOffset]?.toLowerCase();
    if (line?.includes(want.split("\n")[0])) return anchor.headingLine;
  }
  if (!want) return 0;
  return headings(content).find((h) => h.text.toLowerCase() === want)?.line ?? 0;
}

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/**
 * 그린 본문(.markdown-body 나 임베드의 .note-embed-body)에서 그 자리의 요소.
 * 링크도 data-heading·data-block 을 가지므로 제목과 링크 아닌 것만 본다 — 아니면 제목보다 앞에 있는 링크·목차로 간다.
 * 본문 자신의 것을 먼저, 없으면 안에 임베드한 노트의 것
 */
export function anchorElement(root: HTMLElement, anchor: LinkAnchor): HTMLElement | null {
  const embed = root.closest(".note-embed");
  const pick = (found: HTMLElement[]) => found.find((el) => el.closest(".note-embed") === embed) ?? found[0] ?? null;
  if (anchor.block) return pick([...root.querySelectorAll<HTMLElement>(`[data-block="${CSS.escape(anchor.block)}"]:not(a)`)]);
  const name = anchor.heading?.toLowerCase();
  const all = [...root.querySelectorAll<HTMLElement>(HEADINGS)];
  const exact = anchor.headingLine ? all.filter((el) => Number(el.dataset.line) === anchor.headingLine && el.dataset.heading === name) : [];
  return pick(exact.length || name === undefined ? exact : all.filter((el) => el.dataset.heading === name));
}

/** 목차 링크가 가리키는 제목. 목차가 든 본문(임베드면 그 임베드) 안에서 찾는다. 노트의 한 부분만 임베드해 그 제목이 없으면 null */
export function tocTarget(a: HTMLElement): HTMLElement | null {
  const root = a.closest<HTMLElement>(".note-embed-body, .markdown-body");
  const anchor = anchorOf(a);
  if (!root || !anchor) return null;
  const el = anchorElement(root, anchor);
  return el && el.closest(".note-embed") === root.closest(".note-embed") ? el : null;
}
