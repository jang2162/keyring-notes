import { describe, expect, it } from "vitest";
import type { ShareInfo } from "./api";
import { setLanguage } from "./i18n";
import { shareOf, sharesUnder, stateOf } from "./shareList";

const share = (o: Partial<ShareInfo>): ShareInfo => ({
  id: o.path ?? "x",
  path: "W/a.md",
  title: "a",
  address: "/s/x",
  url: null,
  pinned: false,
  pinnedAt: null,
  access: "link",
  expiresAt: null,
  expired: false,
  paused: null,
  notes: [o.path ?? "W/a.md"],
  differs: false,
  added: [],
  exists: true,
  ...o,
});

describe("공유 목록", () => {
  const a = share({ path: "W/a.md", notes: ["W/a.md", "W/a/b.md"] });
  const b = share({ path: "W/a/b.md", pinned: true });

  it("노트에서 시작한 공유가 먼저고, 함께 공유한 상위의 것도 찾는다", () => {
    expect(shareOf([a, b], "W/a/b.md")).toBe(b);
    expect(shareOf([a], "W/a/b.md")).toBe(a);
    expect(shareOf([a, b], "W/a/c.md")).toBeNull();
    // 노트를 지운 뒤 같은 이름으로 만든 노트는 공유 중이 아니다
    expect(shareOf([{ ...b, exists: false }], "W/a/b.md")).toBeNull();
  });

  it("지우면 닫히는 것과 남는 것을 가른다", () => {
    expect(sharesUnder("W/a", [a, b])).toEqual({ live: true, pinned: true });
    expect(sharesUnder("W/a/b", [b])).toEqual({ live: false, pinned: true });
    expect(sharesUnder("W/ab", [a, b])).toEqual({ live: false, pinned: false });
  });

  it("닫혀 있으면 공유 중이라고 하지 않는다", () => {
    setLanguage("ko");
    expect([share({}), share({ expired: true }), share({ paused: "restored" })].map(stateOf)).toEqual(["공유 중", "공유 만료", "공유 멈춤"]);
  });
});
