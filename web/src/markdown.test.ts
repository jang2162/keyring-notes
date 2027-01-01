// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { LinkResolver, renderInlineMarkdown, renderMarkdown } from "./markdown";

const resolver = new LinkResolver([
  {
    name: "w",
    path: "w",
    type: "dir",
    children: [
      { name: "page.md", path: "w/page.md", type: "file" },
      { name: "doc.md", path: "w/doc.md", type: "file" },
    ],
  },
]);
const ctx = { resolver, docPath: "w/doc.md" };
const html = (src: string) => renderMarkdown(src, ctx).html;

/** 그린 결과를 DOM 으로(속성 값을 글자 대조가 아니라 풀린 값으로 본다) */
function dom(src: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html(src);
  return el;
}

/** 주소가 들어가는 속성 값 전부 */
function urlAttrs(root: HTMLElement): string[] {
  return [...root.querySelectorAll("*")].flatMap((el) => ["href", "src", "xlink:href", "action", "formaction"].flatMap((n) => el.getAttribute(n) ?? []));
}

/** 실행되는 스킴의 주소인가. 브라우저는 스킴 안의 탭·줄바꿈을 지우고 읽으므로 같이 지우고 본다 */
const runsScript = (url: string) => /^(?:javascript|vbscript|data):/i.test(url.replace(/\s/g, ""));

describe("renderMarkdown: 깨진 퍼센트 인코딩", () => {
  it("상대 링크의 앵커가 깨져 있어도 던지지 않고 원문 그대로 쓴다", () => {
    const a = dom("[카페](page.md#caf%E9)").querySelector("a")!;
    expect(a.dataset.wikilink).toBe("w/page.md");
    expect(a.dataset.resolved).toBe("1");
    expect(a.dataset.heading).toBe("caf%e9");
    expect(a.textContent).toBe("카페");
  });

  it("멀쩡한 앵커는 풀어서 쓴다", () => {
    expect(dom("[x](page.md#%EC%B9%B4%ED%8E%98)").querySelector("a")!.dataset.heading).toBe("카페");
    expect(dom("[x](page.md#%5Eblk)").querySelector("a")!.dataset.block).toBe("blk");
  });

  it("상대 링크의 경로가 깨져 있어도 던지지 않는다", () => {
    const a = dom("[x](caf%E9.md)").querySelector("a")!;
    expect(a.dataset.wikilink).toBe("w/caf%E9.md");
    expect(a.dataset.resolved).toBe("0");
  });

  it("상대 경로 이미지의 주소가 깨져 있어도 던지지 않는다", () => {
    expect(dom("![그림](img/caf%E9.png)").querySelector("img")).not.toBeNull();
  });

  it("이름에 퍼센트 꼴이 글자 그대로 든 이미지는 푼 이름이 없을 때 찾는다", () => {
    const file = (name: string) => ({ name, path: `w/${name}`, type: "file" as const });
    const src = (names: string[], url: string) => {
      const resolver = new LinkResolver([{ name: "w", path: "w", type: "dir", children: names.map(file) }]);
      const el = document.createElement("div");
      el.innerHTML = renderMarkdown(`![그림](${url})`, { resolver, docPath: "w/doc.md" }).html;
      return decodeURIComponent(el.querySelector("img")!.getAttribute("src")!);
    };
    expect(src(["a%23b.png"], "a%23b.png")).toContain("w/a%23b.png");
    expect(src(["a%23b.png", "a#b.png"], "a%23b.png")).toContain("w/a#b.png");
  });

  it("경로와 앵커가 % 하나뿐이어도 던지지 않는다", () => {
    expect(() => html("[a](%#%) ![b](%) [c](x.md#%E0%A4%A)")).not.toThrow();
  });

  it("줄 안 렌더(표 칸)도 던지지 않는다", () => {
    const el = document.createElement("div");
    el.innerHTML = renderInlineMarkdown("[카페](page.md#caf%E9)", ctx);
    expect(el.querySelector("a")!.dataset.heading).toBe("caf%e9");
  });
});

describe("renderMarkdown: 짝 없는 서로게이트", () => {
  // encodeURIComponent 는 짝 없는 서로게이트에서 던진다 — 수식·다이어그램 원문을 속성에 넣는 자리가 그것을 쓴다
  const lone = "\uD83D";

  it("수식·다이어그램 원문에 있어도 던지지 않는다", () => {
    expect(() => html(`$a${lone}b$`)).not.toThrow();
    expect(() => html(`$$\na${lone}b\n$$`)).not.toThrow();
    expect(() => html("```mermaid\ngraph TD; A" + lone + "\n```")).not.toThrow();
  });

  it("이미지·위키링크 대상에 있어도 던지지 않는다", () => {
    expect(() => html(`![x](a${lone}.png) ![[b${lone}.png]] [[c${lone}]] [d](e${lone}.md)`)).not.toThrow();
  });
});

