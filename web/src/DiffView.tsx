import { diffLines } from "diff";
import { useMemo } from "react";
import { t } from "./i18n";

export interface DiffRow {
  kind: "add" | "del" | "ctx" | "fold";
  text: string;
}

/** 줄 단위 diff 의 줄들. 바뀌지 않은 긴 구간은 앞뒤 3줄만 남기고 접는다. */
export function diffRows(before: string, after: string): DiffRow[] {
  // 파일 끝 줄바꿈만 다른 마지막 줄을 지웠다 더한 것으로 보이지 않게
  const parts = diffLines(before, after, { ignoreNewlineAtEof: true });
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
  return rows;
}

const SIGN = { add: "+", del: "−", ctx: " ", fold: " " };

/** 두 내용의 줄 단위 비교(변경 검토, 이력의 변경점). null 은 파일이 없던 것 */
export function DiffView({ before, after }: { before: string | null; after: string | null }) {
  const rows = useMemo(() => diffRows(before ?? "", after ?? ""), [before, after]);
  return (
    <pre className="diff">
      {rows.map((r, i) => (
        <div key={i} className={`diff-${r.kind}`}>
          <span className="diff-sign">{SIGN[r.kind]}</span>
          {r.text || " "}
        </div>
      ))}
    </pre>
  );
}
