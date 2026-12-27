/**
 * 콘솔에 남길 오류의 글. **`console.error(e)` 로 오류를 그대로 찍지 않는다.** 속성까지 모두 찍혀 PostgreSQL 오류의 `detail` 에 든 행의
 * 값(노트의 경로, 비밀번호의 해시)과 DB 의 주소가 로그에 남는다. 문구만 찍어도 22P02 처럼 문구에 값을 싣는 오류가 있다.
 */

type Fields = Error & Partial<Record<(typeof NAMES)[number] | "address" | "hostname" | "host", unknown>>;

/** 값이 아니라 이름인 속성 */
const NAMES = ["code", "table", "column", "constraint"] as const;

/** 오류 한 줄 */
export function errorLine(err: unknown): string {
  // 오류가 아닌 것을 던졌으면 그 값이 데이터일 수 있다
  if (!(err instanceof Error)) return `thrown ${typeof err}`;
  const e = err as Fields;
  // SQLSTATE 22(값이 틀림), 23(제약 위반)
  if (typeof e.code === "string" && /^2[23][0-9A-Z]{3}$/.test(e.code))
    return `the database refused a value (${NAMES.filter((k) => e[k])
      .map((k) => `${k} ${String(e[k])}`)
      .join(", ")})`;
  // 연결하지 못한 오류는 문구에 주소를 싣는다
  if (e.address ?? e.hostname ?? e.host) return [(e as NodeJS.ErrnoException).syscall, e.code].filter(Boolean).join(" ") || e.name;
  // YAML 과 JSON 은 읽지 못한 글의 조각을 싣는다
  if (e.name === "YAMLParseError") return `${e.name} ${String(e.code)}`;
  if (e instanceof SyntaxError) return e.message.replace(/token '.*?', |(?:\.{3})?"[\s\S]*"(?:\.{3})?(?= is not valid JSON)/gu, "… ");
  return e.message || String(e.code ?? e.name);
}

/** 오류와 스택, 원인 */
export function errorText(err: unknown, depth = 0): string {
  if (!(err instanceof Error)) return errorLine(err);
  const { code } = err as Fields;
  const line = errorLine(err);
  const frames = (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  return [
    `${err.name}: ${line}${code !== undefined && !line.includes(String(code)) ? ` (${String(code)})` : ""}`,
    ...frames,
    ...(err.cause !== undefined && depth < 5 ? [`cause: ${errorText(err.cause, depth + 1)}`] : []),
  ].join("\n");
}
