// @vitest-environment jsdom
import type { VaultNode } from "@keyring-notes/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "./prefs";
import { Tree, type TreeActions } from "./Tree";
import { shownRows, viewAt, WINDOW_FROM } from "./treeWindow";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  const node = (i: number): VaultNode => ({ path: `W/${i}`, name: String(i), note: `W/${i}.md`, children: [], attachments: [] }) as unknown as VaultNode;
  const draw = (count: number) =>
    act(() =>
      root.render(
        <Tree
          nodes={Array.from({ length: count }, (_, i) => node(i))}
          root="W"
          current={null}
          prefs={DEFAULT_PREFS}
          actions={{ hold: (path: string) => ({ at: () => path }), pinned: () => false } as unknown as TreeActions}
          storageKey="t"
        />,
      ),
    );
  const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  const press = (key: string) =>
    act(() => void host.querySelector('[role="tree"]')!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  beforeEach(() => {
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

  it("이름을 치는 동안 멀리 스크롤해도 치던 글이 남는다", () => {
    draw(4000);
    press("ArrowDown");
    press("F2");
    const input = host.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "치던 이름");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const box = host.querySelector<HTMLElement>('[role="tree"]')!;
    box.scrollTop = 64_000;
    act(() => void box.dispatchEvent(new Event("scroll")));
    expect(rows().some((r) => r.getAttribute("aria-posinset") === "2000")).toBe(true);
    expect([host.querySelector("input") === input, input.value]).toEqual([true, "치던 이름"]);
  });
});
