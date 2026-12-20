import { describe, expect, it } from "vitest";
import {
  assertUnlocked,
  coveringLocks,
  holdsLock,
  lockedBy,
  noteLocked,
  onlyLockChanged,
  parseFrontmatter,
  parseLocked,
  setFrontmatterField,
  setLocked,
  type LockRole,
  type LockStep,
} from "../src/index.js";

const locked = (yaml: string) => noteLocked("W/a.md", `---\n${yaml}\n---\n본문\n`);

describe("locked 값", () => {
  it("켬으로 적을 만한 값은 모두 잠긴 것이다", () => {
    for (const v of ["true", "True", "TRUE", '"true"', "'yes'", "yes", "Yes", "on", "y", "1", '"1"', "!!bool true", "true # 메모"])
      expect([v, locked(`locked: ${v}`)]).toEqual([v, true]);
    expect(locked("locked:\n  true")).toBe(true);
    expect(locked('"locked": true')).toBe(true);
    expect(locked('"\\u006cocked": true')).toBe(true);
    expect(locked("{title: x, locked: true}")).toBe(true);
  });

  it("끔·빈 값·치다 만 값은 잠기지 않은 것이다", () => {
    for (const v of ["false", '"false"', "no", "off", "0", "", "tr", "2026-12-20", "[true]", "{a: true}"])
      expect([v, locked(`locked: ${v}`)]).toEqual([v, false]);
    expect(locked("title: locked")).toBe(false);
    expect(locked("meta:\n  locked: true")).toBe(false);
    expect(noteLocked("W/a.md", "본문\nlocked: true\n")).toBe(false);
    expect(parseLocked(null)).toBe(false);
  });

  it("YAML 이 깨졌거나 키가 겹치면 줄을 글자로 읽고, 하나라도 켬이면 잠긴 것이다", () => {
    expect(locked("locked: true\nlocked: false")).toBe(true);
    expect(locked("locked: false\nlocked: true")).toBe(true);
    expect(locked("title: [a\nlocked: true")).toBe(true);
    expect(locked('title: [a\n"locked": "yes" # 메모')).toBe(true);
    expect(locked("  title: [a\n  locked: true")).toBe(true);
    expect(locked("title: [a\nlocked: false")).toBe(false);
    expect(locked("meta:\n  locked: true\ntitle: [a")).toBe(false);
  });

  it("YAML 이 깨져도 태그와 앵커는 값으로 읽지 않는다", () => {
    for (const v of ["!!bool true", "&l true", "&l !!bool true", '!!str "yes"'])
      expect(noteLocked("W/a.md", `---\na: b: {c\nlocked: ${v}\n---\n`), v).toBe(true);
    expect(noteLocked("W/a.md", "---\na: b: {c\nlocked: !!bool false\n---\n")).toBe(false);
  });

  it("공통 설정 파일은 잠기지 않는다(풀 자리가 없다)", () => {
    expect(noteLocked("keyring-settings.md", "---\nlocked: true\n---\n")).toBe(false);
  });
});

describe("잠그기·풀기", () => {
  const samples = [
    "본문\n",
    "",
    "---\ntitle: 가 # 메모\ntags: [a,b]\nlist:\n- 1\n---\n본문\n",
    "---\r\ntitle: 가\r\n---\r\n본문\r\n",
    "\uFEFF---\ntitle: 가\n---\n본문\n",
    "---\n  title: 가\n---\n본문",
    "---\n---\n본문\n",
  ];
  it("잠갔다 풀면 원래 글자 그대로다(빈 프런트매터는 걷는다)", () => {
    for (const s of samples) {
      const on = setLocked(s, true);
      expect([s, noteLocked("a.md", on), parseFrontmatter(on).data?.locked]).toEqual([s, true, true]);
      expect(setLocked(on, false)).toBe(s === "---\n---\n본문\n" ? "본문\n" : s);
      expect(onlyLockChanged(s, on)).toBe(true);
      expect(onlyLockChanged(on, setLocked(on, false))).toBe(true);
    }
  });

  it("어떤 모양으로 잠겨 있어도 풀린다", () => {
    for (const y of [
      'locked: "true"',
      "locked: yes # 메모\ntitle: 가",
      "locked:\n  true\ntitle: 가",
      "{title: 가, locked: true}",
      '"\\u006cocked": true',
      "locked: true\nlocked: true",
      "title: [a\nlocked: true",
      "title: [a\nlocked: true\n\n  locked: true",
    ]) {
      const s = `---\n${y}\n---\n본문\n`;
      expect([y, noteLocked("a.md", s)]).toEqual([y, true]);
      const off = setLocked(s, false);
      expect([y, noteLocked("a.md", off), off.endsWith("본문\n")]).toEqual([y, false, true]);
      expect([y, onlyLockChanged(s, off)]).toEqual([y, true]);
    }
  });

  it("끔으로 적힌 필드는 잠글 때 바꾼다", () => {
    expect(setLocked("---\nlocked: false\na: 1\n---\n", true)).toBe("---\na: 1\nlocked: true\n---\n");
    const broken = setLocked("---\na: [1\n---\nx", true);
    expect(broken).toBe("---\na: [1\nlocked: true\n---\nx");
    expect(noteLocked("a.md", broken)).toBe(true);
  });

  it("locked 와 edited 말고 다른 것이 바뀌면 잠금만 바꾼 것이 아니다", () => {
    const s = "---\ntitle: 가 # 메모\nlocked: true\nedited: 2026-12-01T00:00:00Z\n---\n본문\n";
    const off = setLocked(s, false);
    expect(onlyLockChanged(s, off.replace("2026-12-01", "2026-12-20"))).toBe(true);
    expect(onlyLockChanged(s, setFrontmatterField(s, "locked", null))).toBe(true);
    expect(onlyLockChanged(s, off.replace("본문", "본문!"))).toBe(false);
    expect(onlyLockChanged(s, off.replace("title: 가", "title: 나"))).toBe(false);
    expect(onlyLockChanged(s, off.replace(" # 메모", ""))).toBe(false);
    expect(onlyLockChanged(s, "본문\n")).toBe(false);
  });
});

