import { describe, expect, it } from "vitest";
import {
  applyDocEdits,
  blockRange,
  SECTION_ACTIONS,
  parseDocEdits,
  section,
  shiftForStamp,
  stampEdited,
  type DocEdit,
  type KeyedError,
  type SectionAction,
} from "../src/index.js";

const run = (content: string, ...edits: DocEdit[]) => applyDocEdits(content, edits, { path: "a.md" });
const part = (heading: string, action: SectionAction, content?: string): DocEdit => ({ heading, action, ...(content === undefined ? {} : { content }) });

function failure(fn: () => unknown): { code: string; params: Record<string, unknown> } {
  try {
    fn();
  } catch (e) {
    return { code: (e as KeyedError).code, params: (e as KeyedError).params };
  }
  throw new Error("오류가 나야 한다");
}

const DOC = "# 책\n머리말\n\n## 배경\n배경 글\n\n### 세부\n- 하나\n- 둘\n\n## 전망\n전망 글\n";

describe("글 바꾸기", () => {
  it("한 번 나온 글만 바꾸고 바뀐 줄을 알린다", () => {
    const r = run(DOC, { oldText: "배경 글\n", newText: "새 글\n둘째 줄\n" });
    expect(r.content).toBe(DOC.replace("배경 글\n", "새 글\n둘째 줄\n"));
    expect(r.changed).toEqual([{ startLine: 5, endLine: 6 }]);
  });

  it("없으면 없다고, 여러 번이면 나온 줄 번호들을 알리고 거부한다", () => {
    expect(failure(() => run(DOC, { oldText: "없는 글", newText: "" }))).toEqual({ code: "edit_text_missing", params: { path: "a.md", n: 1 } });
    expect(failure(() => run(DOC, { oldText: " 글", newText: "" }))).toEqual({ code: "edit_text_multiple", params: { path: "a.md", n: 1, lines: "5, 12" } });
    // 겹쳐 나온 것도 두 번이다
    expect(failure(() => run("aaa", { oldText: "aa", newText: "b" })).code).toBe("edit_text_multiple");
    expect(failure(() => run("a", { oldText: "", newText: "b" })).code).toBe("edit_text_empty");
  });

  it("나온 곳이 많으면 20곳까지만 적는다", () => {
    const { params } = failure(() => run("x\n".repeat(100), { oldText: "x", newText: "" }));
    expect(String(params.lines).split(", ")).toEqual([...Array.from({ length: 20 }, (_, i) => String(i + 1)), "…"]);
  });

  it("바꿀 글의 $ 는 글자 그대로다", () => {
    expect(run("값", { oldText: "값", newText: "$& $1" }).content).toBe("$& $1");
  });

  it("전부 지우면 빈 문서가 된다", () => {
    expect(run("하나뿐", { oldText: "하나뿐", newText: "" })).toEqual({ content: "", changed: [{ startLine: 1, endLine: 1 }] });
    expect(run("# 하나\n글\n", part("하나", "delete"))).toEqual({ content: "", changed: [{ startLine: 1, endLine: 1 }] });
  });
});

