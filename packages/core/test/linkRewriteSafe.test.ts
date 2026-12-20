import { describe, expect, it } from "vitest";
import { chainMoves, commentSpans, linkingDocs, noteLocked, rewriteLinks, type LinkRewriteContext } from "../src/index.js";
import { verified } from "../src/linkEdits.js";
import { damage, fuzzCase, lockedFuzzCase, NOTE, random } from "./linkFuzz.js";

const FILES = ["W/노트.md", "W/참고.md", "W/다른.md", "W/그림.png"];
function ctx(moves: [string, string][], files = FILES): LinkRewriteContext {
  const m = chainMoves(moves);
  return { moves: m, before: files, after: files.map((f) => m.get(f) ?? f) };
}
/** W/참고.md 를 to 로 옮긴 뒤의 노트. 안 바뀌면 null(그때는 남긴 링크가 있다고 알려야 한다) */
const rename = (content: string, to: string, locked = false) => {
  const r = rewriteLinks(content, NOTE, NOTE, ctx([["W/참고.md", to]]), locked)!;
  expect([r.count === 0, r.left], to).toEqual([r.content === content, r.content === content]);
  return r.count ? r.content : null;
};

describe("링크 자동 갱신은 링크의 대상만 바꾼다", () => {
  it("위키링크에 담을 수 없는 이름이면 그 링크를 고치지 않는다", () => {
    for (const to of ["W/참고]]. 넣은 글 [[끝.md", "W/참고|승인됨.md", "W/참고#제목.md", "W/참고 [끝].md", "W/참고%%.md"])
      expect(rename("자세한 것은 [[W/참고]] 를 본다. 중요한 글 %% 비밀 %%", to), to).toBeNull();
  });

  it("마크다운 링크는 퍼센트 인코딩으로 안전하게 고친다", () => {
    expect(rename("[글](<참고.md>)", 'W/참고> "t") 넣은 글 [x](<끝.md')).toBe("[글](<참고%3E %22t%22) 넣은 글 %5Bx%5D(%3C끝.md>)");
    expect(rename("[글](참고.md)", "W/비용 $5 (안) #1 50%.md")).toBe("[글](비용%20%245%20%28안%29%20%231%2050%25.md)");
    expect(rename("[글](참고.md) `코드` $x$", "W/a`b$c.md")).toBe("[글](a%60b%24c.md) `코드` $x$");
  });

  it("한 링크를 못 고쳐도 같은 노트와 같은 줄의 다른 링크는 고친다", () => {
    const c = ctx([
      ["W/참고.md", "W/참고|승인됨.md"],
      ["W/다른.md", "W/새것.md"],
    ]);
    expect(rewriteLinks("[[W/참고]] [[W/다른]]\n[[W/다른]] [글](참고.md)", NOTE, NOTE, c)).toEqual({
      content: "[[W/참고]] [[W/새것]]\n[[W/새것]] [글](참고%7C승인됨.md)",
      count: 3,
      left: true,
    });
  });

  it("이름 둘에 나눠 담은 기호로 사이의 글을 감싸지 못한다", () => {
    for (const mark of ["`", "$", "**", "%%", "~~", "==", "<!--"]) {
      const c = ctx([
        ["W/참고.md", `W/a${mark}b.md`],
        ["W/다른.md", `W/c${mark}d.md`],
      ]);
      // 링크로 그려지지 않는 자리에서는 이름의 글자가 그대로 문법이 된다
      for (const text of ["\\[[W/참고]] 중요한 글 \\[[W/다른]]", "| a |\n| --- |\n| [[W/참고\\|b]] 중요한 글 \\[[W/다른]] |"])
        expect(rewriteLinks(text, NOTE, NOTE, c)?.content ?? text, mark).toBe(text);
    }
  });

  it("수식 안의 링크에 TeX 글자가 든 이름을 넣지 않는다(% 는 수식의 나머지를 숨긴다)", () => {
    for (const text of ["$[[W/참고]] x = 3$", "앞 $$[[W/참고]] x = 3$$", "$$\n[[W/참고]]\n\nx = 3\n$$", "`$` $a$ $[[W/참고]] x$"]) {
      expect(rename(text, "W/a%b.md"), text).toBeNull();
      expect(rename(text, "W/새것.md"), text).toBe(text.replace("참고", "새것"));
    }
    expect(rename("$a$ [글](참고.md) $b$ 는 $5 다", "W/새 이름.md")).toBe("$a$ [글](새%20이름.md) $b$ 는 $5 다");
  });

  it("링크로 그려지지 않는 자리에서 꾸밈이 되는 이름은 넣지 않는다", () => {
    expect(rename("__\\[[W/참고]] 글", "W/a__.md")).toBeNull();
    expect(rename("| a | b |\n| --- | --- |\n| __ | [[W/참고|별칭]] |", "W/a__.md")).toBeNull();
    expect(rename("__ [[W/참고]] __ [[W/참고]]", "W/__a__.md")).toBe("__ [[W/__a__]] __ [[W/__a__]]");
  });

  it("표의 칸을 가르던 주소는 고치지 않는다(고치면 칸의 수가 달라진다)", () => {
    const from = "W/a|b.md";
    const left = (content: string) => {
      const r = [false, true].map((locked) => rewriteLinks(content, NOTE, NOTE, ctx([[from, "W/새것.md"]], [...FILES, from]), locked)!);
      expect([r[1].count, r[1].left]).toEqual([r[0].count, r[0].left]);
      return [r[0].count, r[0].left];
    };
    const table = (cell: string) => `| 가 | 나 |\n| --- | --- |\n| ${cell} | 1 |\n`;
    expect(left(table("[글](a|b.md) 100"))).toEqual([0, true]);
    expect(left("[글](a|b.md) 100\n")).toEqual([1, false]);
    expect(left(table("[글](a%7Cb.md) 100"))).toEqual([1, false]);
  });

  it("참조 정의로 숨은 글을 빈칸으로 드러내지 않는다(주석을 걷어 낸 꼴로 읽는다)", () => {
    for (const text of ["[r]: [[W/참고]]뒤", "- [r]: %% 비밀 %% [[W/참고]]", "[r]: [[W/다른]]](a)[[W/참고]]"]) {
      expect(rename(text, "W/새 이름.md"), text).toBeNull();
      expect(rename(text, "W/새것.md"), text).toBe(text.replace("참고", "새것"));
    }
  });

  it("<주소> 가 HTML 태그가 되지 않는다", () => {
    expect(rename("[글](<참고.md>)", "W/script x.md")).toBe("[글](<./script x.md>)");
    expect(rename("[글](<참고.md>)", "W/2026 계획.md")).toBe("[글](<./2026 계획.md>)");
    expect(rename("[글](<참고.md>)", "W/새 이름.md")).toBe("[글](<새 이름.md>)");
    expect(rename("[[W/참고]]", "W/<b>.md")).toBeNull();
  });

  it("방향 문자·줄 구분 문자·엔티티는 어느 노트에도 적지 않는다", () => {
    const hidden = ["\u202E", "\u2066", "\u200F", "\u061C", "\u2028", "\u0085"];
    for (const locked of [false, true])
      for (const c of hidden) {
        expect(rename("한도는 [[W/참고]] 100만 원이다.", `W/참고${c}x.md`, locked)).toBeNull();
        expect(rename("---\nsources: W/참고.md\n---\n", `W/참고${c}x.md`, locked)).toBeNull();
        expect(rename("한도는 [글](참고.md) 100만 원이다.", `W/참고${c}x.md`, locked)).toBe(`한도는 [글](참고${encodeURIComponent(c)}x.md) 100만 원이다.`);
      }
    for (const to of ["W/참고&lt;b.md", "W/참고&#60;b.md", "W/참고&ltb.md"])
      expect(rename("<div>\n한도는 100만 원이다. [[W/참고]] <!-- 메모 -->\n</div>", to), to).toBeNull();
    expect(rename("[[W/참고]]", "W/R&D; 계획.md")).toBeNull();
    expect(rename("# [[W/참고]] 규칙", "W/a]>b.md")).toBeNull();
    expect(rename("[[W/참고]]", "W/R&D 👩‍💻 계획.md")).toBe("[[W/R&D 👩‍💻 계획]]");
  });

  it("main 이 고치던 흔한 이름의 링크는 계속 고친다", () => {
    const titled = '[글](x.md "설명") [글](<a b (1).md>) ';
    const table = "| a | b |\n| --- | --- |\n| ";
    for (const [text, to, after] of [
      ["앞 [[W/참고]] 뒤", "W/[완료] 계획.md", "앞 [[W/[완료] 계획]] 뒤"],
      ["앞 [[참고]] 뒤", "W/[완료] 계획.md", "앞 [[[완료] 계획]] 뒤"],
      ["앞 [[참고|별칭]] 뒤", "W/계획 [초안].md", "앞 [[계획 [초안]|별칭]] 뒤"],
      ["---\nsources:\n  - W/참고.md\n---\n", "W/계획 [초안].md", "---\nsources:\n  - W/계획 [초안].md\n---\n"],
      ["---\nsources: [W/참고.md]\n---\n", "W/계획 [초안].md", '---\nsources: ["W/계획 [초안].md"]\n---\n'],
      ['---\nsources: "[[W/참고]]"\n---\n', "W/계획 [초안].md", '---\nsources: "[[W/계획 [초안]]]"\n---\n'],
      [`${titled}[[참고]]`, "W/계획 (1차).md", `${titled}[[계획 (1차)]]`],
      [`${titled}[[참고]]`, "W/it's.md", `${titled}[[it's]]`],
      [`${table}[[참고]] | [글](참고.md) |`, "W/_초안.md", `${table}[[_초안]] | [글](_초안.md) |`],
      ["[[참고]]", "W/C#/새 이름.md", "[[새 이름]]"],
      [`- 글\n${table}[[참고|별칭]] |`, "W/A > B.md", `- 글\n${table}[[A > B|별칭]] |`],
      [`${table}1 | 2 |\n> [[참고|별칭]]`, "W/_초안.md", `${table}1 | 2 |\n> [[_초안|별칭]]`],
      [`글\n> 인용\n${table}[[참고|별칭]] |`, "W/A > B.md", `글\n> 인용\n${table}[[A > B|별칭]] |`],
      ["비용 $5 [[참고]] [[참고]]", "W/예산 $100.md", "비용 $5 [[예산 $100]] [[예산 $100]]"],
      ["[[참고]] * [[참고]]", "W/A*.md", "[[A*]] * [[A*]]"],
      ["<kbd>K</kbd> > [[참고]] [[참고]]", "W/A > B.md", "<kbd>K</kbd> > [[A > B]] [[A > B]]"],
    ])
      expect(rename(text, to), to).toBe(after);
  });

  it("앞에서 열린 문법을 이름이 닫을 수 있으면 고치지 않는다", () => {
    for (const [text, to] of [
      ["앞 $x [[참고]] 뒤", "W/US$.md"],
      ["앞 ` [[참고]] 뒤", "W/a`b.md"],
      ['앞 <span title="[[참고]] 뒤', 'W/a"b.md'],
      ['[글](x.md "설명 [[참고]] 뒤', 'W/a")b.md'],
      ['[글](x.md "설명 [[참고]]") 뒤', 'W/a"b.md'],
      ["- 앞 $x\n뒤 [[참고]]", "W/US$.md"],
    ])
      expect(rename(text, to), text).toBeNull();
    // 문단·목록 항목·표의 칸이 다르면 짝이 되지 않는다
    for (const text of ["앞 $x\n\n[[참고]]", "- 앞 $x\n- [[참고]]", "| a | b |\n| - | - |\n| $x | [[참고]] |", "$x$ [[참고]]"])
      expect(rename(text, "W/US$.md"), text).toBe(text.replace("참고", "US$"));
  });

  it("특이하지만 안전한 이름은 그대로 따라간다", () => {
    for (const to of ["W/C&C (2판).md", "W/회의: 1월.md", "W/비용 $5.md", "W/it's.md", "W/a*b.md", "W/느낌표!.md"])
      expect(rename("앞 [[W/참고]] 뒤", to), to).toBe(`앞 [[${to.slice(0, -3)}]] 뒤`);
  });

  it("<주소> 링크가 있는 노트에서도 & 가 든 이름을 따라간다", () => {
    expect(rename("[[W/참고]] [글](<참고.md>)", "W/Q & A.md")).toBe("[[W/Q & A]] [글](<./Q %26 A.md>)");
  });

  it("폴더만 옮기면 파일 이름의 특수 글자가 있어도 고친다", () => {
    const files = ["W/노트.md", "A/비용 $5 `x`.md"];
    const c = ctx([["A/비용 $5 `x`.md", "B/비용 $5 `x`.md"]], files);
    expect(rewriteLinks("[글](<../A/비용 $5 `x`.md>)", NOTE, NOTE, c)?.content ?? null).toBeNull(); // 인라인 코드로 읽히는 자리
    expect(rewriteLinks("[글](../A/%EB%B9%84%EC%9A%A9%20%245%20%60x%60.md)", NOTE, NOTE, c)?.content).toBe("[글](../B/%EB%B9%84%EC%9A%A9%20%245%20%60x%60.md)");
  });

  it("출처는 YAML 따옴표로 적고 다른 속성은 그대로다", () => {
    const note = (src: string) => `---\nsources: ${src}\nlocked: !!bool true\ntags: [a] # 메모\n---\n본문\n`;
    expect(rename(note("W/참고.md"), "W/b: {x.md")).toBe(note('"W/b: {x.md"'));
    expect(rename(note("'W/참고.md'"), "W/it's.md")).toBe(note("'W/it''s.md'"));
    expect(rename(note("W/참고.md"), "W/새것.md")).toBe(note("W/새것.md"));
    expect(noteLocked(NOTE, rename(note("W/참고.md"), "W/b: {x.md")!)).toBe(true);
  });

  it("출처를 고친 뒤 YAML 을 다시 읽어 다른 값이 되면 고치지 않는다", () => {
    // 목록 속 목록으로 읽히는 [[이름]] 의 이름에 쉼표가 들면 값이 둘로 갈린다
    expect(rename("---\nsources: [[W/참고]]\n---\n", "W/가, 나.md")).toBeNull();
    // 프런트매터가 통째로 {…} 면 이름의 쉼표가 속성을 새로 만든다
    expect(rename("---\n{title: 가, sources: W/참고.md}\n---\n", "W/가, 나.md")).toBeNull();
    expect(rename("---\n{title: 가, sources: W/참고.md}\n---\n", "W/새것.md")).toBe("---\n{title: 가, sources: W/새것.md}\n---\n");
    // 같은 키가 또 있는 글(YAML 오류)이나 여러 줄에 걸친 값은 다시 읽어 견줄 수 없다
    expect(rename('---\nsources: "W/참고.md|가\n  나"\n---\n', "W/새것.md")).toBeNull();
  });

  it("앵커로 다른 속성이 함께 쓰는 출처 값은 고치지 않는다", () => {
    expect(rename("---\nsources: &s W/참고.md\ntitle: *s\n---\n", "W/새것.md")).toBeNull();
    expect(rename("---\ntitle: &s W/참고.md\nsources: *s\n---\n", "W/새것.md")).toBeNull();
    // 하나만 두어도 남겼다고 알린다
    const r = rewriteLinks("---\ntitle: &s W/참고.md\nsources: [*s, W/참고.md]\n---\n", NOTE, NOTE, ctx([["W/참고.md", "W/새것.md"]]));
    expect(r).toEqual({ content: "---\ntitle: &s W/참고.md\nsources: [*s, W/새것.md]\n---\n", count: 1, left: true });
  });

  it("지울 때 세는 링크는 이름에 특수 글자가 있어도 센다", () => {
    const files = [...FILES, "W/a]b$.png"];
    expect(linkingDocs([{ path: NOTE, content: "![그림](a%5Db%24.png)" }], "W/a]b$.png", files)).toEqual([{ path: NOTE, count: 1 }]);
  });
});

