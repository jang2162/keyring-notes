import { DiffView as UiDiffView } from "@develma/ui";
import { diffLines } from "diff";
import { useMemo } from "react";
import { t } from "./i18n";
import { LinkText } from "./LinkText";

export interface DiffRow {
  kind: "add" | "del" | "ctx" | "fold";
  text: string;
}

/** 견주는 데 쓸 시간(ms). 화면을 그리는 스레드에서 돌고, 거의 다 다른 글은 줄 수의 제곱으로 느려진다 */
const DIFF_BUDGET = 500;

const linesOf = (text: string) => (text ? text.replace(/\n$/, "").split("\n") : []);

/**
 * 줄 단위 diff 의 줄들. 바뀌지 않은 긴 구간은 앞뒤 3줄만 남기고 접는다.
 * 시간 안에 못 견주면 앞 글 전체 삭제와 뒤 글 전체 추가다(rough) — 변경 검토에서 승인할 내용이 빠지면 안 된다
 */
export function diffRows(before: string, after: string, budget = DIFF_BUDGET): { rows: DiffRow[]; rough: boolean } {
  // 파일 끝 줄바꿈만 다른 마지막 줄을 지웠다 더한 것으로 보이지 않게
  const parts = diffLines(before, after, { ignoreNewlineAtEof: true, timeout: budget });
  if (!parts) {
    const all = (kind: DiffRow["kind"], text: string) => linesOf(text).map((line) => ({ kind, text: line }));
    return { rows: [...all("del", before), ...all("add", after)], rough: true };
  }
  const rows: DiffRow[] = [];
  parts.forEach((p, i) => {
    const lines = p.value.replace(/\n$/, "").split("\n");
    const push = (kind: DiffRow["kind"], list: string[]) => list.forEach((text) => rows.push({ kind, text }));
    if (p.added) push("add", lines);
    else if (p.removed) push("del", lines);
    else if (lines.length > 8) {
      const head = i === 0 ? [] : lines.slice(0, 3);
      const tail = i === parts.length - 1 ? [] : lines.slice(-3);
      push("ctx", head);
      push("fold", [t("review.unchanged", { count: lines.length - head.length - tail.length })]);
      push("ctx", tail);
    } else push("ctx", lines);
  });
  return { rows, rough: false };
}

const KIND = { add: "added", del: "removed", ctx: "unchanged", fold: "gap" } as const;

export type Diff = ReturnType<typeof diffRows>;

/** 두 내용의 줄 단위 비교(변경 검토, 이력의 변경점). null 은 파일이 없던 것 */
export function DiffView({ before, after }: { before: string | null; after: string | null }) {
  const diff = useMemo(() => diffRows(before ?? "", after ?? ""), [before, after]);
  return <DiffRows diff={diff} />;
}

/** 이미 견준 것을 그린다. 라벨은 낭독기가 더한 줄·지운 줄의 묶음 앞에서 읽는 말이다 */
export function DiffRows({ diff, addedLabel, removedLabel }: { diff: Diff; addedLabel?: string; removedLabel?: string }) {
  const rows = useMemo(() => diff.rows.map((r) => ({ kind: KIND[r.kind], text: r.text && <LinkText text={r.text} /> })), [diff]);
  return (
    <>
      {diff.rough && <p className="diff-note">{t("review.roughDiff")}</p>}
      <UiDiffView
        rows={rows}
        addedLabel={addedLabel ?? t("review.change.add")}
        removedLabel={removedLabel ?? t("review.change.delete")}
        unchangedLabel={t("review.change.same")}
        emptyLabel={t("history.noDiff")}
      />
    </>
  );
}
