import { isolate } from "@keyring-notes/core";
import { t } from "./i18n";
import { stemOf } from "./Tree";
import { toast, type ToastItem } from "./toast";

/** 이름으로 적는 노트의 수. 나머지는 수로만 알린다 */
const NAMED = 3;

/**
 * 이동·이름 바꾸기가 끝났다는 알림. left: 옛 이름의 링크가 남은 노트. 있으면 그 이름을 붙이고, 다 읽기 전에 사라지지 않게 닫을 때까지 둔다
 */
export function toastMoved(parts: string[], left: string[] = [], action?: ToastItem["action"]): void {
  const names = left.slice(0, NAMED).map((p) => isolate(stemOf(p)));
  const rest = left.length ? t(left.length > NAMED ? "links.leftMore" : "links.left", { count: left.length, names: names.join(", ") }) : "";
  toast([...parts, rest].filter(Boolean).join(" "), { kind: "success", action, ...(left.length ? { duration: 0 } : {}) });
}