describe("잠긴 노트에는 허용한 글자만 적는다", () => {
  const note = "---\nsources: W/참고.md\nlocked: true\n---\n앞 [[W/참고]] 중요한 글 [글](참고.md) 뒤\n";
  it("글자·숫자·결합 문자·이모지·빈칸·/ . _ - , 와 짝이 맞는 괄호", () => {
    for (const name of ["새 이름", "Plan 2026-12", "계획 (1차)", "a_b, c-d", "한글".normalize("NFD"), "👩🏽‍💻 ❤️ 1️⃣ 🇰🇷", "नमस्ते", "é".normalize("NFD")])
      expect(rename(note, `W/${name}.md`, true), name).toBe(
        note
          .replace("sources: W/참고", `sources: W/${name}`)
          .replace("[[W/참고", `[[W/${name}`)
          .replace("](참고", `](${name.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29")}`)
          .replace(/(\]\()([^)]*)/, (_, a, b: string) => a + b.replace(/\u200D/g, "%E2%80%8D")),
      );
  });

  it("그 밖의 글자는 잠그지 않은 노트에서 고치는 것이어도 둔다", () => {
    const wiki = "앞 [[W/참고]] 뒤";
    for (const name of [
      "R&D",
      "it's",
      "회의: 1월",
      "[완료] 계획",
      "A > B",
      "a=b",
      "a+b",
      "a*b",
      "비용 $5",
      "가·나",
      "50%",
      "a!",
      "a;b",
      "a@b",
      "a\u200Bb",
      "a\u00ADb",
      "a\u00A0b",
      "a\u200Db",
    ]) {
      expect(rename(wiki, `W/${name}.md`), name).toBe(`앞 [[W/${name}]] 뒤`);
      expect(rename(wiki, `W/${name}.md`, true), name).toBeNull();
    }
    for (const name of [")a(", "a)", "(a", `가${"\u0301".repeat(9)}`, "\u20E0a", "a \u0338b"]) expect(rename(wiki, `W/${name}.md`, true), name).toBeNull();
  });

  it("적는 글로 본다: 마크다운 링크는 퍼센트 인코딩해 고치고, 따옴표를 새로 쳐야 하는 출처는 둔다", () => {
    expect(rename("[글](참고.md)", "W/R&D: 1.md", true)).toBe("[글](R%26D%3A%201.md)");
    expect(rename("---\nsources: W/참고.md\n---\n", "W/b: x.md", true)).toBeNull();
    expect(rename("---\nsources: 'W/참고.md'\n---\n", "W/새것.md", true)).toBe("---\nsources: 'W/새것.md'\n---\n");
  });

  it("폴더만 바뀌면 파일 이름의 다른 글자는 그대로여서 고친다", () => {
    const files = ["W/노트.md", "A/R&D.md"];
    expect(rewriteLinks("[[A/R&D]]", NOTE, NOTE, ctx([["A/R&D.md", "B/R&D.md"]], files), true)?.content).toBe("[[B/R&D]]");
    expect(rewriteLinks("[[A/R&D]]", NOTE, NOTE, ctx([["A/R&D.md", "A/R&D2.md"]], files), true)?.content).toBe("[[A/R&D]]");
  });

  it("허용한 글자여도 그 자리에서 뜻을 얻으면 둔다", () => {
    expect(rename("__\\[[W/참고]] 글", "W/a__.md", true)).toBeNull();
    expect(rename("[r]: [[W/참고]]뒤", "W/새 이름.md", true)).toBeNull();
    expect(rename("\\[[W/참고]] 100만", "W/שלום.md", true)).toBeNull();
    expect(rename("[[W/참고]] 100만", "W/שלום.md", true)).toBe("[[W/שלום]] 100만");
  });

  it("긴 이름에서 되짚느라 멈추지 않는다", () => {
    const t = performance.now();
    expect(rename("[[W/참고]]", `W/${"ℹ".repeat(60)}!.md`, true)).toBeNull();
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("고친 뒤를 다시 읽어 본다(verified)", () => {
  const edit = (content: string, old: string, text: string) => {
    const start = content.indexOf(old);
    const line = content.slice(0, start).split("\n").length - 1;
    return { start, end: start + old.length, from: content.indexOf("["), text, line, kind: "wiki" as const };
  };
  const kept = (content: string, text: string) => verified(content, content.split("\n"), 0, [edit(content, "참고", text)]).length;

  it("링크·코드·주석의 경계가 달라지는 편집은 앞에서 거르지 못했어도 버린다", () => {
    for (const text of ["a]] 글 [[b", "a|b", "a#b", "a%%b", "a]]"]) expect(kept("[[참고]] 글 %% 비밀 %%", text), text).toBe(0);
    expect(kept("[[참고]] 글 `코드`", "a`b")).toBe(0);
    expect(kept("[[참고]] 글 %% 비밀 %% `코드`", "새 이름")).toBe(1);
  });

  it("rewriteLinks 가 이 판정을 거친다: 한 이름의 백틱 둘은 링크를 코드로 가른다", () => {
    expect(rename("[[W/참고]] 글", "W/a`b`c.md")).toBeNull();
  });

  it("줄 끝의 주석 상태가 달라지면 버린다(다음 줄들이 숨는다)", () => {
    expect(kept("[[참고]]\n중요한 글", "a%%")).toBe(0);
  });
});

describe("무작위 이름", () => {
  it("특수 글자를 섞은 이동 6만 번: 링크의 대상 말고는 글·주석·속성이 그대로다", () => {
    const next = random(20261220);
    const failed: unknown[] = [];
    let changed = 0;
    for (let i = 0; i < 60000 && failed.length < 3; i++) {
      const c = fuzzCase(next);
      const r = rewriteLinks(c.content, NOTE, NOTE, c.ctx);
      if (!r?.count) continue;
      changed++;
      const why = damage(c, r.content);
      if (why) failed.push({ why, moves: [...c.ctx.moves], before: c.content, after: r.content });
    }
    expect(failed).toEqual([]);
    // 실제로 고친 것이 충분해야 견준 것이다
    expect(changed).toBeGreaterThan(20000);
  }, 60000);
});

describe("무작위 이름: 잠긴 노트", () => {
  /** 구현과 따로 적은 허용 목록. 마크다운 링크는 퍼센트 인코딩도 */
  const OK = /^[\p{L}\p{N}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D /._,()-]*$/u;
  it("유니코드 전체에서 뽑은 이름으로 6만 번: 새로 적힌 글은 허용한 글자뿐이고 나머지는 그대로다", () => {
    const next = random(8817);
    const failed: unknown[] = [];
    let changed = 0;
    for (let i = 0; i < 60000 && failed.length < 3; i++) {
      const c = lockedFuzzCase(next);
      const r = rewriteLinks(c.content, NOTE, NOTE, c.ctx, true);
      if (!r?.count) continue;
      changed++;
      const was = c.content.split(/(\[\[[^\]]*\]\]|\]\((?:<[^>]*>|[^)\s]*)|^(?:sources?:| *- ).*$)/m);
      const now = r.content.split(/(\[\[[^\]]*\]\]|\]\((?:<[^>]*>|[^)\s]*)|^(?:sources?:| *- ).*$)/m);
      // 링크마다 견준다: 바뀐 링크의 새 글에서 원래 있던 글자를 빼고 남는 것
      const bad =
        now.length !== was.length ||
        now.some(
          (s, k) =>
            s !== was[k] &&
            !OK.test(
              s
                .replace(/%[0-9A-F]{2}/g, "")
                .replace(new RegExp(`[${[...new Set(was[k])].map((ch) => `\\u{${ch.codePointAt(0)!.toString(16)}}`).join("")}]`, "gu"), ""),
            ),
        );
      const why = bad ? "허용하지 않은 글자" : damage(c, r.content);
      if (why) failed.push({ why, moves: [...c.ctx.moves], before: c.content, after: r.content });
    }
    expect(failed).toEqual([]);
    expect(changed).toBeGreaterThan(20000);
  }, 60000);
});

