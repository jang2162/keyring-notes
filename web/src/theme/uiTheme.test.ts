import { contrastRatio, parseCssColor, THEME_DEFAULTS } from "@keyring-notes/core";
import { describe, expect, it } from "vitest";
import { UI_VAR_OF, uiThemeVars } from "./uiTheme";

const ratio = (a: string, b: string) => contrastRatio(parseCssColor(a)!, parseCssColor(b)!);

describe("uiThemeVars", () => {
  it("테마가 준 토큰은 대비가 모자라거나 비치거나 읽지 못하는 꼴이어도 그대로 쓴다", () => {
    const own = Object.fromEntries(Object.keys(UI_VAR_OF).map((t, i) => [t, `rgb(${100 + i} 100 100 / 0.${i + 1})`]));
    own["--muted"] = "rgb(1deg 2 3)";
    const vars = uiThemeVars(own, "light");
    for (const [t, ui] of Object.entries(UI_VAR_OF)) expect(vars[ui], t).toBe(own[t]);
  });

  it("바탕도 강조색도 정하지 않은 테마는 기본 바탕을 쓴다", () => {
    for (const mode of ["light", "dark"] as const) expect(uiThemeVars({ "--fg": "#808080" }, mode)["--ui-bg"], mode).toBe(THEME_DEFAULTS[mode]["--bg"]);
  });

  it("빠진 바탕·글·선은 테마의 바탕에 맞춰 만든다", () => {
    const vars = uiThemeVars({ "--bg": "#0d1b2a", "--accent": "#9ecbff" }, "dark");
    expect(vars["--ui-bg"]).toBe("#0d1b2a");
    for (const name of ["--ui-fg", "--ui-muted", "--ui-warn-text", "--ui-danger-text"]) expect(ratio(vars[name]!, vars["--ui-bg"]!), name).toBeGreaterThan(4.5);
    // 파란 바탕이면 옆 칸과 선도 파란 쪽이다
    for (const name of ["--ui-sunken", "--ui-border", "--ui-card"]) {
      const c = parseCssColor(vars[name]!)!;
      expect(c.b, name).toBeGreaterThan(c.r);
    }
  });
});