describe("섹션 고치기", () => {
  it("replace 는 read_section 이 준 범위(하위 제목 포함)를 바꾼다. 받은 글을 그대로 돌려주면 그대로다", () => {
    for (const heading of ["책", "배경", "책 > 배경 > 세부", "전망"]) {
      for (const doc of [DOC, DOC.trimEnd(), DOC.replace(/\n/g, "\r\n")]) {
        expect(run(doc, part(heading, "replace", section(doc, { heading }).content)).content).toBe(doc);
      }
    }
    const r = run(DOC, part("배경", "replace", "## 배경\n새 글\n"));
    expect(r.content).toBe("# 책\n머리말\n\n## 배경\n새 글\n\n## 전망\n전망 글\n");
  });

  it("replace 의 글이 줄바꿈으로 끝나지 않아도 다음 제목·문서 끝과의 사이가 남는다", () => {
    expect(run(DOC, part("배경", "replace", "## 배경\n새 글")).content).toBe("# 책\n머리말\n\n## 배경\n새 글\n\n## 전망\n전망 글\n");
    expect(run(DOC, part("전망", "replace", "## 전망\n끝")).content.endsWith("\n\n## 전망\n끝\n")).toBe(true);
  });

  it("append 는 하위 제목까지 포함한 섹션의 마지막 글 줄 뒤, 끝 줄바꿈이 있든 없든 같다", () => {
    for (const add of ["- 셋", "- 셋\n"]) {
      const r = run(DOC, part("배경", "append", add));
      expect(r.content).toBe(DOC.replace("- 둘\n", "- 둘\n- 셋\n"));
      expect(r.changed).toEqual([{ startLine: 10, endLine: 10 }]);
    }
  });

  it("insert_before·insert_after 는 섹션 전체의 앞뒤", () => {
    expect(run(DOC, part("배경", "insert_before", "## 앞\n글\n\n")).content).toBe(DOC.replace("## 배경", "## 앞\n글\n\n## 배경"));
    const r = run(DOC, part("배경", "insert_after", "## 뒤\n글\n\n"));
    expect(r.content).toBe(DOC.replace("## 전망", "## 뒤\n글\n\n## 전망"));
    expect(r.changed).toEqual([{ startLine: 11, endLine: 13 }]);
  });

  it("섹션의 마지막이 파일 끝이어도 된다(끝 줄바꿈이 있든 없든)", () => {
    expect(run("## A\n글\n", part("A", "append", "더")).content).toBe("## A\n글\n더\n");
    expect(run("## A\n글", part("A", "append", "더")).content).toBe("## A\n글\n더");
    expect(run("## A\n글\n", part("A", "insert_after", "## B")).content).toBe("## A\n글\n## B\n");
    const r = run("## A\n글", part("A", "insert_after", "## B"));
    expect(r).toEqual({ content: "## A\n글\n## B", changed: [{ startLine: 3, endLine: 3 }] });
    expect(run("# T\n\n## A\n글", part("A", "delete")).content).toBe("# T\n\n");
    expect(run("## A", part("A", "append", "글")).content).toBe("## A\n글");
  });

  it("delete 는 하위 제목까지 지우고 그 자리에 온 줄을 알린다", () => {
    const r = run(DOC, part("배경", "delete"));
    expect(r.content).toBe("# 책\n머리말\n\n## 전망\n전망 글\n");
    expect(r.changed).toEqual([{ startLine: 4, endLine: 4 }]);
  });

  it("같은 제목이 둘이면 거부하고 줄 번호와 제목 경로를 알린다. 상위 경로로 좁히면 된다", () => {
    const doc = "# 봄\n## 할 일\na\n# 가을\n## 할 일\nb\n";
    expect(failure(() => run(doc, part("할 일", "delete")))).toEqual({
      code: "edit_target_multiple",
      params: { path: "a.md", n: 1, heading: "할 일", places: "2 (봄 > 할 일), 5 (가을 > 할 일)" },
    });
    expect(run(doc, part("가을 > 할 일", "append", "c")).content).toBe(`${doc}c\n`);
    // read_section 은 첫 번째를 고른다
    expect(section(doc, { heading: "할 일" }).content).toBe("## 할 일\na");
    // 같은 부모 아래 같은 제목이 둘이면 경로로도 좁혀지지 않는다
    expect(failure(() => run("# A\n## B\n1\n## B\n2\n", part("A > B", "delete"))).params.places).toBe("2 (A > B), 4 (A > B)");
  });

  it("코드 블록 안의 # 은 제목이 아니다: 후보로 세지 않고, 섹션을 끊지도 않는다", () => {
    const doc = "## 설치\n```sh\n# 설치\n## 전망\n```\n뒤 글\n\n## 전망\n글\n";
    expect(run(doc, part("설치", "append", "더")).content).toBe(doc.replace("뒤 글\n", "뒤 글\n더\n"));
    expect(run(doc, part("전망", "delete")).content).toBe("## 설치\n```sh\n# 설치\n## 전망\n```\n뒤 글\n\n");
    expect(failure(() => run("```\n# 없음\n```\n", part("없음", "delete"))).code).toBe("edit_target_missing");
  });

  it("블록 ID: 문단·목록 항목, ID 만 있는 줄", () => {
    const doc = "문단 ^p1\n\n- 하나 ^l1\n- 둘\n\n| a |\n| - |\n\n^t1\n\n끝\n";
    expect(run(doc, part("^p1", "replace", "새 문단 ^p1")).content).toBe(doc.replace("문단 ^p1", "새 문단 ^p1"));
    expect(run(doc, part("^l1", "insert_after", "- 하나 반")).content).toBe(doc.replace("- 둘", "- 하나 반\n- 둘"));
    expect(run(doc, part("^t1", "append", "| 1 |")).content).toBe(doc.replace("| - |\n", "| - |\n| 1 |\n"));
    // ID 줄이 다른 블록의 것이 되지 않는다: 뒤에 넣을 때는 ID 줄 뒤, 지울 때는 함께
    expect(run(doc, part("^t1", "insert_after", "\n새 글")).content).toBe(doc.replace("^t1\n", "^t1\n\n새 글\n"));
    expect(run(doc, part("^t1", "delete")).content).toBe("문단 ^p1\n\n- 하나 ^l1\n- 둘\n\n\n끝\n");
    expect(failure(() => run(doc, part("^없음", "delete"))).code).toBe("edit_target_missing");
    expect(failure(() => run("a ^x\n\nb ^x\n", part("^x", "delete"))).params.places).toBe("1, 3");
  });

  it("delete 가 아니면 content 가 있어야 한다", () => {
    for (const a of ["replace", "append", "insert_before", "insert_after"] as const) {
      expect(failure(() => run(DOC, part("배경", a))).code).toBe("edit_content_required");
      expect(failure(() => run(DOC, part("배경", a, ""))).code).toBe("edit_content_required");
    }
  });
});