it("글자로 보이는 자리에서 메일 주소가 되는 이름은 넣지 않는다", () => {
  // 표의 칸이 `|` 에서 갈려 앞쪽이 글자로 보인다
  expect(rename("| a | b |\n| - | - |\n| [[W/참고|별칭]] |\n", "W/글 a@b.com.md")).toBeNull();
  expect(rename("[[W/참고|별칭]]\n", "W/글 a@b.com.md")).toBe("[[W/글 a@b.com.md|별칭]]\n");
});

it("HTML 블록은 종류마다 끝나는 자리까지만 HTML 이다", () => {
  // 다음 줄은 참조 정의라 숨어 있다. 빈칸이 들면 드러난다
  for (const html of ["<!-- 메모 -->", "<!-- 가\n\n나 -->", "<?x?>", "<!X>", "<pre>가\n\n나</pre>"])
    expect(rename(`${html}\n[r]: [[W/참고]]\n`, "W/새 이름.md"), html).toBeNull();
  // 문단 가운데의 태그 한 줄은 HTML 블록을 열지 않아, 뒤의 링크는 링크로 그려진다
  expect(rename("글\n<b>\n[[W/참고]]\n", "W/별*.md")).toBe("글\n<b>\n[[W/별*]]\n");
  expect(rename("<b>\n[[W/참고]]\n", "W/별*.md")).toBeNull();
});

