import { describe, expect, it } from "vitest";
import { cleanHtml, MAX_DEPTH, type Cleaner } from "../src/share/clean.js";
import { renderShared, type ShareReport, type Target } from "../src/share/render.js";

const cleaner: Cleaner = {
  href: (h) => (h.startsWith("https:") ? { href: h, external: true } : null),
  image: (src) => (src.startsWith("https:") ? "external" : src === "ok.png" ? { src: "/s/x/f/1" } : null),
  external: (alt) => `${alt} (바깥)`,
  missing: () => "없음",
  slot: "SLOT",
};
const clean = (html: string) => cleanHtml(html, cleaner);

describe("cleanHtml", () => {
  it.each([
    ["스크립트와 그 안의 글", "<p>a<script>alert(1)</script>b</p>", "<p>ab</p>"],
    ["이벤트, 모양, 이름, 자료", '<p onclick="x()" style="color:red" class="side viewer" id="p" data-x="1" title="t">a</p>', '<p title="t">a</p>'],
    ["모르는 태그는 껍데기만", "<blink><p>a</p></blink><custom-tag>b</custom-tag>", "<p>a</p>b"],
    ["프레임과 넣기", '<iframe src="https://e/"></iframe><object data="https://e/"></object><embed src="https://e/">', ""],
    ["폼", '<form action="https://e/"><input name="password"><button>로그인</button></form>', ""],
    [
      "머리의 것",
      '<base href="https://e/"><meta http-equiv="refresh" content="0"><link rel="preconnect" href="https://e/"><style>a{}</style><title>t</title>',
      "",
    ],
    ["그림 언어와 수식", '<svg onload="x()"><a href="javascript:1">a</a></svg><math><mtext><img src=x onerror=x()></mtext></math>', ""],
    ["소리와 영상", '<video src="https://e/" poster="https://e/"></video><audio src="https://e/"></audio>', ""],
    ["주석", "a<!-- 비밀 -->b", "ab"],
    ["열 수 없는 링크는 글자만", '<a href="javascript:x()">a</a>', '<span class="plain-link">a</span>'],
  ])("%s", (_, given, want) => expect(clean(given)).toBe(want));

  it("바깥 링크는 새 창이 이 화면을 모르게 연다", () => {
    expect(clean('<a href="https://e/" target="_top" rel="opener" ping="https://e/">a</a>')).toBe(
      '<a href="https://e/" target="_blank" rel="noopener noreferrer nofollow">a</a>',
    );
  });

  it("이미지: 바깥 것은 링크, 모르는 것은 글, 공유한 것은 그 주소. srcset 은 버린다", () => {
    expect(clean('<img src="https://e/a.png" alt="그림" srcset="https://e/b.png 2x">')).toBe(
      '<a class="external-image" href="https://e/a.png" target="_blank" rel="noopener noreferrer nofollow">그림 (바깥)</a>',
    );
    expect(clean('<img src="ok.png" srcset="https://e/ 1x" onerror="x()" width="30">')).toBe('<img src="/s/x/f/1" alt="" loading="lazy" width="30">');
    expect(clean('<img src="no.png">')).toBe('<span class="omitted">없음</span>');
  });

  it("표의 정렬만 style 에서 옮긴다", () => {
    const cell = (style: string) => clean(`<table><tbody><tr><td style="${style}">1</td></tr></tbody></table>`);
    expect(cell("text-align:right")).toContain('<td align="right">1</td>');
    expect(cell("text-align:right;background:url(https://e/)")).toContain("<td>1</td>");
  });

  it("우리 자리의 이름을 모르면 끼우지 못한다", () => {
    expect(clean('<kn-slot data-i="SLOT-0"></kn-slot>')).toBe("<!--SLOT-0-->");
    expect(clean('<kn-slot data-i="0"></kn-slot><kn-slot data-i="OTHER-0"></kn-slot><!--SLOT-0-->')).toBe("");
  });

  it("속성 값 안에 숨긴 태그가 풀려나오지 않는다", () => {
    expect(clean('<table title="<table><img src=x onerror=x()>"><tr><td>t</td></tr></table>')).not.toMatch(/<img/);
    expect(clean('<noscript><p title="</noscript><img src=x onerror=x()>"></noscript>')).not.toMatch(/onerror=x\(\)>?$|<img [^>]*onerror/);
  });

  it("한도보다 깊이 겹치면 그리지 않는다", () => {
    expect(clean("<div>".repeat(MAX_DEPTH + 1))).toBeNull();
    expect(clean("<div>".repeat(MAX_DEPTH))).not.toBeNull();
    expect(clean("<br>".repeat(5000))).not.toBeNull();
  });
});

