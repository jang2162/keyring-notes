// @vitest-environment jsdom
import { AttachmentUse, LinkIndex, linkedAttachments, rewriteLinks, type TreeNode } from "@keyring-notes/core";
import { describe, expect, it } from "vitest";
import { fuzzCase, LABELS, lockedFuzzCase, masked, NOTE, random } from "../../packages/core/test/linkFuzz";
import { LinkResolver, renderMarkdown } from "./markdown";

const resolver = (paths: string[]) => new LinkResolver(paths.map((path): TreeNode => ({ name: path.split("/").pop()!, path, type: "file" })) as never);

/** 글 끝에서 잘린 링크의 대상도 지운다(표의 칸, 닫히지 않은 HTML 속성) */
const cut = (s: string) => s.replace(/\[\[(?:(?!\]\])[^\n|#])*$/, "[[•").replace(/\]\([^)\s#]*$/, "](•");

/**
 * 미리보기의 DOM 에서 링크가 가리키는 곳과 그 이름으로 보이는 글만 지운 것. 고치지 않은 링크는 풀리지 않게 되므로(임베드 이미지는 링크로
 * 보인다) 풀렸는지도 지운다. HTML 블록·수식 안에서는 링크가 원문으로 보여 글에서 대상을 지운다.
 */
function shown(content: string, paths: string[]): string {
  const el = document.createElement("div");
  el.innerHTML = renderMarkdown(content, { resolver: resolver(paths), docPath: NOTE, hideFrontmatter: true }).html;
  for (const box of el.querySelectorAll(".note-embed")) box.replaceWith(...box.childNodes);
  for (const img of el.querySelectorAll("img")) {
    img.removeAttribute("src");
    if (LABELS.includes(img.alt)) continue;
    const a = document.createElement("a");
    a.className = "wikilink";
    img.replaceWith(a);
  }
  for (const a of el.querySelectorAll<HTMLElement>(".wikilink")) {
    const md = a.classList.contains("mdlink");
    if (!md && !LABELS.includes(a.textContent!)) a.textContent = a.tagName === "A" ? `•${a.dataset.heading ?? ""}` : "•";
    a.className = md ? "mdlink" : "wikilink";
    for (const name of ["href", "data-wikilink", "data-resolved"]) a.removeAttribute(name);
  }
  for (const node of el.querySelectorAll("*"))
    for (const at of node.attributes) node.setAttribute(at.name, cut(masked(at.name === "data-tex" ? decodeURIComponent(at.value) : at.value)));
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) texts.currentNode.nodeValue = cut(masked(texts.currentNode.nodeValue!));
  return el.innerHTML;
}

/** 그린 첫 이미지가 여는 볼트 경로 */
const src = (el: HTMLElement) => new URL(el.querySelector("img")!.getAttribute("src")!, "http://x").searchParams.get("path");

describe("링크 자동 갱신과 미리보기", () => {
  it.each([
    ["잠그지 않은 노트: 특수 글자를 섞은 이름", fuzzCase, false],
    ["잠긴 노트: 유니코드 전체에서 뽑은 이름", lockedFuzzCase, true],
  ])(
    "%s으로 옮겨도 링크 밖의 보이는 글과 꾸밈이 그대로다",
    (_, make, locked) => {
      const next = random(8817);
      const failed: unknown[] = [];
      let compared = 0;
      while (compared < 10000 && failed.length < 3) {
        const c = make(next);
        const r = rewriteLinks(c.content, NOTE, NOTE, c.ctx, locked);
        if (!r?.count) continue;
        compared++;
        const before = shown(c.content, c.ctx.before);
        const after = shown(r.content, c.ctx.after);
        if (before !== after) failed.push({ moves: [...c.ctx.moves], content: c.content, rewritten: r.content, before, after });
      }
      expect(failed).toEqual([]);
    },
    120000,
  );

  it("인코딩해 고친 이미지 주소가 실제 파일로 풀린다", () => {
    const to = "W/a#b $1&2 (안).png";
    const ctx = { moves: new Map([["W/그림.png", to]]), before: [NOTE, "W/그림.png"], after: [NOTE, to] };
    const r = rewriteLinks("![그림](그림.png)", NOTE, NOTE, ctx)!;
    const el = document.createElement("div");
    el.innerHTML = renderMarkdown(r.content, { resolver: resolver(ctx.after), docPath: NOTE }).html;
    expect(src(el)).toBe(to);
  });

  it("이름에 퍼센트 꼴이 글자 그대로 든 이미지도 열고, ZIP 과 안 쓰는 첨부 찾기가 같은 답을 낸다", () => {
    for (const [name, url] of [
      ["a%23b.png", "a%23b.png"],
      ["C%2B%2B.png", "C%2B%2B.png"],
      ["가%2Fb c.png", "가%2Fb%20c.png"],
      ["a#b.png", "a%23b.png"],
    ]) {
      const path = `W/${name}`;
      const content = `![그림](${url})`;
      const el = document.createElement("div");
      el.innerHTML = renderMarkdown(content, { resolver: resolver([NOTE, path]), docPath: NOTE }).html;
      expect(src(el), name).toBe(path);
      expect(linkedAttachments({ path: NOTE, content }, new LinkIndex([NOTE, path])), name).toEqual([path]);
      const use = new AttachmentUse([path, NOTE]);
      use.add(content);
      expect(use.has(path), name).toBe(true);
    }
  });
});
