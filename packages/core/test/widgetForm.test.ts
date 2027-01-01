import { describe, expect, it } from "vitest";
import { parseWidget, readWidgetForm, runWidget, withWidgetLimit, writeWidgetForm, type DocMeta } from "../src/index.js";

const doc = (path: string, frontmatter: Record<string, unknown>): DocMeta =>
  ({ path, title: path.split("/").pop()!.replace(".md", ""), tags: [], mtime: 0, frontmatter, hash: "h" }) as unknown as DocMeta;

describe("위젯을 고르는 창의 글", () => {
  it("설명서의 모양으로 쓴다", () => {
    expect(writeWidgetForm(null, { type: "kanban", from: "업무/프로젝트", group: "status", lanes: ["할 일", "진행", "완료"], show: ["담당", "마감"] })).toBe(
      "type: kanban\nfrom: 업무/프로젝트\ngroup: status\nlanes: [할 일, 진행, 완료]\nshow: [담당, 마감]",
    );
    expect(writeWidgetForm(null, { type: "tasks", from: "업무" })).toBe("type: tasks\nfrom: 업무");
  });

  it("이름에 무엇이 들어 있어도 읽으면 그 이름이고, 그 폴더의 노트가 나온다", () => {
    const odd = [
      ",",
      "[",
      "]",
      "{",
      "}",
      '"',
      "'",
      ":",
      ": ",
      " #",
      "#",
      "&",
      "*",
      "!",
      "|",
      ">",
      "%",
      "@",
      "`",
      "```",
      "-",
      "- ",
      "?",
      "\\",
      "🗂️",
      "🇰🇷",
      "~",
      "null",
      "true",
      "1.0",
      "0x1",
      "2026-01-01",
      "=",
      "가",
      " 나",
      "\u200d",
      "<<",
    ];
    let seed = 11;
    const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const name = () =>
      Array.from({ length: 1 + roll(4) }, () => odd[roll(odd.length)]!)
        .join("")
        .trim() || "x";
    for (let i = 0; i < 4000; i++) {
      const [folder, group, lane, other] = [`${name()}/${name()}`.replace(/\/{2,}/g, "/"), `g${name()}`, name(), `s${name()}`];
      const source = writeWidgetForm(null, { type: "kanban", from: folder, group, lanes: [lane, "끝"], show: [other] });
      const label = JSON.stringify({ folder, group, lane, other, source });
      // 펜스 안에 들어가도 블록이 닫히지 않는다
      expect(
        source.split("\n").some((l) => /^\s{0,3}(```|~~~)/.test(l)),
        label,
      ).toBe(false);
      const spec = parseWidget(source);
      expect([spec.group, spec.lanes, spec.show], label).toEqual([group, [lane, "끝"], [other]]);
      const r = runWidget(spec, [doc(`${folder}/가.md`, { [group]: lane }), doc("다른 곳/나.md", {})], []);
      expect(r.type === "kanban" && r.rows.map((x) => x.path), label).toEqual([`${folder}/가.md`]);
      expect(readWidgetForm(source), label).toEqual({ type: "kanban", from: folder, group, lanes: [lane, "끝"], show: [other] });
    }
  });

  it("긴 목록도 한 줄로 쓴다", () => {
    const lanes = Array.from({ length: 12 }, (_, i) => `꽤 긴 이름의 칸 ${i}`);
    expect(writeWidgetForm(null, { type: "kanban", from: "가", group: "g", lanes }).split("\n")).toHaveLength(4);
  });
});

describe("이미 있는 글 고치기", () => {
  const source =
    '# 진행 상황\ntype: kanban\nfrom: 업무\nwhere: "status != 보류"   # 보류는 뺀다\nsort: -due\ngroup: status\nlanes:\n  - 할 일\n  - 완료\nlimit: 20';

  it("바꾸지 않은 것은 글자까지 그대로다", () => {
    expect(writeWidgetForm(source, readWidgetForm(source)!)).toBe(source);
  });

  it("고르는 창에 없는 조건, 정렬, 개수, 주석을 지킨다", () => {
    const next = writeWidgetForm(source, { ...readWidgetForm(source)!, from: "개인", show: ["due"] });
    expect(next).toContain('where: "status != 보류" # 보류는 뺀다');
    for (const kept of ["# 진행 상황", "sort: -due", "limit: 20", "from: 개인", "show: [due]"]) expect(next).toContain(kept);
  });

  it("폴더 하나가 아닌 것(태그, 여러 곳, 볼트 전체)은 null 로 알리고, 안 바꾸면 그대로 둔다", () => {
    for (const from of ['from: "#출시"', "from: [업무, 개인]", "title: 전체"]) {
      const s = `type: table\n${from}`;
      expect(readWidgetForm(s)?.from).toBeNull();
      expect(writeWidgetForm(s, readWidgetForm(s)!)).toBe(s);
    }
    expect(readWidgetForm("type: table\nfrom: /업무/")?.from).toBe("업무");
  });

  it("종류를 바꾸면 그 종류에 없는 것만 뺀다", () => {
    const next = writeWidgetForm(source, { ...readWidgetForm(source)!, type: "table", group: undefined, lanes: undefined });
    expect(next).not.toMatch(/lanes|group/);
    expect(next).toContain("sort: -due");
    expect(parseWidget(next)).toMatchObject({ type: "table", limit: 20 });
  });

  it("고르는 창으로 고칠 수 없는 것은 null 이다", () => {
    for (const s of ["type: chart\nx: a", "type: plugin\nplugin: a", "type: 없는것", "type: [", "그냥 글", "", "- 목록", "type: table\nlimit: 0"])
      expect(readWidgetForm(s), s).toBeNull();
  });

  it("개수만 바꿔 쓸 수 있다. 한 줄로 적은 블록이어도", () => {
    for (const s of ["type: table", "type: table\nlimit: 3 # 셋", "{type: table, limit: 3}", '"limit": 3\ntype: table', "type: table\nlimit:\n  3"])
      expect(parseWidget(withWidgetLimit(s, 500)), s).toMatchObject({ type: "table", limit: 500 });
  });
});
