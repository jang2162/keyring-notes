import { describe, expect, it } from "vitest";
import appCss from "./app.css?raw";
import editorCss from "./editor.css?raw";
import legacyCss from "./styles.css?raw";

const stylesCss = `${legacyCss}\n${appCss}\n${editorCss}`;

type Rule = { selector: string; decls: Record<string, string>; at: string[] };

/** 맨 안쪽 블록(선언만 든 것)을 감싼 @규칙들과 함께 모은다 */
function rules(source: string): Rule[] {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: Rule[] = [];
  const stack: string[] = [];
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "{") {
      stack.push(css.slice(start, i).trim());
      start = i + 1;
    } else if (c === "}") {
      const body = css.slice(start, i);
      const prelude = stack.pop() ?? "";
      // 안에 블록이 있었으면 start 가 그 블록 뒤로 가 있어 body 에는 남은 공백뿐이다
      if (!prelude.startsWith("@") && body.includes(":")) {
        const decls: Record<string, string> = {};
        for (const d of body.split(";")) {
          const k = d.indexOf(":");
          if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim();
        }
        out.push({ selector: prelude.replace(/\s+/g, " "), decls, at: stack.filter((s) => s.startsWith("@")) });
      }
      start = i + 1;
    } else if (c === ";" && stack.length === 0) start = i + 1;
  }
  return out;
}

/** 위젯 iframe 이 그 아래에 올 수 없는 자리의 선택자 — 여기 적은 것만 아래 검사에서 뺀다 */
const NEVER_HOLDS_WIDGET_FRAME: string[] = [];

