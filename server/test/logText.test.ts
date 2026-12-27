import { connect } from "node:net";
import { parseDocument } from "yaml";
import { describe, expect, it } from "vitest";
import { errorLine, errorText } from "../src/logText.js";

const thrown = (work: () => unknown): Error => {
  try {
    work();
  } catch (e) {
    return e as Error;
  }
  throw new Error("던져야 한다");
};

describe("로그에 남길 오류", () => {
  it("보통 오류는 문구와 코드, 스택, 원인을 남긴다", () => {
    const e = Object.assign(new Error("디스크가 가득 찼다", { cause: new Error("안쪽") }), { code: "ENOSPC", detail: "비밀" });
    const text = errorText(e);
    expect(text).toMatch(/^Error: 디스크가 가득 찼다 \(ENOSPC\)\n\s+at .*logText\.test/);
    expect(text).toContain("\ncause: Error: 안쪽\n");
    expect(text).not.toContain("비밀");
  });

  it("읽지 못한 글의 조각은 빼고 자리는 남긴다", () => {
    for (const bad of ["비밀한 글이 아주 길게 이어진다 비밀한 글", "비밀", '{"a": 비밀}'])
      expect(errorText(thrown(() => JSON.parse(bad)))).not.toMatch(/비밀|'비'/);
    expect(errorLine(thrown(() => JSON.parse('{"a" 1}')))).toMatch(/position 5/);
    expect(errorText(parseDocument("a: [비밀, b: : :").errors[0])).not.toContain("비밀");
  });

  it("연결하지 못한 오류에서 주소를 뺀다", async () => {
    const e = await new Promise<Error>((r) => connect(1, "127.0.0.1").once("error", r));
    expect(errorLine(e)).toBe("connect ECONNREFUSED");
    expect(errorText(e)).not.toContain("127.0.0.1");
  });

  it("오류가 아닌 것을 던졌으면 값은 남기지 않는다", () => {
    expect(errorText("비밀")).toBe("thrown string");
    expect(errorText(undefined)).toBe("thrown undefined");
  });
});