describe("덮는 범위", () => {
  it("노트 자신과 그 아래를 덮고, 이름이 앞만 같은 노드는 덮지 않는다", () => {
    const notes = ["W/A.md"];
    expect(coveringLocks("W/A.md", notes)).toEqual({ above: [], own: ["W/A.md"] });
    for (const p of ["W/A/b.md", "W/A/b/c.md", "W/A/그림.png"]) expect(coveringLocks(p, notes)).toEqual({ above: ["W/A.md"], own: [] });
    for (const p of ["W/AB.md", "W/AB/c.md", "W.md", "W/A.png", "X/A/b.md"]) expect(lockedBy(p, notes)).toBeNull();
  });

  it("대소문자·정규화가 다른 철자도 덮는다", () => {
    const nfd = "업무/회의록.md".normalize("NFD");
    expect(lockedBy("업무/회의록/12월.md", [nfd])).toBe(nfd);
    expect(lockedBy("w/a/B.md", ["W/A.md"])).toBe("W/A.md");
    expect(lockedBy("W/A/b.md", ["W/a.MD"])).toBe("W/a.MD");
  });

  it("맨 위의 것을 잠근 노드로 알린다", () => {
    expect(lockedBy("W/A/b.md", ["W/A/b.md", "W/A.md", "W.md"])).toBe("W.md");
    expect(holdsLock("W", ["W/A.md"])).toBe(true);
    expect(holdsLock("W/A", ["W/A.md"])).toBe(false);
  });
});

describe("assertUnlocked", () => {
  const on = "---\nlocked: true\n---\n본문\n";
  const refuse = (step: LockStep, notes: string[], role: LockRole) => {
    try {
      assertUnlocked(step, notes, role);
      return null;
    } catch (e) {
      return (e as { code: string }).code;
    }
  };
  it("사람은 잠금만 푸는 쓰기를 할 수 있고, 상위가 잠갔으면 그것도 못 한다", () => {
    const unlock = { path: "W/A.md", text: { original: on, before: on, after: "본문\n" } };
    expect(refuse(unlock, ["W/A.md"], "person")).toBeNull();
    expect(refuse(unlock, ["W/A.md"], "agent")).toBe("locked");
    expect(refuse(unlock, ["W/A.md", "W.md"], "person")).toBe("locked");
    expect(refuse({ path: "W/A.md", text: { original: on, before: "본문\n", after: "새 글\n" } }, ["W/A.md"], "person")).toBe("locked");
    expect(refuse({ path: "W/A.md", leaves: true }, ["W/A.md"], "person")).toBe("locked");
  });
  it("잠긴 것을 품은 노드는 떠날 수 없다", () => {
    expect(refuse({ path: "W.md", leaves: true }, ["W/A.md"], "person")).toBe("locked");
    expect(refuse({ path: "W.md", text: { original: "a", before: "a", after: "b" } }, ["W/A.md"], "agent")).toBeNull();
  });
  it("에이전트는 locked 를 더하거나 바꾸거나 지울 수 없다", () => {
    const write = (before: string | null, after: string) => refuse({ path: "W/B.md", text: { original: before, before, after } }, [], "agent");
    expect(write(null, on)).toBe("lock_person_only");
    expect(write(null, "---\nlocked: false\n---\n")).toBe("lock_person_only");
    expect(write("a", '---\n"\\u006cocked": yes\n---\n')).toBe("lock_person_only");
    expect(write("a", "---\na: [1\nlocked: true\n---\n")).toBe("lock_person_only");
    expect(write("---\nlocked: false\n---\na", "a")).toBe("lock_person_only");
    expect(write("---\nlocked: false\n---\na", "---\nlocked: false\n---\nb")).toBeNull();
    expect(write(null, "locked: true\n")).toBeNull();
  });
  it("기기 동기화는 막지 않는다", () => {
    expect(refuse({ path: "W/A/b.md", leaves: true }, ["W/A.md"], "device")).toBeNull();
  });
});
