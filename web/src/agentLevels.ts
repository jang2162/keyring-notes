import type { Level } from "./api";
import { t } from "./i18n";
import { pathLabel } from "./pathLabel";

/** 센 것부터 */
const STRONGEST: Level[] = ["issue", "delete", "write", "append", "read", "hidden"];
/** 새 에이전트에 고를 수 있는 단계. 발급과 숨김은 만든 뒤 「권한 수정」 에서 준다 */
export const GRANTS = ["read", "append", "write", "delete"] as const;

export const levelLabel = (l: Level): string => t(`admin.agents.level.${l}`);
export const folderLabel = (path: string): string => (path === "/" ? t("lint.wholeVault") : pathLabel(path));

/** 카드에 적을 권한 한 줄: 「쓰기: 업무 · 읽기: 연구 › 커피」 */
export function ruleSummary(rules: Record<string, Level>): string {
  const list = Object.entries(rules);
  if (list.length === 0) return t("admin.agents.noRules");
  return STRONGEST.flatMap((level) => {
    const at = list.filter(([, l]) => l === level).map(([p]) => folderLabel(p));
    return at.length ? [`${levelLabel(level)}: ${at.join(", ")}`] : [];
  }).join(" · ");
}
