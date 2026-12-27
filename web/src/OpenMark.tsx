import { t } from "./i18n";

/** 탭에 열려 있는 노트의 표시. 이것이 든 줄(li)에 `app.css` 가 옅은 바탕과 띠를 그린다(docs/guides/ui.md 「이름으로 거르기」) */
export function OpenMark() {
  return <span className="sr-only open-mark"> {t("openMark.spoken")}</span>;
}