describe("renderMarkdown: 정화", () => {
  it("javascript: 주소를 속성에 남기지 않는다", () => {
    for (const src of [
      "[x](javascript:alert(1))",
      '<a href="javascript:alert(1)">x</a>',
      '<a href=" JaVaScRiPt:alert(1)">x</a>',
      '<img src="javascript:alert(1)">',
    ]) {
      const out = dom(src);
      expect(urlAttrs(out).filter((v) => /javascript/i.test(v))).toEqual([]);
    }
    // 원시 HTML 의 a 는 남고 주소만 빠진다
    expect(dom('<a href="javascript:alert(1)">x</a>').querySelector("a")?.hasAttribute("href")).toBe(false);
  });

  it("탭을 끼운 javascript: 와 data:text/html 주소도 링크에 남기지 않는다", () => {
    for (const src of [
      '<a href="java&#x09;script:alert(1)">x</a>',
      '<a href="java&#10;script:alert(1)">x</a>',
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
      '<a href="vbscript:msgbox(1)">x</a>',
    ]) {
      const out = dom(src);
      expect(out.querySelector("a")?.textContent).toBe("x");
      expect(urlAttrs(out).filter(runsScript)).toEqual([]);
    }
  });

  it("<script> 를 남기지 않는다", () => {
    const out = dom("앞\n\n<script>window.pwned = 1</script>\n\n<div><script>window.pwned = 2</script>안</div>\n\n뒤");
    expect(out.querySelector("script")).toBeNull();
    expect(out.innerHTML).not.toContain("pwned");
    expect(out.textContent).toContain("뒤");
  });

  it("on* 처리기 속성을 남기지 않는다", () => {
    const out = dom('<img src="x.png" onerror="alert(1)">\n\n<div onclick="alert(2)" onmouseover="alert(3)">글</div>\n\n<svg onload="alert(4)"></svg>');
    for (const el of out.querySelectorAll("*")) {
      for (const attr of el.getAttributeNames()) expect(attr).not.toMatch(/^on/i);
    }
    expect(out.innerHTML).not.toMatch(/alert\(/);
    expect(out.querySelector("img")).not.toBeNull();
  });

  it("줄 안 렌더(표 칸)도 같은 정화를 지난다", () => {
    const el = document.createElement("div");
    el.innerHTML = renderInlineMarkdown('<img src=x onerror="alert(1)"> [x](javascript:alert(2)) <script>alert(3)</script>', ctx);
    expect(el.querySelector("script")).toBeNull();
    expect(el.innerHTML).not.toMatch(/onerror|alert\(3\)/i);
    expect(urlAttrs(el).filter((v) => /javascript/i.test(v))).toEqual([]);
  });

  // 마크다운 링크의 javascript: 는 markdown-it 이 먼저 거른다 — 줄 안 렌더의 주소 정책(ALLOWED_URI_REGEXP)은 원시 HTML 로만 닿는다
  it("줄 안 렌더(표 칸)도 원시 HTML 의 실행되는 주소를 남기지 않는다", () => {
    for (const src of [
      '<a href="javascript:alert(1)">x</a>',
      '<a href=" JaVaScRiPt:alert(1)">x</a>',
      '<img src="javascript:alert(1)">',
      '<a href="java&#x09;script:alert(1)">x</a>',
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>',
    ]) {
      const el = document.createElement("div");
      el.innerHTML = renderInlineMarkdown(src, ctx);
      expect(el.querySelector("a, img")).not.toBeNull();
      expect(urlAttrs(el).filter(runsScript)).toEqual([]);
    }
  });

  it("줄 안 렌더(표 칸)도 앱의 첨부 주소와 보통 링크는 남긴다", () => {
    const el = document.createElement("div");
    el.innerHTML = renderInlineMarkdown('<a href="https://example.com/a">a</a> <img src="blob:http://localhost/1"> <img src="asset://localhost/x.png">', ctx);
    expect(urlAttrs(el)).toEqual(["https://example.com/a", "blob:http://localhost/1", "asset://localhost/x.png"]);
  });

  it("class 와 data-* 는 남긴다 — 원시 HTML 로 수식·다이어그램 자리를 만들 수 있다", () => {
    const slot = dom('<div class="mermaid-slot" data-src="%">x</div>').querySelector<HTMLElement>(".mermaid-slot");
    expect(slot?.dataset.src).toBe("%");
  });
});

describe("할 일 체크박스의 이름", () => {
  it("낭독기가 무엇을 체크하는지 읽게 그 줄의 글을 이름으로 준다", () => {
    const boxes = dom('- [ ] 쌀 **두** 봉지\n- [x] [[w/page|안내문]] 보내기 `v1`\n- [ ] 꺾쇠 <b>"굵게"</b>\n').querySelectorAll("input.task");
    expect([...boxes].map((b) => b.getAttribute("aria-label"))).toEqual(["쌀 두 봉지", "안내문 보내기 v1", '꺾쇠 "굵게"']);
  });
});

describe("읽던 자리에 쓰는 줄 범위(data-lines)", () => {
  const ranges = (src: string) => {
    const el = document.createElement("div");
    el.innerHTML = html(src);
    return [...el.querySelectorAll("[data-lines]")].map((e) => `${e.tagName.toLowerCase()} ${e.getAttribute("data-lines")}`);
  };

  it("문단·제목·표·코드에 첫 줄과 다음 줄을 문서 전체 기준으로 단다", () => {
    const body = "# 제목\n\n두 줄\n문단\n\n| a |\n|---|\n| 1 |\n\n```js\nx\n```\n";
    expect(ranges(body)).toEqual(["h1 1-2", "p 3-5", "table 6-9", "code 10-13"]);
    expect(ranges(`---\na: 1\n---\n${body}`)).toEqual(["h1 4-5", "p 6-8", "table 9-12", "code 13-16"]);
  });
});
