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

  it("상대 경로는 노트 위치에서 푼다. 볼트 위로 넘친 .. 는 미리보기처럼 무시하고, 목록에 없는 것은 나오지 않는다", () => {
    expect(of("![x](../a.png) ![y](b.png)")).toEqual(["w/a.png", "w/sub/b.png"]);
    expect(of("![x](<../a.png>) ![y](../../root.png)")).toEqual(["w/a.png", "root.png"]);
    expect(of("![x](../../../../root.png)")).toEqual(["root.png"]);
    expect(of("![x](../../../../etc/passwd) ![](/etc/passwd) ![[../../../etc/passwd]] ![x](../../../../w/none.png)")).toEqual([]);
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

  it.each([
    ["대괄호가 든 위키링크", "![[그림[1].png]]", "w/첨부/그림[1].png"],
    ["대괄호로 끝나는 이름과 별칭", "![[a[1]|별칭]]", "w/첨부/a[1]"],
    ["대괄호로 시작하는 이름", "![[[1] a.png]]", "w/첨부/[1] a.png"],
    ["#", "![](첨부/그림#1.png)", "w/첨부/그림#1.png"],
    ["?", "![](첨부/정말?.png) ", "w/첨부/정말?.png"],
    ["? 가 든 링크의 제목 자리", "[x](첨부/정말?.pdf#3쪽)", "w/첨부/정말?.pdf"],
    ["풀지 않는 퍼센트 인코딩", "![](첨부/a%231.png)", "w/첨부/a%231.png"],
    ["겹친 괄호", "![](첨부/a((x)).png)", "w/첨부/a((x)).png"],
    ["볼트 위로 넘친 ..", "![](../../../../w/첨부/a.png)", "w/첨부/a.png"],
    ["빈칸으로 시작하는 이름", "![](<첨부/ a.png>)", "w/첨부/ a.png"],
    ["전각 빈칸", "![](첨부/가\u3000나.png)", "w/첨부/가\u3000나.png"],
  ])("미리보기에 보이는 이름은 담는다: %s", (_name, content, path) => {
    expect(linkedAttachments({ path: "w/n.md", content }, new LinkIndex([path, "w/n.md"]))).toEqual([path]);
  });

  it("/ 로 시작하는 주소는 노트의 폴더와 볼트의 뿌리를 다 본다", () => {
    const found = linkedAttachments({ path: "w/sub/n.md", content: "![](/첨부/a.png)" }, new LinkIndex(["w/sub/첨부/a.png", "첨부/a.png", "w/첨부/a.png"]));
    expect(found.sort()).toEqual(["w/sub/첨부/a.png", "첨부/a.png"]);
  });

  it("이름만 글에 나온 파일과 밖의 주소는 가리킨 것이 아니다", () => {
    expect(of("a.png 를 보라. [x](https://e.com/a.png)")).toEqual([]);
    expect(of("---\nurl: https://e.com/a.png\nnote: 파일은 다음에 올린다. a.png 아님\n---\n")).toEqual([]);
  });

  it("노트 링크는 세지 않는다", () => {
    expect(of("[[n]] [x](n.md) [y](../n.md)")).toEqual([]);
  });

  it.each([
    ["줄 안 코드", "`![[a.png]]`"],
    ["코드 블록", "```\n![](../a.png)\n```"],
    ["주석", "%% ![[a.png]] %%"],
    ["목록 안 펜스 뒤", "- ```\n  x\n  ```\n\n![[a.png]]"],
    ["줄 첫머리의 한 줄 코드 뒤", "```npm i```\n\n![[a.png]]"],
    ["펜스 안의 ```js 뒤", "```\n```js\n```\n\n![[a.png]]"],
    ["목록 안 펜스 속의 %% 뒤", "- ```bat\n  for %%i in (*) do x\n  ```\n\n![[a.png]]"],
    ["줄 안 코드의 [[ 뒤", "`[[` 로 열고 `|` 로 가른다 ![[a.png]]"],
    ["줄 안 코드의 ]( 뒤", "`](`![](../a.png)"],
    ["줄 안 코드의 ](< 뒤", "`](<` 다음 ![](../a.png) 과 `>`"],
    ["닫지 않은 따옴표 뒤", '`a href="` 다음 <img src="../a.png">'],
    ["주소 앞의 줄바꿈", "![](\n../a.png)"],
    ["인용 안의 참조 정의", "> ![그림][1]\n>\n> [1]: <../a.png>"],
  ])("코드와 주석 안도 보고, 거기 적은 여는 괄호가 뒤의 첨부를 삼키지 않는다: %s", (_name, content) => {
    expect(of(content)).toEqual(["w/a.png"]);
  });

  it.each([
    ["블록", "%s"],
    ["한 줄 코드 뒤", "```npm i```\n\n%s"],
    ["목록 안", "- 그림\n\n  %s"],
  ])("위젯의 데이터 파일: %s", (_name, around) => {
    const block = '```keyring-widget\n{"widget":"keyring/excalidraw@1","state":{"file":"w/그림 \\"판\\".json"}}\n```';
    const widget = new LinkIndex(['w/그림 "판".json']);
    expect(linkedAttachments({ path: "w/sub/n.md", content: around.replace("%s", () => block) }, widget)).toEqual(['w/그림 "판".json']);
  });

  it("상대 주소는 정규화만 다른 이름도 찾는다. 주는 것은 목록에 있는 그대로의 이름이다", () => {
    const [nfc, nfd] = [(s: string) => s.normalize("NFC"), (s: string) => s.normalize("NFD")];
    const find = (url: string, paths: string[]) => linkedAttachments({ path: "w/n.md", content: `![](${url})` }, new LinkIndex(paths));
    expect(find(nfc("첨부/사진.png"), [nfd("w/첨부/사진.png")])).toEqual([nfd("w/첨부/사진.png")]);
    expect(find(encodeURI(nfd("첨부/사진.png")), [nfc("w/첨부/사진.png")])).toEqual([nfc("w/첨부/사진.png")]);
    expect(find(nfc("첨부/사진.png"), [nfd("w/첨부/다른 사진.png")])).toEqual([]);
  });
});

