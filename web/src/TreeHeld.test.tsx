// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultNode } from "@keyring-notes/core";
import type { Held } from "./heldNode";
import { setLanguage } from "./i18n";
import { Tree, type TreeActions } from "./Tree";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const node = (path: string): VaultNode => ({ path, name: path.split("/").pop()!, note: `${path}.md`, children: [], attachments: [] }) as unknown as VaultNode;

/** 메뉴나 이름 칸을 띄운 동안 W/a 가 to 로 갔다(null: 없어졌거나 다른 노트가 됐다) */
describe("트리에서 띄운 것은 그사이 옮겨진 노드를 따라간다", () => {
  let root: Root;
  let el: HTMLElement;
  const acts = {
    newChild: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(async () => true),
    move: vi.fn(),
    setFolder: vi.fn(),
    setChildSort: vi.fn(),
    copyPath: vi.fn(),
    moveTo: vi.fn(),
    reorder: vi.fn(),
    pickIcon: vi.fn(),
    duplicate: vi.fn(),
    canMove: vi.fn((_path: string) => true),
  };
  let to: string | null;
  const draw = () => {
    const hold = (path: string): Held => ({
      at: () => (path === "W/a" && to !== null ? to : path),
      now: async () => (path === "W/a" ? to : path),
      lock: () => null,
    });
    const actions = {
      ...acts,
      hold,
      holdMenu: hold,
      still: (held: Held) => held.now(),
      pinned: () => false,
    } as unknown as TreeActions;
    act(() =>
      root.render(
        <Tree
          nodes={[node("W/a"), node("W/c")]}
          root="W"
          current={null}
          prefs={{ treeAttachments: "show" } as Parameters<typeof Tree>[0]["prefs"]}
          actions={actions}
          storageKey="k"
          rootSort="custom"
        />,
      ),
    );
  };
  const row = (path: string) => el.querySelector<HTMLElement>(`[data-key="${path}"]`)!;
  const pick = async (label: string) => {
    const item = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((b) => b.textContent!.includes(label))!;
    await act(async () => item.click());
  };
  const menu = () => act(() => void row("W/a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));

  const drag = (type: string, at: HTMLElement) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: { setData: () => undefined, effectAllowed: "", dropEffect: "" } });
    act(() => void at.dispatchEvent(e));
  };

  beforeEach(() => {
    setLanguage("ko");
    vi.clearAllMocks();
    to = "W/a";
    el = document.body.appendChild(document.createElement("div"));
    root = createRoot(el);
    draw();
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  it.each([
    ["하위 노트", () => acts.newChild, ["W/b"]],
    ["이동", () => acts.moveTo, ["W/b", "node"]],
    // 지금 자리를 묻기 전에 지울 것을 쥐어야 하므로 쥔 노드째 넘긴다(Workspace.tsx 의 deleteNode)
    ["삭제", () => acts.remove, ["W/b", "node", expect.objectContaining({ now: expect.anything() })]],
    // 메뉴를 열 때 본 노트에만 적으므로 쥔 노드째 넘긴다(Workspace.tsx 의 setField)
    ["폴더로 사용", () => acts.setFolder, [expect.objectContaining({ now: expect.anything() }), true]],
    ["아이콘", () => acts.pickIcon, [expect.objectContaining({ now: expect.anything() }), expect.anything()]],
    ["복제", () => acts.duplicate, [expect.objectContaining({ note: "W/b.md" })]],
    ["경로 복사", () => acts.copyPath, ["W/b.md"]],
  ])("메뉴의 「%s」", async (label, action, args) => {
    menu();
    to = "W/b";
    draw();
    await pick(label);
    expect(action()).toHaveBeenCalledExactlyOnceWith(...args);
  });

  it("없어졌거나 다른 노트가 됐으면 하지 않는다", async () => {
    for (const [label, action] of [
      ["하위 노트", acts.newChild],
      ["복제", acts.duplicate],
    ] as const) {
      menu();
      to = null;
      await pick(label);
      expect(action).not.toHaveBeenCalled();
      to = "W/a";
    }
  });

  it("하위 노트 정렬 메뉴", async () => {
    menu();
    await pick("하위 노트 정렬");
    to = "W/b";
    draw();
    await act(async () => document.querySelectorAll<HTMLElement>('[role^="menuitem"]')[1].click());
    expect(acts.setChildSort).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: "W/b" }), expect.anything());
  });

  it("이름 칸", async () => {
    menu();
    await pick("이름 바꾸기");
    const input = el.querySelector<HTMLInputElement>(".tree-rename input")!;
    to = "W/b";
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "새 이름");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // 옮긴 뒤 트리가 아직 옛 줄을 보이는 동안 확정했다
    await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(acts.rename).toHaveBeenCalledExactlyOnceWith("W/b", "node", "새 이름");
  });

  it("이름을 치거나 끄는 동안 없어졌거나 다른 노트가 됐으면 하지 않는다", async () => {
    menu();
    await pick("이름 바꾸기");
    const input = el.querySelector<HTMLInputElement>(".tree-rename input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "새 이름");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    to = null;
    await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(acts.rename).not.toHaveBeenCalled();

    to = "W/a";
    drag("dragstart", row("W/a"));
    to = null;
    drag("drop", row("W/c"));
    await act(async () => undefined);
    expect(acts.move).not.toHaveBeenCalled();
  });

  it("끌어 놓기", async () => {
    drag("dragstart", row("W/a"));
    to = "W/b";
    drag("drop", row("W/c"));
    await act(async () => undefined);
    expect(acts.move).toHaveBeenCalledExactlyOnceWith("W/b", "node", "W/c");

    // 행의 아래 가장자리에 놓으면 순서를 바꾼다
    to = "W/a";
    drag("dragstart", row("W/a"));
    to = "W/b";
    row("W/c").getBoundingClientRect = () => ({ top: -100, height: 100 }) as DOMRect;
    drag("drop", row("W/c"));
    expect(acts.reorder).toHaveBeenCalledExactlyOnceWith("W/b", null);
  });

  it("옮기지 못하는 노드는 이름 칸도 옮길 곳 고르기도 띄우지 않는다", async () => {
    acts.canMove.mockReturnValue(false);
    menu();
    await pick("이름 바꾸기");
    expect(acts.canMove).toHaveBeenLastCalledWith("W/a");
    expect(el.querySelector("input")).toBeNull();
    acts.canMove.mockReturnValue(true);
    menu();
    await pick("이름 바꾸기");
    expect(el.querySelector("input")).not.toBeNull();
  });

  it("마우스가 올라간 줄은 직접 표시하고, 끌기 시작하면 푼다(Safari 는 끄는 동안 지나온 줄의 :hover 를 남긴다)", () => {
    const over = () => [...el.querySelectorAll("[data-hover]")].map((r) => r.getAttribute("data-key"));
    const point = (type: string, at: Element) => act(() => void at.dispatchEvent(new MouseEvent(type, { bubbles: true })));
    point("pointermove", row("W/a").querySelector(".tree-name")!);
    expect(over()).toEqual(["W/a"]);
    point("pointermove", row("W/c"));
    expect(over()).toEqual(["W/c"]);
    drag("dragstart", row("W/c"));
    expect(over()).toEqual([]);
    // 끄는 중에 온 포인터 이벤트는 치지 않는다
    point("pointermove", row("W/a"));
    expect(over()).toEqual([]);
    drag("dragend", row("W/c"));
    point("pointermove", row("W/a"));
    expect(over()).toEqual(["W/a"]);
    // React 는 pointerleave 를 pointerout 으로 듣는다
    act(() => void row("W/a").dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    expect(over()).toEqual([]);
  });
});
