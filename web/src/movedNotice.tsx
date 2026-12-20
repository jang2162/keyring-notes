import { Fragment } from "react";
import { t } from "./i18n";
import { Isolated } from "./LinkText";
import { stemOf } from "./Tree";
import { toast, type ToastItem } from "./toast";

/** 이름으로 적는 노트의 수. 나머지는 수로만 알린다 */
const NAMED = 3;

/**
 * 이동·이름 바꾸기가 끝났다는 알림. left: 옛 이름의 링크가 남은 노트. 있으면 그 이름을 붙이고, 다 읽기 전에 사라지지 않게 닫을 때까지 둔다
 */
export function toastMoved(parts: string[], left: string[] = [], action?: ToastItem["action"]): void {
  const names = left.slice(0, NAMED).map(stemOf);
  const rest = left.length ? t(left.length > NAMED ? "links.leftMore" : "links.left", { count: left.length, names: names.join(", ") }) : "";
  const message = [...parts, rest].filter(Boolean).join(" ");
  if (!left.length) return void toast(message, { kind: "success", action });
  // 이름마다 방향을 격리해 그린다. 이름이 든 자리는 글을 끼워 넣는 자리(names)에서 찾는다
  const at = message.lastIndexOf(names.join(", "));
  const body = (
    <>
      {message.slice(0, at)}
      {names.map((n, i) => (
        <Fragment key={i}>
          {i > 0 && ", "}
          <Isolated>{n}</Isolated>
        </Fragment>
      ))}
      {message.slice(at + names.join(", ").length)}
    </>
  );
  toast(message, { kind: "success", action, duration: 0, body });
}
