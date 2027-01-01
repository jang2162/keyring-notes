import { describe, expect, it } from "vitest";
import { isReviewed, levelAt, otherWriters } from "../../web/src/agentAccess.js";
import { AccessPolicy, atLeast, boundedPolicy, LEVELS, type Level } from "../src/access.js";
import { underReview } from "../src/review.js";

/** 화면이 「누가 쓸 수 있는가」 를 알릴 때의 계산(web/src/agentAccess.ts)이 서버의 판정과 같은지. 어긋나면 틀린 이름을 알린다 */
let seed = 7;
const roll = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
const any = <T>(list: readonly T[]): T => list[roll(list.length)]!;
const PATHS = ["/", "A", "a", "A/b", "A/B", "A/b/c", "A/b.md", "A/b/c.md", "D", "D/e", "한글", "한글".normalize("NFD"), "한글/가"];
const rules = () => Object.fromEntries(Array.from({ length: roll(5) }, () => [any(PATHS), any(LEVELS)])) as Record<string, Level>;
const SPOTS = [...PATHS.filter((p) => p !== "/"), "A/b/c/d.md", "a/b", "D/e/f.md", "D.md", "한글/가/나.md", "새 폴더"];

describe("화면의 권한 계산", () => {
  it("단계가 서버의 판정과 같다", () => {
    for (let i = 0; i < 2000; i++) {
      const r = rules();
      const server = new AccessPolicy(r);
      for (const p of SPOTS) expect(levelAt(r, p), JSON.stringify([r, p])).toBe(server.level(p));
    }
  });

  it("쓸 수 있는 에이전트를 빠뜨리지 않는다. 이미 승인 대상인 곳은 뺀다", () => {
    for (let i = 0; i < 2000; i++) {
      const [own, issuer] = [rules(), rules()];
      const issued = roll(2) === 1;
      const policy = issued ? boundedPolicy(new AccessPolicy(own), new AccessPolicy(issuer)) : new AccessPolicy(own);
      const reviewed = Array.from({ length: roll(3) }, () => any(PATHS));
      const list = [{ name: "a", rules: own, issuedBy: issued ? "lead" : null }, ...(issued ? [{ name: "lead", rules: issuer }] : [])];
      for (const at of PATHS) {
        const inside = SPOTS.filter((p) => at === "/" || p === at || p.startsWith(`${at}/`));
        const can = inside.some((p) => atLeast(policy.level(p), "append") && !underReview(p, reviewed));
        if (can) expect(otherWriters(list, at, reviewed), JSON.stringify([list, at, reviewed])).toContain("a");
      }
    }
  });

  it("승인 대상의 판정이 서버와 같다", () => {
    for (let i = 0; i < 500; i++) {
      const reviewed = Array.from({ length: 1 + roll(3) }, () => any(PATHS));
      for (const p of SPOTS) expect(isReviewed(reviewed, p), JSON.stringify([reviewed, p])).toBe(underReview(p, reviewed));
    }
  });
});
