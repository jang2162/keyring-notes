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

  it("코드와 주석 안의 링크, 노트 링크는 세지 않는다", () => {
    expect(of("`![[a.png]]` `![x](../a.png)` %% ![[a.png]] %%\n```\n![[a.png]]\n![x](../a.png)\n```\n[[n]]")).toEqual([]);
  });
});
