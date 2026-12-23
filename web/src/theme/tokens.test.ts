import { composite, contrastRatio, parseCssColor, THEME_DEFAULTS, THEME_TOKENS } from "@keyring-notes/core";
import { describe, expect, it } from "vitest";
import brandCss from "../brand.css?raw";
import stylesCss from "../styles.css?raw";
import { UI_VAR_OF } from "./uiTheme";

const manuals = import.meta.glob("../../../docs/manual/*/how-to/publish-packages.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

const clean = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "");
const css = clean(stylesCss);

/** 선택자가 정확히 sel 인 블록(중첩 없음)들의 선언을 모은다. media 가 주어지면 그 @media 블록 안에서만 */
function decls(sel: string, media?: string): Record<string, string> {
  const out: Record<string, string> = {};
  const scopes: string[] = [];
  if (media) {
    const head = `@media ${media} {`;
    let i = css.indexOf(head);
    while (i >= 0) {
      // 짝 맞는 닫는 괄호까지
      let depth = 0;
      let j = i + head.length - 1;
      for (; j < css.length; j++) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}" && --depth === 0) break;
      }
      scopes.push(css.slice(i + head.length, j));
      i = css.indexOf(head, j);
    }
  } else {
    // 맨 위 단계만: @media 블록을 지운다
    scopes.push(css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""));
  }
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`, "g");
  for (const scope of scopes) {
    for (const m of scope.matchAll(re)) {
      for (const d of m[1]!.split(";")) {
        const k = d.indexOf(":");
        if (k < 0) continue;
        const name = d.slice(0, k).trim();
        if (name.startsWith("--")) out[name] = d.slice(k + 1).trim();
      }
    }
  }
  return out;
}

const light = decls(":root");
const dark = decls(':root[data-theme="dark"]');
const mediaDark = decls(':root:not([data-theme="light"])', "(prefers-color-scheme: dark)");

/** brand.css 의 그 모드 값. 맨 처음 것이 밝음, `[data-ui-theme="dark"]` 하나만 건 것이 어두움이다 */
const brand = (mode: "light" | "dark") => {
  const text = clean(brandCss);
  const body = mode === "light" ? text : text.slice(text.search(/^\t\[data-ui-theme="dark"\] \{/m));
  const block = body.slice(body.indexOf("--ui-bg") - 1, body.indexOf("}", body.indexOf("--ui-bg")));
  return Object.fromEntries([...block.matchAll(/(--ui-[\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
};
const isAlias = (t: string) => t in UI_VAR_OF;

/**
 * 테마 토큰이 아닌 것으로 정해 둔 변수: 크기·간격·글꼴·그림자(`--focus` 포함). 이 밖의 `:root` 변수는 모두 색으로 보고 THEME_TOKENS 에
 * 있어야 한다 — 색 꼴을 세면 `transparent`·이름 색·`color-mix()` 로 더한 새 색 변수를 놓친다.
 */
const NOT_THEME_RE = /^--(?:sp-|fs-|font-|radius|shadow|focus$)|-(?:w|h)$/;

describe("styles.css 와 THEME_TOKENS", () => {
  it("ui 의 색에 이은 토큰은 UI_VAR_OF 와 같은 짝이고 어두운 벌에서 다시 정하지 않는다", () => {
    for (const [t, ui] of Object.entries(UI_VAR_OF)) {
      expect(light[t], t).toBe(`var(${ui})`);
      expect(dark[t], t).toBeUndefined();
    }
  });

  it.each(["light", "dark"] as const)("그 토큰의 기본값은 brand.css 와 같다 — %s", (mode) => {
    const vars = brand(mode);
    for (const [t, ui] of Object.entries(UI_VAR_OF)) expect(THEME_DEFAULTS[mode][t], t).toBe(vars[ui]);
  });

  it("나머지 토큰의 값이 THEME_DEFAULTS 와 같다", () => {
    const own = THEME_TOKENS.filter((t) => !isAlias(t));
    expect(own.length).toBeGreaterThan(0);
    for (const t of own) expect([light[t], dark[t]], t).toEqual([THEME_DEFAULTS.light[t], THEME_DEFAULTS.dark[t]]);
  });

  it("시스템 어두움(미디어 쿼리) 벌이 data-theme=dark 벌과 같다", () => {
    expect(mediaDark).toEqual(dark);
  });

  it(":root 의 크기·글꼴·그림자가 아닌 변수는 모두 THEME_TOKENS 에 있다", () => {
    for (const set of [light, dark]) {
      const vars = Object.keys(set).filter((k) => !NOT_THEME_RE.test(k));
      expect(vars.length).toBeGreaterThan(0);
      expect(vars.filter((k) => !THEME_TOKENS.includes(k))).toEqual([]);
    }
  });

  it("사용자 문서(publish-packages en·ko)의 토큰 표가 THEME_TOKENS·THEME_DEFAULTS 와 같다(순서 포함)", () => {
    const want = THEME_TOKENS.map((t) => [t, THEME_DEFAULTS.light[t], THEME_DEFAULTS.dark[t]]);
    expect(Object.keys(manuals)).toHaveLength(2);
    for (const [file, text] of Object.entries(manuals)) {
      const rows = [...text.matchAll(/^\| `(--[a-z0-9-]+)` \| [^|]+ \| `([^`]+)` \| `([^`]+)` \|$/gm)].map((m) => [m[1], m[2], m[3]]);
      expect(rows, file).toEqual(want);
    }
  });

  it("--focus 는 초점 색을 쓰고 어두운 벌에는 없다", () => {
    expect(light["--focus"]).toBe("0 0 0 2px var(--ui-bg), 0 0 0 4px var(--ui-focus)");
    expect(dark["--focus"]).toBeUndefined();
    expect(mediaDark["--focus"]).toBeUndefined();
  });
});

/** 기본 테마의 대비(WCAG 2, 반투명은 바탕 위에 합성). 값을 바꿔도 글자는 4.5:1, 초점·차트·점은 3:1 을 지킨다 */
describe.each(["light", "dark"] as const)("기본 테마의 대비 — %s", (mode) => {
  const color = (t: string) => parseCssColor(THEME_DEFAULTS[mode][t]!)!;
  /** bg 는 아래에서 위로 쌓은 토큰들 */
  const ratio = (fg: string, ...bg: string[]) =>
    contrastRatio(
      color(fg),
      bg.slice(1).reduce((under, t) => composite(color(t), under), color(bg[0]!)),
    );

  it.each([
    ["--accent-text", "--bg"],
    ["--accent-text", "--bg-soft"],
    ["--accent-text", "--info-bg"],
    ["--on-accent", "--accent"],
    ["--accent-text", "--bg", "--active"],
    ["--accent-text", "--bg-soft", "--active"],
    ["--muted", "--bg-soft", "--active"],
    ["--danger", "--bg"],
    ["--danger", "--bg-soft"],
    ["--danger", "--danger-bg"],
    ["--warn-fg", "--warn-bg"],
    ["--warn-fg", "--bg-soft"],
    ["--success", "--success-bg"],
  ])("글자 %s / %s %s", (fg, ...bg) => {
    expect(ratio(fg, ...bg.filter(Boolean))).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ["--accent", "--bg"],
    ["--accent", "--bg-soft"],
    ["--focus-ring", "--bg"],
    ["--focus-ring", "--bg-soft"],
    ["--series", "--bg"],
    ["--notice", "--bg-soft"],
  ])("그래픽 %s / %s", (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(3);
  });
});