/** 200KB 한 줄. 길이의 제곱이면 수 초~수십 초, 선형이면 수십 ms 다 — 느린 기계에서도 갈리게 넉넉히 잡는다 */
describe("linkedAttachments: 되풀이되는 여는 괄호가 많은 줄도 바로 끝난다", () => {
  const index = new LinkIndex(["w/a.png"]);
  const unclosed = [
    "](<",
    "]( <",
    "](",
    "](x](a)",
    "](a(",
    "](a()",
    "](a(b(",
    `${"](a".repeat(32)}${")".repeat(32)}`,
    `${"](a".repeat(40)}${")".repeat(40)}`,
    "](<\\",
    "]:",
    "]: ",
    "]:<",
    "]: <",
    "[[",
    "[[[[a]]",
    "[[a] ",
    "[[a[1] ]",
    ' src="',
    " src='",
    " src = ",
    '"file":"',
    '"file" ',
    '"file":"\t"',
    '"file":"\\q"',
    "`",
    "- ```\n",
    "%%",
  ];
  it.each(unclosed)("%j", (unit) => {
    for (const [before, after] of [
      ["", ""],
      ["](<", ">)"],
      ['"file":"', '"'],
    ]) {
      const content = before + unit.repeat(Math.floor(200_000 / unit.length)) + after + "\n![[a.png]]";
      const t = performance.now();
      expect(linkedAttachments({ path: "w/n.md", content }, index)).toContain("w/a.png");
      expect(performance.now() - t).toBeLessThan(1500);
    }
  });

  it("수 MB 짜리 값에도 던지지 않는다", () => {
    expect(linkedAttachments({ path: "w/n.md", content: `"file":"${"x".repeat(9_000_000)}" ![[a.png]]` }, index)).toEqual(["w/a.png"]);
  });
});