const withoutEol = (s: string) => s.replace(/\r\n/g, "\n");

/** `^x` 편집 넷: 지우기·바꾸기·앞뒤에 넣기 */
const around = (doc: string) => ({
  replace: run(doc, part("^x", "replace", "새 글 ^x")).content,
  delete: run(doc, part("^x", "delete")).content,
  before: run(doc, part("^x", "insert_before", "앞 글")).content,
  after: run(doc, part("^x", "insert_after", "뒤 글")).content,
});

describe("블록 ID 편집은 그 블록만 건드린다", () => {
  const FM = "---\ntitle: 계획\ntags: [중요]\nsources: [a]\n---\n";

  it("`...` 로 닫은 프런트매터 바로 아래의 문단", () => {
    const fm = "---\ntitle: 계획\n...\n";
    expect(around(`${fm}문단 ^x\n`)).toEqual({ replace: `${fm}새 글 ^x\n`, delete: fm, before: `${fm}앞 글\n문단 ^x\n`, after: `${fm}문단 ^x\n뒤 글\n` });
  });

  it("프런트매터 바로 아래의 문단", () => {
    for (const bom of ["", "\uFEFF"]) {
      expect(around(`${bom}${FM}문단 ^x\n\n끝\n`)).toEqual({
        replace: `${bom}${FM}새 글 ^x\n\n끝\n`,
        delete: `${bom}${FM}\n끝\n`,
        before: `${bom}${FM}앞 글\n문단 ^x\n\n끝\n`,
        after: `${bom}${FM}문단 ^x\n뒤 글\n\n끝\n`,
      });
    }
  });

  it("제목 바로 아래의 문단, 바로 아래에 제목이 오는 문단", () => {
    const top = "# T\n## 할 일\n";
    expect(around(`${top}첫 줄\n문단 ^x\n## 다음\n글\n`)).toEqual({
      replace: `${top}새 글 ^x\n## 다음\n글\n`,
      delete: `${top}## 다음\n글\n`,
      before: `${top}앞 글\n첫 줄\n문단 ^x\n## 다음\n글\n`,
      after: `${top}첫 줄\n문단 ^x\n뒤 글\n## 다음\n글\n`,
    });
  });

  it("목록 항목: 이어진 줄의 ID 도, 첫 줄의 ID 도 그 항목만(이어진 줄까지)", () => {
    for (const item of ["- 둘\n  이어짐 ^x\n", "- 둘 ^x\n  이어짐\n"]) {
      expect(around(`- 하나\n${item}- 셋\n`)).toEqual({
        replace: "- 하나\n새 글 ^x\n- 셋\n",
        delete: "- 하나\n- 셋\n",
        before: `- 하나\n앞 글\n${item}- 셋\n`,
        after: `- 하나\n${item}뒤 글\n- 셋\n`,
      });
    }
    // 할 일, 번호, 딸린 것이 있는 이웃 항목, 문서 끝
    expect(around("- [ ] 예약 ^x\n- [ ] 결제\n").delete).toBe("- [ ] 결제\n");
    expect(around("1. 하나\n   - 안\n   ```\n   코드\n   ```\n2. 둘 ^x\n3. 셋\n").delete).toBe("1. 하나\n   - 안\n   ```\n   코드\n   ```\n3. 셋\n");
    expect(around("글\n\n- 하나\n\n- 둘 ^x").delete).toBe("글\n\n- 하나\n\n");
  });

  it("`^id` 만 있는 줄은 앞 블록 전체: 표·인용·콜아웃·목록·문단·코드 블록(빈 줄이 들어도)", () => {
    const blocks = [
      "| a |\n| - |\n| 1 |\n",
      "> 하나\n> 둘\n",
      "> [!todo] 이번 주\n> - [ ] 예약\n>\n> 글\n",
      "- 하나\n  이어짐\n- 둘\n  - 셋\n",
      "- 하나\n  ```\n  a\n  ```\n- 둘\n",
      "1. 하나\n2. 둘\n",
      "문단\n둘째 줄\n",
      "```js\na\n\n# 제목 아님\n\nb ^x\n```\n",
      "~~~\n```\n\n~~~\n",
    ];
    for (const b of blocks) {
      for (const [gap, above] of ["", "\n"].flatMap((g) => ["글\n\n", "## 제목\n", FM, ""].map((a) => [g, a]))) {
        const doc = `${above}${b}${gap}^x\n\n끝\n`;
        const r = around(doc);
        expect(r.delete, doc).toBe(`${above}\n끝\n`);
        expect(r.replace, doc).toBe(`${above}새 글 ^x\n${gap}^x\n\n끝\n`);
        expect(r.before, doc).toBe(`${above}앞 글\n${doc.slice(above.length)}`);
        expect(r.after, doc).toBe(doc.replace("^x\n\n끝", "^x\n뒤 글\n\n끝"));
      }
    }
  });

  it("위에 닫힌 코드·수식·HTML·주석·콜아웃이 있어도 떨어져 있으면 된다", () => {
    for (const above of [
      "```js\na\n\n$$\n```\n\n",
      "$$\na\n\nb\n$$\n\n",
      "$$ a $$\n\n",
      "<details>\n\n글\n\n</details>\n\n",
      "<!-- 주석\n\n-->\n\n",
      "%% 주석\n\n$$\n%%\n\n",
      "> [!note] 콜아웃\n> ```\n> a\n> ```\n\n",
      "- 하나\n  - 둘\n    ```\n    a\n    ```\n\n",
      "- 하나\n  $$\n  a\n  $$\n\n",
      "[^1]: 각주\n\n",
      "| a |\n| - |\n\n",
    ]) {
      expect(around(`${above}문단 ^x\n\n$$\na\n$$\n`).delete, above).toBe(`${above}\n$$\na\n$$\n`);
      expect(around(`${above}| a |\n| - |\n\n^x\n`).delete, above).toBe(above);
    }
  });

  it("범위가 분명하지 않으면 다섯 동작 모두 거부하고 줄 범위를 알린다", () => {
    const unclear = [
      // 콜아웃과 인용 안
      "> [!todo] 이번 주\n> - [ ] 예약 ^x\n> - [ ] 결제\n> - [ ] 보고서",
      "> 첫 문단\n>\n> 둘째 ^x",
      "> 인용 ^x",
      "> 인용\n글\n> 인용 ^x",
      "> 인용\n글\n\n^x",
      // 수식
      "다음과 같다 ^x\n$$\nE = mc^2\n$$",
      "$$\na\n$$\n문단 ^x",
      "$$\na\n$$\n\n^x",
      "$$\na\n\nb\n$$\n\n^x",
      "$$\na\n\n문단 ^x\n\nb\n$$",
      "- $$\n  a\n\n문단 ^x\n\n$$",
      "- 정의 ^x\n$$\na = b\n$$",
      "- 정의 ^x\n$$\na\n\nb\n$$",
      "글 $$ a\nb ^x",
      // 각주·링크 정의
      "[^1]: 하나 ^x\n[^2]: 둘",
      "문단 ^x\n[^1]: 각주",
      "- 정의 ^x\n[^1]: 각주",
      "[이름]: /u\n문단 ^x",
      "[여러\n줄]: /u\n문단 ^x",
      // HTML 과 주석
      "문단 ^x\n<details>\n글\n</details>",
      "- 정의 ^x\n<div>글</div>",
      "<div>글</div>\n\n^x",
      "<div>\n## 제목\n문단 ^x\n</div>",
      "<pre>\n\n문단 ^x\n\n</pre>",
      "<!-- 여기부터\n\n문단 ^x\n\n-->",
      "%%\n\n문단 ^x\n\n%%",
      "문단 %% 여기부터\n둘째 ^x\n\n끝 %% 글",
      // `^id` 줄을 들여 쓰거나 글과 붙임
      "- 하나\n- 둘\n\n  ^x\n- 셋",
      "문단\n\n  ^x",
      "문단\n\n^x\n뒤 글",
      // 종류가 다른 줄이 빈 줄 없이 붙음
      "| a | b |\n2) 둘\n  이어짐\n   1. 깊이\n\n\n^x\n1. 하나",
      "* 별\n***\n글\n2) 둘\n2) 둘\n   1. 깊이\n\n^x",
      "|---|---|\n2) 둘\n   1. 깊이\n글\n\n\n^x\n***",
      "할 일:\n- 하나\n- 둘\n\n^x",
      "- 앞\n* 하나\n* 둘\n\n^x",
      "- 하나\n## 제목\n- 둘\n글\n* 셋 ^x",
      "문단 ^x\n> 인용",
      "문단 ^x\n| a |\n| - |",
      "a | b\n--- | ---\n1 | 2 ^x",
      "| a |\n| b | c |\n| - | - |\n\n^x",
      "| a |\n| - | - |\n\n^x",
      "문단 ^x\n***",
      "***\n문단 ^x",
      "제목 ^x\n---",
      "제목 ^x\n===",
      "문단 ^x\n```\n코드\n```",
      "```\n코드\n```\n문단 ^x",
      "문단\n```\n코드\n```\n\n^x",
      // 제목, 딸린 것이 있는 항목, 안쪽 항목, 빈 줄로 나뉜 목록의 일부
      "## 할 일 ^x\n글",
      "## 할 일\n\n^x",
      "- 하나 ^x\n  - 중첩",
      "- 하나 ^x\n  ```\n  코드\n  ```",
      "- 하나 ^x\n\n  둘째 문단",
      "- 하나\n  - 중첩 ^x",
      "- 하나\n\n- 둘\n\n^x",
      "- 하나\n  ```\n  a\n\n  b\n  ```\n- 둘\n\n^x",
      "    코드 ^x",
      // 목록처럼 보이지만 탭·표·수식 때문에 다른 블록이 섞인 것
      "1.\t첫째 일\n   - 하위 하나\n\n^x",
      "-\t설치\n  ```\n  코드\n  ```\n\n^x",
      "- 이름 | 값\n  --- | ---\n  a | 1\n- 둘\n\n^x",
      "- 식\n  $$\n- a\nb $$\n글\n\n^x",
      "- a |\n  :-:\n- 항목\n\n^x",
      "- a |\n  ---\n- 항목\n\n^x",
      // 빈 항목의 `-` 는 표의 구분 줄과 가리지 않고 거부한다
      "- 하나\n-\n- 둘\n\n^x",
      // 전각 공백을 앞에 붙인 펜스는 글이다: 코드를 열지도 닫지도 않는다
      "\u3000```\n\n```\n\n글 ^x",
      "<!--\n```\n-->\n\n```\n\n\u3000```\n\n글 ^x",
      // 홀로 있는 CR 은 미리보기에서 줄바꿈이다
      "글\r- 둘 ^x",
    ];
    for (const body of unclear) {
      for (const doc of [body, `${FM}${body}\n`, `## 앞\n\n글\n\n${body}\n\n끝\n`, `글\n\n${body}\n`.replace(/\n/g, "\r\n")]) {
        const r = blockRange(doc, "x");
        // 주석·HTML 처럼 읽기에서도 보이는 것은 범위가 있다. 어느 쪽이든 고치지 않는다
        const lines = r && (r.start === r.end ? `${r.start}` : `${r.start}-${r.end}`);
        for (const action of SECTION_ACTIONS) {
          const { code, params } = failure(() => run(doc, part("^x", action, action === "delete" ? undefined : "새 글")));
          expect(code, `${action} ${JSON.stringify(doc)}`).toBe("edit_block_unclear");
          expect(params).toEqual({ path: "a.md", n: 1, heading: "^x", lines });
        }
      }
    }
    // 글 바꾸기와 제목 섹션은 그대로 된다
    expect(run("> - [ ] 예약 ^x\n> - [ ] 결제\n", { oldText: "> - [ ] 예약 ^x\n", newText: "" }).content).toBe("> - [ ] 결제\n");
    expect(run("## 할 일 ^x\n$$\na\n$$\n", part("할 일 ^x", "append", "글")).content).toBe("## 할 일 ^x\n$$\na\n$$\n글\n");
  });

  // 제곱으로 느려지면 이 길이에서 10초쯤 걸린다. 제한은 바쁜 기계에서 걸리지 않을 만큼 둔다
  it("긴 줄 하나가 편집을 멈추지 않는다", { timeout: 60_000 }, () => {
    for (const long of ["[", "$$", ">", "`", "- ", " ", "<!--", "%%", "|", "#", "[^", "\\"]) {
      for (const doc of [`${long.repeat(100_000)}\n\n글 ^x\n`, `글 ${long.repeat(100_000)} ^x\n`, `${long.repeat(100_000)} ^x\n`]) {
        const start = performance.now();
        try {
          run(doc, part("^x", "delete"));
        } catch (e) {
          expect(["edit_block_unclear", "edit_target_missing"]).toContain((e as KeyedError).code);
        }
        expect(performance.now() - start, long).toBeLessThan(5_000);
      }
    }
  });

  it("코드 블록에 append 하면 ID 줄 뒤에 넣는다: ID 가 넣은 글의 것이 되지 않는다", () => {
    const doc = "```\na\n\nb\n```\n^x\n";
    const r = run(doc, part("^x", "append", "더"));
    expect(r.content).toBe(`${doc}더\n`);
    expect(section(r.content, { heading: "^x" }).content).toBe("```\na\n\nb\n```");
  });

  it("프런트매터와 코드 블록 안의 ^id 는 블록 ID 가 아니다", () => {
    const doc = "---\ntitle: a ^x\n---\n```\n예시 ^x\n```\n\n진짜 ^x\n";
    expect(around(doc).delete).toBe("---\ntitle: a ^x\n---\n```\n예시 ^x\n```\n\n");
    expect(failure(() => run(doc.replace("진짜 ^x", "진짜"), part("^x", "delete"))).code).toBe("edit_target_missing");
  });

  it("무작위 문서: 편집한 범위 밖은 글자까지 그대로이고 프런트매터·제목·코드 블록이 남는다", () => {
    let seed = 20261220;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const common = ["글", "글 ^x", "", "", "", "## 제목", "# 큰 제목", "- 항목", "- 항목 ^x", "  이어짐", "  이어짐 ^x"];
    const pieces = [...common, ...common, "> 인용", "> 인용 ^x", "---", "***", "$$", "[^1]: 각주", "<div>", "%%", "  ^x"];
    const blocks = ["```\n코드\n\n# 코드 ^x\n```", "  ~~~\n  코드\n\n  ~~~", "| a |\n| - |\n| 1 |", "^x"];
    /** 코드 블록의 원문들 */
    const code = (doc: string) => doc.match(/^ *(```|~~~)\r?\n[^]*?^ *\1/gm) ?? [];
    const titles = (doc: string) => withoutEol(doc).match(/^#.*$/gm) ?? [];
    let tried = 0;
    for (let k = 0; k < 20_000; k++) {
      const body = Array.from({ length: 1 + rnd(8) }, () => (rnd(5) ? pieces[rnd(pieces.length)] : blocks[rnd(blocks.length)])).join("\n");
      const fm = rnd(2) ? FM : "";
      let doc = fm + body + (rnd(2) ? "\n" : "");
      if (!fm && doc.startsWith("---")) continue;
      if (rnd(2)) doc = doc.replace(/\n/g, "\r\n");
      const r = blockRange(doc, "x");
      if (!r) continue;
      let out: ReturnType<typeof around>;
      try {
        out = around(doc);
      } catch (e) {
        expect(["edit_target_multiple", "edit_block_unclear"]).toContain((e as KeyedError).code);
        continue;
      }
      tried++;
      const lines = doc.split("\n");
      const head = lines.slice(0, r.start - 1).join("\n");
      const rest = lines.slice(r.end).join("\n");
      const block = lines.slice(r.start - 1, r.end).join("\n");
      const why = JSON.stringify(doc);
      // 넣기: 넣은 줄만 빼면 원래 문서다(끝 줄바꿈이 없던 문서의 끝은 빼고)
      const without = (after: string, line: string) =>
        after
          .split("\n")
          .filter((l) => l.replace(/\r$/, "") !== line)
          .join("\n")
          .replace(/\r?\n$|\r$/, "");
      expect(without(out.before, "앞 글"), why).toBe(doc.replace(/\r?\n$/, ""));
      expect(without(out.after, "뒤 글"), why).toBe(doc.replace(/\r?\n$/, ""));
      // 바꾸기: 블록 앞뒤가 그대로다
      expect(out.replace.startsWith(head) && out.replace.endsWith(rest), why).toBe(true);
      // 지우기: 블록(과 그 아래 빈 줄·ID 줄) 말고는 그대로다
      const tail = out.delete.slice(r.start > 1 ? head.length + 1 : 0);
      expect(out.delete.startsWith(head) && doc.endsWith(tail), why).toBe(true);
      expect(rest.slice(0, Math.max(0, rest.length - tail.length)).trim(), why).toMatch(/^(\^x)?$/);
      if (fm) for (const after of Object.values(out)) expect(withoutEol(after).startsWith(FM), why).toBe(true);
      // 코드 블록은 반쪽이 되지 않는다: 통째로 남거나 ID 가 가리킨 것만 통째로 빠진다
      for (const after of [out.before, out.after]) expect(code(after), why).toEqual(code(doc));
      for (const after of [out.delete, out.replace]) expect(code(after).length, why).toBe(code(doc).length - code(block).length);
      // 블록 밖의 제목 줄은 모두 남는다
      for (const after of [out.before, out.after]) expect(titles(after), why).toEqual(titles(doc));
      for (const after of [out.delete, out.replace]) expect(titles(after), why).toEqual([...titles(head), ...titles(rest)]);
    }
    expect(tried).toBeGreaterThan(1_000);
  });
});

describe("차례", () => {
  it("앞 편집의 결과 위에 적용한다: 겹치는 편집은 차례가 결과를 정한다", () => {
    const ab = { oldText: "가", newText: "나" };
    const bc = { oldText: "나", newText: "다" };
    expect(run("가", ab, bc).content).toBe("다");
    expect(failure(() => run("가", bc, ab))).toEqual({ code: "edit_text_missing", params: { path: "a.md", n: 1 } });
    // 앞 편집이 넣은 섹션을 뒤 편집이 고친다
    expect(run("# A\n", part("A", "append", "## B\n글"), part("A > B", "append", "더")).content).toBe("# A\n## B\n글\n더\n");
    // 앞 편집 때문에 둘이 되면 거부한다
    expect(failure(() => run("a\nb\n", { oldText: "b", newText: "a" }, { oldText: "a", newText: "c" }))).toMatchObject({
      code: "edit_text_multiple",
      params: { n: 2, lines: "1, 2" },
    });
  });

  it("줄 중간을 줄바꿈으로 끝나는 글로 바꾸면 밀려난 나머지 줄도 바뀐 줄이다", () => {
    expect(run("문단 ^x\n뒤\n", { oldText: "문단 ^", newText: "새\n둘\n" })).toEqual({ content: "새\n둘\nx\n뒤\n", changed: [{ startLine: 1, endLine: 3 }] });
    expect(run("a b\r\n뒤\r\n", { oldText: "a ", newText: "새\n" }).changed).toEqual([{ startLine: 1, endLine: 2 }]);
    // 줄 전체를 바꾸거나 문서 끝이면 밀려난 것이 없다
    expect(run("a\n뒤\n", { oldText: "a\n", newText: "b\n" }).changed).toEqual([{ startLine: 1, endLine: 1 }]);
    expect(run("a", { oldText: "a", newText: "b\n" }).changed).toEqual([{ startLine: 1, endLine: 1 }]);
    // 섹션을 바꾸며 생긴 끝의 빈 줄도 넣는다
    expect(run("## A\n글\n## B\n", part("A", "replace", "## A\n새\n"))).toEqual({ content: "## A\n새\n\n## B\n", changed: [{ startLine: 1, endLine: 3 }] });
  });

  it("바뀐 줄 범위는 마지막 내용 기준이다: 앞선 범위를 밀고, 겹치면 합친다", () => {
    const doc = "1\n2\n3\n4\n5\n";
    expect(run(doc, { oldText: "4", newText: "넷" }, { oldText: "1\n", newText: "하나\n하나 반\n" }).changed).toEqual([
      { startLine: 1, endLine: 2 },
      { startLine: 5, endLine: 5 },
    ]);
    expect(run(doc, { oldText: "2\n3", newText: "a\nb\nc" }, { oldText: "c\n4", newText: "d" }).changed).toEqual([{ startLine: 2, endLine: 4 }]);
    // 앞서 다른 호출로 적용한 범위(prior)도 같이 민다
    const first = applyDocEdits(doc, [{ oldText: "4", newText: "넷" }], { path: "a.md" });
    const second = applyDocEdits(first.content, [{ oldText: "1", newText: "0\n1" }], { path: "a.md", prior: first.changed });
    expect(second.changed).toEqual([
      { startLine: 1, endLine: 2 },
      { startLine: 5, endLine: 5 },
    ]);
  });
});

describe("CRLF 문서", () => {
  const crlf = DOC.replace(/\n/g, "\r\n");

  it("줄바꿈 차이를 무시하고 찾고, 넣는 글은 문서의 줄바꿈을 따른다", () => {
    for (const nl of ["\n", "\r\n"]) {
      const r = run(crlf, { oldText: `배경 글${nl}${nl}### 세부`, newText: `새 글${nl}${nl}### 세부` }, part("세부", "append", `- 셋${nl}- 넷${nl}`));
      expect(r.content).toBe(DOC.replace("배경 글", "새 글").replace("- 둘\n", "- 둘\n- 셋\n- 넷\n").replace(/\n/g, "\r\n"));
    }
    // LF 문서에 CRLF 로 온 글도 LF 로 들어간다
    expect(run(DOC, { oldText: "배경 글\r\n", newText: "a\r\nb\r\n" }).content).toBe(DOC.replace("배경 글\n", "a\nb\n"));
  });

  it("줄바꿈에서 시작하거나 끝나는 글을 바꿔도 CR 이 남거나 사라지지 않는다", () => {
    expect(run("a\r\nb\r\nc", { oldText: "\nb", newText: "" }).content).toBe("a\r\nc");
    expect(run("a\r\nb\r\nc", { oldText: "b\n", newText: "" }).content).toBe("a\r\nc");
    expect(run("a\r\nb\r\nc", { oldText: "b", newText: "x\ny" }).content).toBe("a\r\nx\r\ny\r\nc");
  });

  it("모든 섹션 동작이 CRLF 를 지킨다", () => {
    for (const a of ["replace", "append", "insert_before", "insert_after", "delete"] as const) {
      const given = a === "delete" ? undefined : "## 새\n글\n";
      expect(run(crlf, part("배경", a, given)).content, a).toBe(run(DOC, part("배경", a, given)).content.replace(/\n/g, "\r\n"));
    }
  });

  it("줄바꿈이 섞인 문서에서 손대지 않은 줄은 그대로다", () => {
    expect(run("a\r\nb\nc\r\nd\n", { oldText: "c", newText: "x" }).content).toBe("a\r\nb\nx\r\nd\n");
  });
});

describe("shiftForStamp", () => {
  const stamp = "2026-01-02T03:04:05Z";
  const shifted = (doc: string, oldText: string) => {
    const r = run(doc, { oldText, newText: `${oldText}!` });
    const after = stampEdited("a.md", r.content, stamp);
    const [range] = shiftForStamp(r.changed, r.content, after);
    return after.split("\n")[range.startLine - 1];
  };

  it("수정 시각 줄이 끼어든 만큼 밀어 저장된 내용의 줄을 가리킨다", () => {
    expect(shifted("글\n끝\n", "끝")).toBe("끝!");
    expect(shifted("---\ntitle: 이름\n---\n글\n", "글")).toBe("글!");
    expect(shifted("---\ntitle: 이름\n---\n글\n", "이름")).toBe("title: 이름!");
    expect(shifted("---\nedited: 2020-01-01T00:00:00Z\ntitle: 이름\n---\n글\n", "글")).toBe("글!");
  });
});

describe("parseDocEdits", () => {
  it("모양이 맞으면 그대로, 틀리면 몇 번째인지 알린다", () => {
    const ok = [
      { oldText: "a", newText: "" },
      { heading: "A", action: "delete" },
    ];
    expect(parseDocEdits(ok)).toEqual(ok);
    for (const bad of [undefined, null, [], "x", {}]) expect(failure(() => parseDocEdits(bad))).toEqual({ code: "field_required", params: { field: "edits" } });
    for (const bad of [
      null,
      1,
      {},
      { oldText: "a" },
      { heading: "A" },
      { oldText: "a", newText: "b", heading: "A" },
      { heading: "A", action: "append", content: 1 },
    ])
      expect(failure(() => parseDocEdits([ok[0], bad]))).toEqual({ code: "edit_invalid", params: { n: 2 } });
    expect(failure(() => parseDocEdits([{ heading: "A", action: "rename" }]))).toEqual({ code: "edit_action_unknown", params: { n: 1, action: "rename" } });
  });
});
