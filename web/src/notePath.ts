import { StateEffect, type Transaction } from "@codemirror/state";

/**
 * 열어 둔 채로 노트가 옮겨졌다. 상대 링크·그림·임베드는 노트의 자리를 기준으로 풀리므로 Live Preview 가 그린 것을 새 자리로 다시 본다.
 * 확장을 다시 넣으면(reconfigure) 고치던 표 칸과 위젯이 닫힌다
 */
export const notePathChanged = StateEffect.define<null>();

export const movesNote = (tr: Transaction): boolean => tr.effects.some((e) => e.is(notePathChanged));
