import { describe, expect, it } from "vitest";
import { LinkIndex, linkedAttachments, nodeExportPaths } from "../src/index.js";

const files: Record<string, string> = {
  "업무.md": "# 업무",
  "업무/과제.md": "![[도면.png]] [계약](../업무/첨부/계약%201.pdf) ![상대](첨부/그림.png) [[회의]] [밖](https://example.com/첨부/웹.png)",
  "업무/과제/하위.md":
    '---\nsources:\n  - \'[[첨부/원본.pdf#p3]]\'\n---\n```keyring-widget\n{"widget":"keyring/excalidraw@1","state":{"file":"업무/첨부/그림판.excalidraw"}}\n```\n',
  "업무/과제/붙임.txt": "x",
  "업무/과제2.md": "![[안 담김.png]]",
  "업무/회의.md": "![[회의 사진.png]]",
  "업무/첨부/도면.png": "",
  "업무/첨부/계약 1.pdf": "",
  "업무/첨부/그림.png": "",
  "업무/첨부/원본.pdf": "",
  "업무/첨부/그림판.excalidraw": "",
  "업무/첨부/안 담김.png": "",
  "업무/첨부/회의 사진.png": "",
  "업무/첨부/웹.png": "",
  "keyring-settings.md": "설정",
};
const read = async (p: string) => files[p] ?? null;

describe("nodeExportPaths", () => {
  it("노트·하위·노드 안 첨부와, 그 노트들이 가리키는 노드 밖 첨부를 담는다. 링크한 다른 노트는 담지 않는다", async () => {
    expect(await nodeExportPaths("업무/과제", Object.keys(files), read)).toEqual(
      [
        "업무/과제.md",
        "업무/과제/하위.md",
        "업무/과제/붙임.txt",
        "업무/첨부/도면.png",
        "업무/첨부/계약 1.pdf",
        "업무/첨부/그림.png",
        "업무/첨부/원본.pdf",
        "업무/첨부/그림판.excalidraw",
      ].sort(),
    );
  });

  it("없는 노드와 공통 설정 파일은 빈 목록", async () => {
    expect(await nodeExportPaths("업무/없음", Object.keys(files), read)).toEqual([]);
    expect(await nodeExportPaths("keyring-settings", Object.keys(files), read)).toEqual([]);
  });

  it("목록에 없는(읽을 수 없는) 첨부는 가리켜도 담지 않고, 볼트 경로로 쓸 수 없는 이름은 뺀다", async () => {
    const visible = [...Object.keys(files).filter((p) => p !== "업무/첨부/도면.png"), "업무/과제/..\\..\\밖.txt", "업무/과제/../../밖.txt"];
    const out = await nodeExportPaths("업무/과제", visible, read);
    expect(out).not.toContain("업무/첨부/도면.png");
    expect(out.filter((p) => p.includes("밖"))).toEqual([]);
  });
});

describe("linkedAttachments", () => {
  const index = new LinkIndex(["w/a.png", "w/sub/b.png", "w/n.md", "root.png"]);
  const of = (content: string, path = "w/sub/n.md") => linkedAttachments({ path, content }, index);

  it("상대 경로는 노트 위치에서 풀고 볼트 밖으로 나가는 것은 무시한다", () => {
    expect(of("![x](../a.png) ![y](b.png)")).toEqual(["w/a.png", "w/sub/b.png"]);
    expect(of("![x](<../a.png>) ![y](../../root.png)")).toEqual(["w/a.png", "root.png"]);
    expect(of("![x](../../../root.png)")).toEqual([]);
    expect(of("![x](%E0%A4%A.png)")).toEqual([]);
  });

  it.each([
    ["표 안의 이스케이프한 세로줄", "| ![[a(1).png\\|300]] |"],
    ["주소 안의 괄호", "![](../a(1).png)"],
    ["이스케이프한 괄호", "![](../a\\(1\\).png)"],
    ["참조 정의", "![그림][1]\n\n[1]: ../a(1).png 'x'"],
    ["HTML 속성", "<img width=3 src='../a(1).png'>"],
    ["HTML 엔티티", '<img src="../a&#40;1).png">'],
    ["프런트매터의 파일 이름", "---\ncover: a(1).png\n---\n"],
    ["프런트매터의 위키링크", '---\ncover: "[[a(1).png]]"\n---\n'],
    ["프런트매터의 상대 경로", "---\nimages:\n  - ../a(1).png\n---\n"],
    ["닫힌 코드 블록 뒤", "````\n```\n````\n![[a(1).png]]"],
  ])("%s", (_name, content) => {
    expect(linkedAttachments({ path: "w/sub/n.md", content }, new LinkIndex(["w/a(1).png", "w/b.png"]))).toEqual(["w/a(1).png"]);
  });

  it("이름만 글에 나온 파일과 밖의 주소는 가리킨 것이 아니다", () => {
    expect(of("a.png 를 보라. [x](https://e.com/a.png)")).toEqual([]);
    expect(of("---\nurl: https://e.com/a.png\nnote: 파일은 다음에 올린다. a.png 아님\n---\n")).toEqual([]);
  });

  it("코드와 주석 안의 링크, 노트 링크는 세지 않는다", () => {
    expect(of("`![[a.png]]` `![x](../a.png)` %% ![[a.png]] %%\n```\n![[a.png]]\n![x](../a.png)\n```\n[[n]]")).toEqual([]);
  });
});
