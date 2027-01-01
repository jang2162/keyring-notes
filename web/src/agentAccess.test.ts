import { describe, expect, it } from "vitest";
import { isReviewed, otherWriters } from "./agentAccess";
import type { AgentInfo, Level } from "./api";

const agent = (name: string, rules: Record<string, Level>, issuedBy?: string): AgentInfo => ({
  name,
  rules,
  issuedBy: issuedBy ?? null,
  createdAt: "",
  lastUsed: null,
});
const who = (agents: AgentInfo[], path: string, reviewed: string[] = []) => otherWriters(agents, path, reviewed);

describe("이 폴더에 쓸 수 있는 다른 에이전트", () => {
  it("그 폴더나 위 폴더나 아래 폴더의 규칙으로 쓸 수 있으면 센다", () => {
    const list = [
      agent("at", { "업무/회의": "append" }),
      agent("above", { 업무: "write" }),
      agent("root", { "/": "delete" }),
      agent("below", { "업무/회의/1월": "issue" }),
    ];
    expect(who(list, "업무/회의")).toEqual(["at", "above", "root", "below"]);
  });

  it("읽기만 하거나, 다른 폴더거나, 이름이 비슷할 뿐이면 세지 않는다", () => {
    const list = [agent("read", { 업무: "read" }), agent("other", { 개인: "write" }), agent("near", { "업무/회의록": "write" }), agent("none", {})];
    expect(who(list, "업무/회의")).toEqual([]);
  });

  it("가장 구체적인 규칙을 따른다", () => {
    const list = [agent("shut", { 업무: "write", "업무/회의": "read" }), agent("open", { 업무: "hidden", "업무/회의/1월": "write" })];
    expect(who(list, "업무/회의")).toEqual(["open"]);
  });

  it("노트 하나의 규칙도 본다", () => {
    expect(who([agent("note", { "업무/회의.md": "write" }), agent("child", { "업무/회의/가.md": "append" })], "업무/회의")).toEqual(["note", "child"]);
  });

  it("발급받은 토큰은 발급자의 지금 권한을 넘지 못한다", () => {
    const list = (parent: Level) => [agent("lead", { 연구: parent }), agent("lead-clip", { "연구/raw": "append" }, "lead")];
    expect(who(list("issue"), "연구/raw")).toEqual(["lead", "lead-clip"]);
    expect(who(list("read"), "연구/raw")).toEqual([]);
    expect(who([agent("orphan", { "연구/raw": "append" }, "없는 발급자")], "연구/raw")).toEqual([]);
  });

  it("철자의 대소문자만 다른 규칙은 막는 쪽으로만 통한다", () => {
    expect(who([agent("a", { Work: "write" })], "work")).toEqual([]);
    expect(who([agent("a", { "/": "write", Work: "read" })], "work")).toEqual([]);
  });

  it("이미 승인 대상인 곳에만 쓰는 에이전트는 달라질 것이 없어 세지 않는다", () => {
    const list = [agent("meeting", { "업무/회의": "append" }), agent("all", { 업무: "write" })];
    expect(who(list, "업무", ["업무/회의"])).toEqual(["all"]);
    expect(who(list, "업무/회의", ["업무"])).toEqual([]);
  });

  it("승인 대상은 폴더와 그 아래와 같은 이름의 노트를 덮는다", () => {
    expect(["업무", "업무/회의", "업무.md", "업무용"].map((p) => isReviewed(["업무"], p))).toEqual([true, true, true, false]);
    expect(isReviewed(["/"], "무엇이든")).toBe(true);
    expect(isReviewed(["Work"], "work/a")).toBe(true);
  });
});
