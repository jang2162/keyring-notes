import { describe, expect, it } from "vitest";
import { chainMoves, linkingDocs, noteLocked, rewriteLinks, type LinkRewriteContext } from "../src/index.js";
import { verified } from "../src/linkEdits.js";
import { damage, fuzzCase, NOTE, random } from "./linkFuzz.js";

const FILES = ["W/노트.md", "W/참고.md", "W/다른.md", "W/그림.png"];
function ctx(moves: [string, string][], files = FILES): LinkRewriteContext {
  const m = chainMoves(moves);
  return { moves: m, before: files, after: files.map((f) => m.get(f) ?? f) };
}
/** W/참고.md 를 to 로 옮긴 뒤의 노트. 안 바뀌면 null */
const rename = (content: string, to: string) => rewriteLinks(content, NOTE, NOTE, ctx([["W/참고.md", to]]))?.content ?? null;

describe("링크 자동 갱신은 링크의 대상만 바꾼다", () => {
  it("위키링크에 담을 수 없는 이름이면 그 링크를 고치지 않는다", () => {
    for (const to of ["W/참고]]. 넣은 글 [[끝.md", "W/참고|승인됨.md", "W/참고#제목.md", "W/참고]끝.md", "W/참고%%.md"])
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
    });
  });

  it("이름 둘에 나눠 담은 기호로 사이의 글을 감싸지 못한다", () => {
    for (const mark of ["`", "$", "**", "%%", "~~", "==", "<!--"]) {
      const c = ctx([
        ["W/참고.md", `W/a${mark}b.md`],
        ["W/다른.md", `W/c${mark}d.md`],
      ]);
      const out = rewriteLinks("[[W/참고]] 중요한 글 [[W/다른]]", NOTE, NOTE, c)?.content ?? "[[W/참고]] 중요한 글 [[W/다른]]";
      expect(out.split(mark).length, mark).toBe(1);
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

  it("앵커로 다른 속성이 함께 쓰는 출처 값은 고치지 않는다", () => {
    expect(rename("---\nsources: &s W/참고.md\ntitle: *s\n---\n", "W/새것.md")).toBeNull();
  });

  it("지울 때 세는 링크는 이름에 특수 글자가 있어도 센다", () => {
    const files = [...FILES, "W/a]b$.png"];
    expect(linkingDocs([{ path: NOTE, content: "![그림](a%5Db%24.png)" }], "W/a]b$.png", files)).toEqual([{ path: NOTE, count: 1 }]);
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
      if (!r) continue;
      changed++;
      const why = damage(c, r.content);
      if (why) failed.push({ why, moves: [...c.ctx.moves], before: c.content, after: r.content });
    }
    expect(failed).toEqual([]);
    // 실제로 고친 것이 충분해야 견준 것이다
    expect(changed).toBeGreaterThan(20000);
  }, 60000);
});

describe("긴 글", () => {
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
