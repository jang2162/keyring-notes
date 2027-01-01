import type { UILabels } from "@develma/ui";
import { fmtDate, fmtDateTime, relative, t } from "./i18n";

/** 낭독기가 건너뛰는 키의 그림과 그 이름의 메시지(`keyName.*`) */
const KEY_NAMES = {
  "↓": "arrowDown",
  "←": "arrowLeft",
  "→": "arrowRight",
  "↑": "arrowUp",
  "`": "backquote",
  "\\": "backslash",
  "[": "bracketLeft",
  "]": "bracketRight",
  ",": "comma",
  "=": "equal",
  "-": "minus",
  ".": "period",
  "'": "quote",
  ";": "semicolon",
  "/": "slash",
};

/**
 * 부품이 스스로 적는 글 가운데 앱이 자리마다 주지 않는 것. 안 주면 부품의 기본 글이라 다른 언어의 화면에서도 한국어로 나오고, 눈에는 안 보인다.
 * 부품을 새로 쓰면서 글을 따로 주지 않았으면 여기에 더한다
 */
export const uiLabels = (): Partial<UILabels> => ({
  loading: t("common.loading"),
  justNow: t("time.justNow"),
  minutesAgo: (n) => relative(-n, "minute"),
  hoursAgo: (n) => relative(-n, "hour"),
  daysAgo: (n) => relative(-n, "day"),
  timeOfDay: (d) => fmtDate(d, { hour: "numeric", minute: "2-digit" }),
  monthDay: (d) => fmtDate(d, { month: "long", day: "numeric" }),
  yearMonthDay: (d) => fmtDate(d, { dateStyle: "medium" }),
  exactTime: (d) => fmtDateTime(d),
  keyNames: Object.fromEntries(Object.entries(KEY_NAMES).map(([key, name]) => [key, t(`keyName.${name}`)])),
});
