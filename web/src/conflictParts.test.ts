import { merge3, parseFrontmatter, setLocked, textLocked, withoutEdited } from "@keyring-notes/core";
import { describe, expect, it } from "vitest";
import { conflictParts, type Part, type Side } from "./conflictParts";

const pick = (side: Side) => (parts: Part[]) =>
  Object.fromEntries(parts.flatMap((p, i) => (p.kind === "pick" ? [[i, p.both || side !== "both" ? side : "mine"]] : []))) as Record<number, Side>;
const all = (server: string, mine: string, base: string | null, side: Side) => {
  const c = conflictParts(server, mine, base);
  return c.compose(pick(side)(c.parts));
};
const picks = (server: string, mine: string, base: string | null = null) =>
  conflictParts(server, mine, base).parts.flatMap((p) => (p.kind === "pick" ? [p] : []));

describe("충돌한 두 글을 자리마다 나눈다", () => {
  it("같은 줄을 둘 다 고쳤으면 고를 자리가 하나다", () => {
    expect(conflictParts("가\n서버\n나\n", "가\n내 글\n나\n", "가\n원래\n나\n").parts).toEqual([
      { kind: "same", text: "가\n" },
      { kind: "pick", server: "서버\n", mine: "내 글\n", both: true },
      { kind: "same", text: "나\n" },
    ]);
  });

  it("한쪽만 고친 자리는 고친 쪽을 미리 골라 둔다. 기준을 모르면 미리 고르지 않는다", () => {
    const [server, mine, base] = ["서버가 고침\n가\n나\n다\n", "원래\n가\n나\n내가 고침\n", "원래\n가\n나\n다\n"];
    expect(picks(server, mine, base).map((p) => p.auto)).toEqual(["server", "mine"]);
    expect(picks(server, mine).map((p) => p.auto)).toEqual([undefined, undefined]);
  });

  it("둘이 똑같이 고친 자리는 묻지 않는다", () => {
    expect(picks("새 줄\n", "새 줄\n", "옛 줄\n")).toEqual([]);
  });

  it("「둘 다」는 서버의 글 다음에 내 글이다. 줄이 이어 붙지 않는다", () => {
    expect(all("가\n서버", "가\n내 글", "가\n원래", "both")).toBe("가\n서버\n내 글");
    expect(all("가\r\n서버\r\n", "가\r\n내 글\r\n", "가\r\n원래\r\n", "both")).toBe("가\r\n서버\r\n내 글\r\n");
    expect(all("가\r\n서버", "가\r\n내 글", null, "both")).toBe("가\r\n서버\r\n내 글");
    expect(all("", "내 글\n", "지운 글\n", "both")).toBe("내 글\n");
  });

  it("파일 끝의 줄바꿈 하나만 다른 것은 다른 글이 아니고, 서버의 끝을 따른다", () => {
    expect(picks("가\n나\n", "가\n나", null)).toEqual([]);
    expect(all("가\n나", "가\n내 글\n", "가\n원래\n", "mine")).toBe("가\n내 글");
  });

  it("줄바꿈의 글자만 다른 줄은 같은 줄이고, 서버의 줄바꿈을 따른다", () => {
    expect(picks("가\r\n나\r\n", "가\r\n나")).toEqual([]);
    expect(picks("가\r\n나\r\n", "가\n나\n")).toEqual([]);
    expect(picks("가\n나\n", "가\r\n나\r\n")).toEqual([]);
    expect(picks("가\r\n서버\r\n", "가\n내 글\n", "가\r\n원래\r\n")).toEqual([{ kind: "pick", server: "서버\r\n", mine: "내 글\r\n", both: true }]);
    expect(all("---\r\na: 1\r\n---\r\n서버\r\n", "---\na: 2\n---\n내 글", null, "mine")).toBe("---\r\na: 2\r\n---\r\n내 글\r\n");
  });

  it("파일 끝의 빈 줄도 고른 대로 남는다", () => {
    const [server, mine, base] = ["가\n\n\n", "가\n", "가\n\n"];
    expect(all(server, mine, base, "server")).toBe(server);
    expect(all(server, mine, base, "mine")).toBe(mine);
    // 두 글에 함께 있는 빈 줄은 한 번만 남는다
    expect(all("가\n서버\n\n", "가\n내 글\n\n\n", "가\n원래\n", "both")).toBe("가\n서버\n내 글\n\n\n");
  });

  describe("속성", () => {
    const note = (fm: string, body = "본문\n") => `---\n${fm}---\n${body}`;
    const keep = (c: ReturnType<typeof conflictParts>, want: Record<string, Side>) =>
      c.compose(Object.fromEntries(c.parts.flatMap((p, i) => (p.kind === "pick" ? [[i, want[p.field!] ?? p.auto!]] : []))));

    it("속성마다 고르고, 둘 다 남기는 길은 두지 않는다(같은 이름이 둘이면 노트가 깨진다)", () => {
      const c = conflictParts(note("status: 완료\ntags:\n  - 가\n"), note("status: 진행\ntags: [가, 나]\n"), note("status: 할 일\ntags:\n  - 가\n"));
      expect(c.parts.filter((p) => p.kind === "pick")).toEqual([
        { kind: "pick", field: "status", server: "status: 완료\n", mine: "status: 진행\n", both: false },
        { kind: "pick", field: "tags", server: "tags:\n  - 가\n", mine: "tags: [가, 나]\n", auto: "mine", both: false },
      ]);
      expect(keep(c, { status: "server" })).toBe(note("status: 완료\ntags: [가, 나]\n"));
    });

    it("한쪽에만 생긴 속성과 지운 속성", () => {
      const c = conflictParts(note("a: 1\n서버: 새\n"), note("a: 1\nb: 2\n내것: 새\n"), note("a: 1\nb: 2\n"));
      expect(c.parts.flatMap((p) => (p.kind === "pick" ? [[p.field, p.auto]] : []))).toEqual([
        ["서버", "server"],
        ["b", "server"],
        ["내것", "mine"],
      ]);
      expect(keep(c, {})).toBe(note("a: 1\n서버: 새\n내것: 새\n"));
    });

    it("앱이 적는 수정 시각과 잠금은 묻지 않는다. 잠금은 서버를 따른다", () => {
      const server = setLocked(note("edited: 2026-02-02T00:00:00Z\na: 1\n", "서버\n"), true);
      const c = conflictParts(server, note("edited: 2026-01-01T00:00:00Z\na: 1\n", "내 글\n"), note("edited: 2026-01-01T00:00:00Z\na: 1\n", "원래\n"));
      expect(c.parts.filter((p) => p.kind === "pick")).toHaveLength(1);
      const text = c.compose(pick("mine")(c.parts));
      expect([textLocked(text), withoutEdited(setLocked(text, false))]).toEqual([true, note("a: 1\n", "내 글\n")]);
    });

    it("한쪽에만 프런트매터가 있으면 그 속성들을 고른다. 아무것도 안 남으면 블록도 없다", () => {
      expect(all("본문\n", note("a: 1\n"), null, "server")).toBe("본문\n");
      expect(all("본문\n", note("a: 1\n"), null, "mine")).toBe(note("a: 1\n"));
      expect(all(note("a: 1\n"), "본문\n", note("a: 1\n"), "mine")).toBe("본문\n");
    });

    it("깨졌거나 이름이 겹치는 프런트매터는 통째로 고른다", () => {
      for (const fm of ["a: [1\n", "a: 1\na: 2\n", "- 목록\n"]) {
        const c = conflictParts(note(fm), note("a: 3\n"), null);
        expect(c.parts.filter((p) => p.kind === "pick")).toEqual([{ kind: "pick", field: "", server: fm, mine: "a: 3\n", both: false }]);
        expect(c.compose(pick("server")(c.parts))).toBe(note(fm));
      }
    });
  });

  it("무작위: 모두 서버면 서버의 글, 모두 내 것이면 내 글이다. 미리 고른 것만으로 풀리면 병합과 같다", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const text = () => Array.from({ length: rnd(7) }, () => "가나다라\n"[rnd(5)]!.replace(/^(?!\n)(.)$/, "$1\n")).join("") + (rnd(3) ? "" : "끝");
    const edit = (s: string) => {
      const l = s.split("\n");
      for (let i = rnd(3); i >= 0; i--) l.splice(rnd(l.length + 1), rnd(2), ...(rnd(2) ? [`새${rnd(3)}`] : []));
      return l.join("\n");
    };
    const end = (s: string, like: string) => (s && like && s.endsWith("\n") !== like.endsWith("\n") ? (s.endsWith("\n") ? s.slice(0, -1) : `${s}\n`) : s);
    for (let i = 0; i < 3000; i++) {
      const base = text();
      const [server, mine] = [edit(base), edit(base)];
      const given = rnd(4) ? base : null;
      if ([base, server, mine].some((x) => x.startsWith("---"))) continue;
      expect([server, mine, given, all(server, mine, given, "server")]).toEqual([server, mine, given, server]);
      expect([server, mine, given, all(server, mine, given, "mine")]).toEqual([server, mine, given, end(mine, server)]);
      const c = conflictParts(server, mine, given);
      const auto = c.parts.map((p) => (p.kind === "pick" ? p.auto : "x"));
      const m = given === null ? null : merge3(end(given, server), end(mine, server), server);
      if (m?.ok && auto.every(Boolean)) expect(c.compose(Object.fromEntries(auto.map((a, n) => [n, a as Side])))).toBe(m.text);
      const both = all(server, mine, given, "both").split(/\n/);
      for (const line of [...server.split("\n"), ...mine.split("\n")]) if (line.startsWith("새")) expect(both).toContain(line);
    }
  });

  it("아주 다른 큰 글은 통째로 고른다", () => {
    const big = (tag: string) => Array.from({ length: 30_000 }, (_, i) => `${tag} ${(i * 7919) % 10007}\n`).join("");
    const t0 = performance.now();
    const c = conflictParts(big("가"), big("나"), null);
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(c.compose(pick("server")(c.parts))).toBe(big("가"));
  });

  it("프런트매터를 섞어 골라도 읽을 수 있다", () => {
    const c = conflictParts(
      "---\na: 1\nb:\n- x\n# 메모\nc: 3\n---\n서버\n",
      "---\na: 2\nb: [y]\nc: 3\nd: 4\n---\n내 글\n",
      "---\na: 0\nb: []\nc: 3\n---\n원래\n",
    );
    const ids = c.parts.flatMap((p, i) => (p.kind === "pick" ? [i] : []));
    for (let bits = 0; bits < 2 ** ids.length; bits++) {
      const text = c.compose(Object.fromEntries(ids.map((id, n) => [id, (bits >> n) & 1 ? "server" : "mine"])));
      expect(parseFrontmatter(text).error).toBeUndefined();
    }
  });
});
