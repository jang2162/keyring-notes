import { ago, fmtDateTime } from "./i18n";

/** 목록의 지난 때. 마우스를 올리면 정확한 때가 나온다 */
export function When({ at }: { at: number | string }) {
  const ms = typeof at === "number" ? at : Date.parse(at);
  return (
    <time className="when" dateTime={new Date(ms).toISOString()} title={fmtDateTime(ms)}>
      {ago(ms)}
    </time>
  );
}
