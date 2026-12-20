import { Facet, type EditorState } from "@codemirror/state";

export interface BlockRange {
  from: number;
  to: number;
}

/**
 * Live Preview 가 원문 줄 대신 그리는 블록(표·콜아웃·그림 등). 커서가 들어 지금은 원문으로 펴진 블록도 든다 —
 * 화면에 그려진 것만 보면 커서를 치웠을 때 그려질 줄인지 알 수 없다. Live Preview 를 끄면 아무도 넣지 않는다
 */
export const drawnBlocks = Facet.define<(state: EditorState) => readonly BlockRange[]>();

/** 그릴 블록의 범위. Live Preview 가 꺼져 있으면 null */
export function drawnRanges(state: EditorState): BlockRange[] | null {
  const sources = state.facet(drawnBlocks);
  return sources.length ? sources.flatMap((ranges) => [...ranges(state)]) : null;
}

export const overlaps = (ranges: readonly BlockRange[], from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from);
