import { describe, expect, it } from "vitest";
import { isWikiFolder, takesWikiFolder } from "./wikiFolder";

const topic = ["W/T/SCHEMA.md", "W/T/raw/a.md", "W/T/wiki/index.md", "W/T/wiki/log.md"];

describe("위키 토픽의 wiki 폴더", () => {
  it("SCHEMA.md 가 있는 토픽 바로 아래의 wiki 만", () => {
    expect(isWikiFolder("W/T/wiki", topic)).toBe(true);
    for (const n of ["W/T", "W/T/raw", "W/T/raw/wiki", "W/T/wiki/금리", "W/X/wiki"]) expect(isWikiFolder(n, topic), n).toBe(false);
  });

  it("저절로 만든 index 와 log 만 남은 자리에는 폴더를 도로 들인다. 다른 노트가 있으면 아니다", () => {
    expect(takesWikiFolder("W/T/wiki", topic)).toBe(true);
    expect(takesWikiFolder("W/T/wiki", [...topic, "W/T/wiki/금리.md"])).toBe(false);
    expect(takesWikiFolder("W/T/wiki", [...topic, "W/T/wiki.md"])).toBe(false);
    expect(takesWikiFolder("W/X/wiki", ["W/X/wiki/index.md"])).toBe(false);
  });
});
