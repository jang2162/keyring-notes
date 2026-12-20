import { describe, expect, it } from "vitest";
import { newestAnswer } from "./newestAnswer";

describe("늦게 온 옛 답", () => {
  it("먼저 물은 답이 나중 것보다 늦게 오면 쓰지 않는다", () => {
    const ask = newestAnswer();
    const [first, second, third] = [ask(), ask(), ask()];
    expect([second(), first(), third(), second()]).toEqual([true, false, true, false]);
  });

  it("새 답이 실패하거나 오지 않으면 앞의 답을 쓴다", () => {
    const ask = newestAnswer();
    const first = ask();
    ask();
    expect(first()).toBe(true);
    expect(ask()()).toBe(true);
  });
});
