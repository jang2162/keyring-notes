import { applyTheme, createTheme } from "@develma/ui/theme";
import { composite, parseCssColor, THEME_DEFAULTS, toHex } from "@keyring-notes/core";
import type { ThemeMode } from "./resolve";

/**
 * 테마 토큰 → @develma/ui 의 색 변수. styles.css 는 같은 짝을 거꾸로 잇는다(`--bg: var(--ui-bg)`) — 두 짝이 같은지는 tokens.test.ts 가 본다.
 * 기본 테마의 값은 brand.css 에 있고, 받은 테마는 아래 uiThemeVars 가 만든다.
 */
export const UI_VAR_OF: Readonly<Record<string, `--ui-${string}`>> = {
  "--bg": "--ui-bg",
  "--bg-soft": "--ui-sunken",
  "--fg": "--ui-fg",
  "--muted": "--ui-muted",
  "--border": "--ui-border",
  "--accent": "--ui-accent",
  "--accent-text": "--ui-accent-text",
  "--on-accent": "--ui-on-accent",
  "--hover": "--ui-hover",
  "--active": "--ui-accent-soft",
  "--focus-ring": "--ui-focus",
  "--warn-bg": "--ui-warn-soft",
  "--warn-fg": "--ui-warn-text",
  "--info-bg": "--ui-info-soft",
  "--danger": "--ui-danger-text",
  "--danger-bg": "--ui-danger-soft",
  "--success": "--ui-success-text",
  "--success-bg": "--ui-success-soft",
};

/** createTheme 은 불투명한 16진만 읽는다. 비치는 색은 그 모드의 바탕 위에 겹친다. 읽지 못하는 꼴이면 undefined */
function opaque(value: string | undefined, bg: string): string | undefined {
  const c = value === undefined ? null : parseCssColor(value);
  if (!c) return undefined;
  return toHex(c.a < 1 ? composite(c, parseCssColor(bg)!) : c);
}

/**
 * 받은 테마의 색 변수. 테마가 준 색은 대비가 모자라도 그대로 쓴다(고르는 자리에서 알리기만 한다).
 * 빠진 색은 테마의 --bg(없으면 --accent, 둘 다 없으면 기본 바탕)에 맞춰 만든다. 기본 테마의 회색은 제 바탕(흰색·회청색)에서 만든 것이라, 그대로 채우면 다른 색의 바탕과 어긋난다.
 */
export function uiThemeVars(tokens: Readonly<Record<string, string>>, mode: ThemeMode): Record<string, string> {
  const base = THEME_DEFAULTS[mode];
  const bg = opaque(tokens["--bg"] ?? (tokens["--accent"] === undefined ? base["--bg"] : undefined), base["--bg"]!);
  const own = (name: string) => opaque(tokens[name], bg ?? base["--bg"]!);
  const { vars } = createTheme({
    mode,
    accent: own("--accent") ?? base["--accent"]!,
    bg,
    sunken: own("--bg-soft"),
    fg: own("--fg"),
    muted: own("--muted"),
    border: own("--border"),
    onAccent: own("--on-accent"),
    accentText: own("--accent-text"),
    accentSoft: own("--active"),
    danger: base["--danger"],
    dangerText: own("--danger"),
    warnText: own("--warn-fg"),
    successText: own("--success"),
  });
  const out: Record<string, string> = { ...vars };
  // 만드는 함수가 받지 않는 것(올린 줄·옅은 상태 바탕·초점)과 읽지 못한 꼴도 테마가 준 값이 이긴다
  for (const [token, name] of Object.entries(UI_VAR_OF)) if (tokens[token] !== undefined) out[name] = tokens[token];
  return out;
}

/** 지난번에 쓴 색 변수를 걷고 새로 쓴다. 기본 테마면 빈 객체를 준다 — brand.css 의 값이 드러난다 */
export function writeUiTheme(root: HTMLElement, vars: Record<string, string>, before: Record<string, string>): void {
  for (const name of Object.keys(before)) root.style.removeProperty(name);
  applyTheme(root, vars);
}