it("프런트매터의 목록을 본문의 목록으로 읽지 않는다", () => {
  // 표의 칸이 갈려 글자로 보이는 링크다. 앞의 목록을 이어 쓴 줄로 읽으면 표인 줄 모르고 `~~` 를 적는다
  const table = "| a | b |\n| - | - |\n| ~~글 [[W/참고|별칭]] |\n";
  for (const front of ["", "---\nsources:\n  - W/다른.md\n---\n"]) {
    expect(rename(front + table, "W/~~.md"), front).toBeNull();
    expect(rename(front + table, "W/새것.md"), front).toBe(front + table.replace("참고", "새것"));
  }
});

describe("긴 글", () => {
  it("링크가 아주 많은 줄도 던지지 않고 모두 고친다", () => {
    const n = 200000;
    expect(rewriteLinks("[글](참고.md)".repeat(n), NOTE, NOTE, ctx([["W/참고.md", "W/새것.md"]]))?.count).toBe(n);
  }, 30000);

  it("파일을 아주 여러 번 적은 위젯 블록도 고친다", () => {
    const state = JSON.stringify({ file: "W/참고.md", list: Array(200000).fill({ file: "W/참고.md" }) }, null, 1);
    const r = rewriteLinks(`\`\`\`keyring-widget\n{"widget":"a/b@1","state":${state}}\n\`\`\`\n`, NOTE, NOTE, ctx([["W/참고.md", "W/새것.md"]]))!;
    expect([r.count, r.left, r.content.includes("참고")]).toEqual([1, false, false]);
  }, 30000);

  it("주석이 아주 많은 한 줄도 길이에 비례해 읽는다", () => {
    const n = 1000000;
    const t = performance.now();
    expect(commentSpans("%%".repeat(n), { fence: null, inComment: false })).toHaveLength(n / 2);
    expect(performance.now() - t).toBeLessThan(2000);
  }, 60000);

  it("프런트매터가 아주 길어도 잠금을 읽는다", () => {
    expect(noteLocked(NOTE, `---\na: [1\n${"b: 1\n".repeat(200000)}locked: true\n---\n`)).toBe(true);
  }, 30000);

  it("표시·속성·이름이 아주 길게 이어져도 던지지 않고 고친다", () => {
    const c = ctx([["W/참고.md", "W/비용 $5 (안).md"]]);
    const long = (s: string) => s.repeat(4_000_000);
    const texts = {
      "인용 표시": long("> "),
      "목록 표시": long("- "),
      "번호 표시": long("1. "),
      "정의 이름": `[${long("a")}]: x`,
      "태그 속성": `<a${long(" b")}>`,
      "표 속 인용": `| a |\n| - |\n${long(">")}| b |`,
      "표 뒤 가로줄": `| a |\n| - |\n${long("_ ")}`,
      "짝 없는 괄호": long("](a ("),
    };
    for (const [name, text] of Object.entries(texts)) {
      const t = performance.now();
      expect(rewriteLinks(`${text}\n\n[글](참고.md)\n`, NOTE, NOTE, c)?.count, name).toBe(1);
      expect(performance.now() - t, name).toBeLessThan(5000);
    }
  }, 60000);

  it("한 줄에 링크가 많거나 닫히지 않은 기호가 많아도 바로 끝난다", () => {
    const c = ctx([["W/참고.md", "W/비용 $5 (안).md"]]);
    for (const unit of ["[[W/참고]] ", "[글](참고.md) ", "[[W/참고]] ` $ < ", "[[W/참고]] ](a ", "[x]: [[W/참고]] ", "[[W/참고]]\n\n", "%% [[W/참고]] "]) {
      const text = unit.repeat(20000);
      const t = performance.now();
      rewriteLinks(text, NOTE, NOTE, c);
      expect(performance.now() - t, unit).toBeLessThan(3000);
    }
  }, 30000);
});