const FILES: Record<string, Target> = {
  일정: { kind: "note", path: "W/일정.md", href: "/s/T/k1" },
  "그림.png": { kind: "file", path: "W/그림.png", href: "/s/T/f/p" },
  "표.csv": { kind: "file", path: "W/표.csv", href: "/s/T/f/c" },
  나: { kind: "note", path: "W/나.md", href: "/s/T" },
};
const NOTES: Record<string, string> = { "W/일정.md": "# 첫날\n\n열 시.\n\n# 둘째 날\n\n[[일정]] 끝 ^fin\n", "W/나.md": "![[나]]\n\n![[일정]]\n" };
async function render(content: string) {
  const report: ShareReport[] = [];
  const html = await renderShared(content, {
    docPath: "W/나.md",
    resolve: (t) => FILES[t.replace(/^W\//, "").replace(/\.md$/, "")] ?? null,
    content: async (p) => NOTES[p] ?? null,
    secret: "s",
    report: (r) => report.push(r),
  });
  return { html: html!, report };
}
const HIDDEN = "\uE000hidden\uE001";
const OMITTED = "\uE000omitted\uE001";

describe("renderShared", () => {
  it("공유한 노트는 링크, 나머지는 별칭만 글자로 보인다. 별칭이 없으면 이름을 보이지 않는다", async () => {
    const { html, report } = await render("[[일정]] [[일정|언제]] [[비밀/연봉]] [[비밀/연봉|지난 이야기]] [글](비밀/연봉.md)");
    expect(html).toContain('<a class="note-link" href="/s/T/k1">일정</a>');
    expect(html).toContain(">언제</a>");
    expect(html).toContain(`<span class="plain-link">${HIDDEN}</span>`);
    expect(html).toContain('<span class="plain-link">지난 이야기</span>');
    expect(html).not.toMatch(/연봉|비밀/);
    // 공유 창에는 이름을 알려 준다
    expect(report.filter((r) => r.kind === "link").map((r) => "label" in r && r.label)).toEqual(["연봉", "연봉", "연봉"]);
  });

  it("없는 노트와 공유하지 않은 노트의 결과가 같다", async () => {
    // resolve 가 둘 다 null 을 주므로 그리는 쪽은 가를 수 없다. 이름의 길이도 드러나지 않는다
    expect((await render("[[가]]")).html).toBe((await render("[[아주 긴 이름의 비공개 노트#제목]]")).html);
    expect((await render("![[가]]")).html).toBe((await render("![[아주 긴 이름의 비공개 노트#제목]]")).html);
  });

  it("끼워 넣기: 공유한 노트와 그 부분은 들어가고, 자기를 끼우면 링크로 멈춘다", async () => {
    expect((await render("![[일정#첫날]]")).html).toMatch(/class="embed".*열 시/s);
    expect((await render("![[일정#첫날]]")).html).not.toContain("둘째 날</h1>");
    expect((await render("![[나]]\n\n![[비밀]]")).html).toContain(OMITTED);
    expect((await render(NOTES["W/나.md"]!)).html).toContain("열 시");
  });

  it("위젯은 결과도 원문도 나가지 않는다", async () => {
    const { html, report } = await render("```widget\nfrom: 비밀 폴더\n```\n\n```keyring-widget\nsource: 비밀\n```");
    expect(html).not.toContain("비밀");
    expect(html.match(/widget/g)).toHaveLength(2);
    expect(report.filter((r) => r.kind === "widget")).toHaveLength(2);
  });

  it("속성과 주석이 빠지고, 노트에 적은 우리 글자는 지운다", async () => {
    const { html } = await render(`---\nsecret: 비밀\n---\n%% 숨김 %%\n<!-- 숨김 -->\n보임 ${HIDDEN}`);
    expect(html).not.toMatch(/비밀|숨김|\uE000/);
    expect(html).toContain("보임");
  });

  it("원문의 제목과 블록 이름이 주소와 id 에 남지 않고, 링크와는 맞는다", async () => {
    const { html } = await render("# [[비밀/연봉]] 이야기\n\n[[#둘째]]\n\n# 둘째\n\n글 ^memo\n\n[[#^memo]]");
    expect(html).not.toMatch(/연봉|id="[^k"]|memo"/);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${id}"`);
    expect([...html.matchAll(/href="#/g)]).toHaveLength(2);
  });

  it("마크다운으로 적은 제목 링크와 목차, 각주도 그 자리로 간다", async () => {
    const { html } = await render("[TOC]\n\n[가기](#둘째%20날) 글[^1]\n\n## 둘째 날\n\n[^1]: 각주\n");
    const links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const id of links) expect(html).toContain(`id="${id}"`);
  });

  it("첨부: 이미지는 보이고 나머지는 링크다. 크기 지정을 따른다", async () => {
    const { html, report } = await render("![[그림.png|120]] ![[표.csv]] ![설명](그림.png)");
    expect(html).toContain('<img src="/s/T/f/p" alt="그림" width="120" loading="lazy">');
    expect(html).toContain('<a class="file-link" href="/s/T/f/c">');
    expect(html).toContain('alt="설명"');
    expect(new Set(report.flatMap((r) => (r.kind === "file" ? [r.path] : [])))).toEqual(new Set(["W/그림.png", "W/표.csv"]));
  });

  it("수식이 바깥 주소와 스크립트를 만들지 못한다", async () => {
    const { html } = await render("$\\href{javascript:x}{a}$ $\\includegraphics{https://e/x.png}$ $\\htmlData{x=1}{y}$");
    expect(html).not.toMatch(/href="javascript|<img|data-x/);
  });

  it("도표는 원문을 글자로만 담는다", async () => {
    const { html } = await render('```mermaid\nA["<img src=x onerror=x()>"]\n```');
    expect(html).toContain("&lt;img src=x");
    expect(html).not.toContain("<img");
  });
});
