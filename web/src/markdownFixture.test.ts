// @vitest-environment jsdom
import { beforeAll, expect, it } from "vitest";
import source from "./fixtures/markdown.md?raw";
import { setLanguage } from "./i18n";
import { LinkResolver, renderInlineMarkdown, renderMarkdown } from "./markdown";

/**
 * 미리보기가 만드는 HTML 을 글자까지 견준다. 읽는 규칙(@keyring-notes/markdown)은 공유 화면도 쓰므로, 그쪽을 위한 변경이 미리보기를
 * 바꾸면 여기서 드러난다. 일부러 바꿨으면 `vitest run -u` 로 다시 뜨고 차이를 읽는다
 */
const file = (name: string) => ({ name: name.split("/").pop()!, path: name, type: "file" as const });
const resolver = new LinkResolver(["W/글.md", "W/노트.md", "W/폴더/노트.md", "W/그림.png", "W/img/a.png", "W/첨부.pdf"].map(file));

beforeAll(() => setLanguage("ko"));

it("본보기 노트의 미리보기가 그대로다", async () => {
  const ctx = { resolver, docPath: "W/글.md" };
  const shown = renderMarkdown(source, ctx);
  const parts = [
    shown.html,
    renderMarkdown(source, { ...ctx, hideFrontmatter: true, docId: "e1", lineBase: 40, tocSource: "# 다른 제목\n\n## 둘\n" }).html,
    renderInlineMarkdown("칸 **안** [[노트#제목|별칭]] ![[그림.png|40]] $x$ [상대](노트.md)", ctx),
    JSON.stringify({ widgets: shown.widgets, keyringWidgets: shown.keyringWidgets }, null, 1),
  ];
  await expect(parts.join("\n\n<!-- ──── -->\n\n") + "\n").toMatchFileSnapshot("fixtures/markdown.html.txt");
});