const contained = (css: string) => rules(css).filter((r) => r.decls.contain !== undefined && r.decls.contain !== "none");
const lifts = (r: Rule) => r.selector.split(",").every((s) => s.includes(":not(:has(.kw-fixed))"));
const hasOnly = (r: Rule) => r.at.some((a) => /^@supports\s+selector\(\s*:has\(/.test(a));
const unguarded = (css: string) => contained(css).filter((r) => !NEVER_HOLDS_WIDGET_FRAME.includes(r.selector) && !(lifts(r) && hasOnly(r)));

describe("화면 CSS 의 contain", () => {
  it("미리보기 칸은 레이아웃을 가둔다", () => {
    const pane = contained(stylesCss).filter((r) => /^\.preview-pane\b/.test(r.selector));
    expect(pane.map((r) => r.decls.contain)).toEqual(["layout"]);
  });

  it("가두는 규칙은 모두 .kw-fixed 가 켜진 동안 풀리고 :has() 를 아는 엔진에만 걸린다", () => {
    expect(contained(stylesCss).length).toBeGreaterThan(0);
    expect(unguarded(stylesCss).map((r) => r.selector)).toEqual([]);
  });

  it("검사가 풀지 않는 규칙·@supports 밖의 규칙을 가려낸다", () => {
    const ok = "@supports selector(:has(*)) { .a:not(:has(.kw-fixed)) { contain: layout; } }";
    expect(unguarded(ok)).toEqual([]);
    expect(unguarded(".a { contain: layout; }").map((r) => r.selector)).toEqual([".a"]);
    expect(unguarded(".a:not(:has(.kw-fixed)) { contain: layout; }").map((r) => r.selector)).toEqual([".a:not(:has(.kw-fixed))"]);
    expect(unguarded("@supports selector(:has(*)) { .a { contain: content; } }").map((r) => r.selector)).toEqual([".a"]);
    expect(unguarded("@media (max-width: 800px) { .a, .b:not(:has(.kw-fixed)) { contain: strict } }").map((r) => r.selector)).toEqual([
      ".a, .b:not(:has(.kw-fixed))",
    ]);
    // contain 속성이 아닌 것(값에 든 contain, 다른 속성)과 contain: none 은 대상이 아니다
    expect(unguarded(".a { overscroll-behavior: contain; object-fit: contain; contain: none; }")).toEqual([]);
  });
});

describe("화면 CSS 의 편집기 안 .kw-fixed", () => {
  it(".kw-fixed 가 켜진 동안 .cm-scroller 의 쌓임 맥락을 없앤다", () => {
    // 선택자를 통째로 맞춘다: .editor 가 빠지면 CodeMirror 기본 테마(z-index: 0)를 못 이기고,
    // 다른 선택자와 쉼표로 묶이면 :has() 를 모르는 엔진이 묶음째 버린다
    const lift = rules(stylesCss).filter((r) => r.selector.includes(".cm-scroller:has(.kw-fixed)"));
    expect(lift.map((r) => [r.selector, r.decls["z-index"], r.at])).toEqual([[".editor .cm-scroller:has(.kw-fixed)", "auto", []]]);
  });
});

describe("큰 창과 macOS 신호등", () => {
  const moved = rules(appCss).filter((r) => r.selector.includes(".window-panel"));
  it("신호등이 떠 있을 때만, 창을 가득 채우지 않은 큰 창을 내린다", () => {
    expect(moved.map((r) => r.selector)).toEqual([":root.traffic-lights .window-panel:not(:has(.window-title.fills))"]);
  });
  it.each([
    [600, 38, 16],
    [800, 38, 16],
    [914, 38, 16],
    // 위아래가 넉넉하면 가운데 그대로
    [936, 38, 38],
    [1200, 170, 170],
  ])("앱 창 높이 %i: 위 %i, 아래 %i 를 비운다", (h, top, bottom) => {
    const px = (v: string) =>
      Number(
        new Function(
          "clamp",
          "min",
          `return ${v
            .replace(/var\(--top-h\)/g, "38")
            .replace(/100dvh/g, String(h))
            .replace(/calc/g, "")
            .replace(/px/g, "")}`,
        )((a: number, b: number, c: number) => Math.max(a, Math.min(b, c)), Math.min),
      );
    const { "margin-top": margin, "max-height": max } = moved[0]!.decls;
    // 부품은 사방 16px 안에서 가운데에 놓는다(@develma/ui 의 modalOverlayCva)
    const [m, height] = [px(margin!), Math.min(px(max!), h - 32)];
    const at = 16 + (h - 32 - height - m) / 2 + m;
    expect([at, h - at - height]).toEqual([top, bottom]);
  });
});

describe("터치 화면", () => {
  it("칸반의 칸을 고르는 입력은 누르기 쉽게 32px 이다", () => {
    expect(on(".kanban-move").map((r) => r.decls["min-height"])).toContain("32px");
  });
  const touch = rules(stylesCss).filter((r) => r.at.some((a) => a.includes("pointer: coarse")));
  const on = (sel: string) => touch.filter((r) => r.selector.includes(sel));
  it("앱이 직접 그리는 입력칸은 16px 이다 — iOS 는 더 작은 칸을 누르면 화면을 확대한다", () => {
    for (const sel of [
      ".tree-rename input",
      ".field-input",
      ".kanban-move",
      ".find-input",
      ".kw-dday-input",
      ".hook-grid input",
      ".hook-grid select",
      ".passkey-add input",
    ])
      expect(
        on(sel).some((r) => r.decls["font-size"]?.includes("16px")),
        sel,
      ).toBe(true);
  });
  it("속성의 값을 지우는 단추는 24px 이상이다", () => {
    const d = on(".prop-chip button")[0]?.decls;
    expect([d?.["min-width"], d?.["min-height"]]).toEqual(["24px", "24px"]);
  });
});
it("홈과 창의 글은 낱말 가운데에서 줄을 바꾸지 않고, 창 안의 노트 본문은 그대로다", () => {
  const all = rules(stylesCss).filter((r) => r.decls["word-break"]);
  expect(all.find((r) => r.selector.includes(".home-inner"))?.decls).toMatchObject({ "word-break": "keep-all", "overflow-wrap": "break-word" });
  expect(all.find((r) => r.selector.includes('[role="dialog"] .markdown-body'))?.decls["word-break"]).toBe("normal");
});

/** 스크롤 상자는 요소의 바깥을 자른다. 화면으로 재는 시험은 test-screen/focusRing.test.ts 다 */
describe("포커스 링", () => {
  const focused = rules(stylesCss).filter((r) => r.selector.includes(":focus-visible"));

  it("기본은 안쪽에 그린다", () => {
    expect(focused.find((r) => r.selector === ":focus-visible")?.decls).toMatchObject({ outline: "2px solid var(--ui-focus)", "outline-offset": "-2px" });
  });

  it("그림자로 바깥에 그리지 않는다", () => {
    const outside = focused.filter((r) => r.decls["box-shadow"] && r.decls["box-shadow"] !== "none" && !r.decls["box-shadow"].startsWith("inset"));
    expect(outside.map((r) => r.selector)).toEqual([]);
  });
});
