// @vitest-environment jsdom
import type { VaultNode } from "@keyring-notes/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { locksOf } from "./lockUi";
import { DEFAULT_PREFS } from "./prefs";
import { Tree, type TreeActions } from "./Tree";
import { shownRows, viewAt, WINDOW_FROM } from "./treeWindow";
import { menuEntry } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NO_LOCKS = locksOf([]);

describe("그릴 범위", () => {
  it("보이는 줄은 모두 들고, 조금 스크롤하면 그대로다", () => {
    for (let top = 0; top < 40_000; top += 137) {
      const v = viewAt(top, 700, 32, 1000);
      const last = Math.min(1000, Math.ceil((Math.min(top, 1000 * 32 - 700) + 700) / 32));
      expect(v.from * 32).toBeLessThanOrEqual(Math.min(top, 1000 * 32 - 700));
      expect(v.to).toBeGreaterThanOrEqual(last);
      expect(v.to - v.from).toBeLessThan(100);
    }
    expect(viewAt(700, 700, 32, 1000)).toEqual(viewAt(1200, 700, 32, 1000));
  });

  it("건너뛴 줄만큼 빈칸을 두어 줄의 자리가 그대로다. 지킬 줄은 제자리에 그린다", () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ i }));
    const out = shownRows(rows, { from: 40, to: 50, rowHeight: 32 }, (r) => r.i === 5 || r.i === 99);
    let at = 0;
    for (const r of out) {
      if ("gap" in r) at += r.gap / 32;
      else expect(r.i).toBe(at++);
    }
    expect([at, out.filter((r) => "i" in r)]).toEqual([100, [rows[5], ...rows.slice(40, 50), rows[99]]]);
  });
});

describe("줄이 많은 트리", () => {
  let root: Root;
  let host: HTMLElement;
  const hold = (path: string) => ({ at: () => path });
  const node = (i: number): VaultNode => ({ path: `W/${i}`, name: String(i), note: `W/${i}.md`, children: [], attachments: [] }) as unknown as VaultNode;
  const draw = (count: number, current: string | null = null, locks = NO_LOCKS) =>
    act(() =>
      root.render(
        <Tree
          nodes={Array.from({ length: count }, (_, i) => node(i))}
          root="W"
          current={current}
          locks={locks}
          prefs={DEFAULT_PREFS}
          actions={{ hold, holdMenu: hold, canMove: () => true, pinned: () => false } as unknown as TreeActions}
          storageKey="t"
        />,
      ),
    );
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const press = (key: string) =>
    act(() => void host.querySelector('[role="tree"]')!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  beforeEach(() => {
    setLanguage("ko");
    Element.prototype.scrollIntoView = () => undefined;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("적으면 모두, 많으면 보이는 둘레만 그리고 몇 번째인지 알린다", () => {
    draw(WINDOW_FROM);
    expect(rows()).toHaveLength(WINDOW_FROM);
    draw(4000);
    expect(rows().length).toBeLessThan(150);
    expect(["aria-posinset", "aria-setsize", "aria-level"].map((a) => rows()[7].getAttribute(a))).toEqual(["8", "4000", "1"]);
  });

  it("화면 밖의 줄로 가도 고른 줄은 그려져 있어 보조기기와 스크롤이 찾는다", () => {
    draw(4000);
    press("End");
    const id = host.querySelector('[role="tree"]')!.getAttribute("aria-activedescendant")!;
    expect(document.getElementById(id)?.getAttribute("aria-posinset")).toBe("4000");
  });

  const scrollTo = (row: number) => {
    const box = host.querySelector<HTMLElement>('[role="tree"]')!;
    box.scrollTop = row * 32;
    act(() => void box.dispatchEvent(new Event("scroll")));
    expect(rows().some((r) => r.getAttribute("aria-posinset") === String(row + 5))).toBe(true);
  };
  /** 그 줄이 DOM 에서 떼어진 적이 있는가(다시 붙어도 한글 조합과 끌기는 끊긴다) */
  const watchRemoval = (at: HTMLElement) => {
    const seen = new MutationObserver(() => undefined);
    seen.observe(host, { childList: true, subtree: true });
    return () => seen.takeRecords().some((m) => [...m.removedNodes].some((n) => n.contains(at)));
  };

  it("이름을 치는 동안 고른 줄이 바뀌고 위아래로 멀리 스크롤해도 이름 칸을 떼지 않는다", () => {
    draw(4000);
    scrollTo(2000);
    act(() => rows()[30].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    act(() => menuEntry("이름 바꾸기")!.click());
    const input = host.querySelector("input")!;
    draw(4000, "W/7.md");
    const removed = watchRemoval(input);
    for (const row of [0, 3900, 2000, 1950, 100, 3000]) scrollTo(row);
    expect([removed(), host.querySelector("input") === input]).toEqual([false, true]);
  });

  it.each([
    ["옮길 수 있는 줄", NO_LOCKS],
    ["잠긴 줄(문서에 링크로 놓는다)", locksOf([{ path: "W/3.md", locked: true }])],
  ])("끄는 동안 멀리 스크롤해도 끌고 있는 줄을 떼지 않는다: %s", (_, locks) => {
    draw(4000, "W/7.md", locks);
    const row = rows()[3];
    const drag = (type: string) => {
      const e = new MouseEvent(type, { bubbles: true, cancelable: true });
      Object.assign(e, { dataTransfer: { setData: () => undefined, effectAllowed: "", dropEffect: "" } });
      act(() => void row.dispatchEvent(e));
    };
    drag("dragstart");
    const removed = watchRemoval(row);
    for (const at of [2000, 3900, 0, 1000]) scrollTo(at);
    expect([removed(), row.isConnected]).toEqual([false, true]);
    drag("dragend");
    scrollTo(2000);
    expect(row.isConnected).toBe(false);
  });

  it("줄 높이는 그려진 줄에서 잰다(터치에서는 40px)", () => {
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight")!;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 40 });
    try {
      draw(1000);
      const drawn = rows().length;
      expect(host.querySelector<HTMLElement>(".tree-gap")!.style.height).toBe(`${(1000 - drawn) * 40}px`);
    } finally {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
    }
  });
});
