import { history, undo } from "@codemirror/commands";
import { ChangeSet, EditorState, Text, Transaction } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { editorText, frontmatterLines, fromBodyAnchor, lineChanges, movedAnchor, syncSpec, toBodyAnchor } from "./contentSync";

const lines = (n: number, name = "줄") => Array.from({ length: n }, (_, i) => `${name} ${i + 1}`);
const apply = (before: string, after: string, budget?: number) =>
  ChangeSet.of(lineChanges(before, after, budget), before.length)
    .apply(Text.of(before.split("\n")))
    .toString();

describe("lineChanges: 바뀐 줄만 갈아 끼운다", () => {
  it("떨어진 두 곳의 변경은 두 변경이다 — 사이의 커서가 밀리지 않게", () => {
    const before = lines(50);
    const after = [...before];
    after[2] = "줄 3 고침";
    after.splice(40, 0, "새 줄");
    const changes = lineChanges(before.join("\n"), after.join("\n"));
    expect(changes).toHaveLength(2);
    expect(apply(before.join("\n"), after.join("\n"))).toBe(after.join("\n"));
  });

  it("아무 두 글이든 결과가 같다", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 300; i++) {
      const make = () => Array.from({ length: rnd(12) }, () => ["가", "나나", "", "다 라", "😀", "😃x"][rnd(6)]).join("\n");
      const [a, b] = [make(), make()];
      expect(apply(a, b)).toBe(b);
      expect(apply(a, b, 0)).toBe(b);
    }
  });
});

describe("syncSpec: 에디터에 넣기", () => {
  const state = (doc: string, anchor: number) => EditorState.create({ doc, selection: { anchor }, extensions: [history()] });

  it("커서가 같은 글 앞에 남는다", () => {
    const before = lines(20).join("\n");
    const s = state(before, before.indexOf("줄 15"));
    const next = s.update(syncSpec(s, ["머리", "둘째", ...lines(20)].join("\n").replace("줄 18", "바뀐 18"))!).state;
    expect(next.doc.lineAt(next.selection.main.head).text).toBe("줄 15");
  });

  it("되돌리기는 사람이 친 것만 되돌리고 밖에서 온 글은 남긴다", () => {
    let s = state("하나\n둘\n셋", 2);
    s = s.update({ changes: { from: 2, insert: " 내글" }, selection: { anchor: 5 }, userEvent: "input.type", annotations: Transaction.time.of(1) }).state;
    s = s.update(syncSpec(s, "밖의 줄\n하나 내글\n둘\n셋 밖")!).state;
    expect(undo({ state: s, dispatch: (tr) => void (s = tr.state) })).toBe(true);
    expect(s.doc.toString()).toBe("밖의 줄\n하나\n둘\n셋 밖");
    expect(undo({ state: s, dispatch: (tr) => void (s = tr.state) })).toBe(false);
  });

  it("줄바꿈이 CRLF 인 노트도 바뀐 줄만 바꾼다", () => {
    const s = state("a\r\nb\r\nc", 2);
    expect(syncSpec(s, "a\r\nb\r\nc")).toBeNull();
    const tr = s.update(syncSpec(s, "a\r\nb\r\nC")!);
    expect(tr.newDoc.toString()).toBe(editorText("a\r\nb\r\nC"));
    expect(tr.newSelection.main.head).toBe(2);
  });
});

describe("movedAnchor: 보던 줄", () => {
  const move = (before: string[], after: string[], line: number, ratio = 0.5) => {
    const [a, b] = [before.join("\n"), after.join("\n")];
    return movedAnchor({ line, ratio }, Text.of(before), Text.of(after), ChangeSet.of(lineChanges(a, b), a.length));
  };
  const before = lines(30);

  it("위에 줄이 늘거나 줄면 같은 글을 따라간다", () => {
    expect(move(before, ["새", "새 둘", ...before], 20)).toEqual({ line: 22, ratio: 0.5 });
    expect(move(before, before.slice(5), 20)).toEqual({ line: 15, ratio: 0.5 });
  });
  it("바로 앞에 줄이 들어와도 따라간다", () => {
    expect(move(before, [...before.slice(0, 19), "끼움", ...before.slice(19)], 20)).toEqual({ line: 21, ratio: 0.5 });
  });
  it("아래만 바뀌면 옮길 것이 없다", () => {
    expect(move(before, [...before, "끝"], 20)).toBeNull();
  });
  it("보던 줄이 지워지면 그 자리의 줄 처음으로", () => {
    expect(move(before, [...before.slice(0, 18), ...before.slice(22)], 20)).toEqual({ line: 19, ratio: 0 });
  });
  it("맨 위를 보고 있으면 맨 위에 남는다", () => {
    expect(move(before, ["새", ...before], 0, 0)).toEqual({ line: 0, ratio: 0 });
  });
});

describe("기억하는 자리는 본문의 줄", () => {
  const body = lines(40).join("\n");
  const stamped = `---\nedited: 2026-12-20T00:00:00Z\n---\n${body}`;

  it("앞머리의 줄 수", () => {
    expect(frontmatterLines(body)).toBe(0);
    expect(frontmatterLines(stamped)).toBe(3);
    expect(frontmatterLines("---\r\na: 1\r\n---\r\n글")).toBe(3);
    expect(frontmatterLines("---\n안 닫힘")).toBe(0);
    expect(frontmatterLines(Text.of(stamped.split("\n")))).toBe(3);
  });
  it("서버가 저장하며 앞머리를 붙여도 다시 열면 같은 글이다", () => {
    const kept = toBodyAnchor({ line: 20, ratio: 0.3 }, body);
    expect(fromBodyAnchor(kept, stamped)).toEqual({ line: 23, ratio: 0.3 });
  });
  it("앞머리 안은 본문 바로 앞이고, 맨 위는 맨 위다", () => {
    expect(toBodyAnchor({ line: 2, ratio: 0.5 }, stamped)).toEqual({ line: 0, ratio: 1 });
    expect(fromBodyAnchor(toBodyAnchor({ line: 0, ratio: 0 }, stamped), stamped)).toEqual({ line: 0, ratio: 0 });
  });
});
