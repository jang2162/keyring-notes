// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ListChecks } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { IconButton, Menu } from "./ui";
import { blockFocusOutside, menuEntry } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  setLanguage("ko");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("아이콘 단추", () => {
  const button = (props: Partial<Parameters<typeof IconButton>[0]>) => {
    act(() => root.render(<IconButton icon={ListChecks} label="검토" onClick={() => undefined} {...props} />));
    return host.querySelector("button")!;
  };

  it("눌림·개수를 알리고, 글이 붙은 레일 단추도 같다", () => {
    for (const showLabel of [false, true]) {
      const b = button({ active: true, badge: 3, showLabel });
      expect([b.getAttribute("aria-pressed"), b.getAttribute("aria-label")]).toEqual(["true", "검토"]);
      expect(b.textContent).toContain("3");
      expect(button({ badge: 0, showLabel }).textContent).not.toContain("0");
    }
  });

  it("못 쓰는 단추는 눌러도 아무 일이 없고, 까닭을 앱의 툴팁에 넘긴다", () => {
    const onClick = vi.fn();
    const b = button({ disabled: true, why: "워크스페이스가 있어야 합니다", onClick });
    act(() => b.click());
    expect(onClick).not.toHaveBeenCalled();
    expect([b.disabled, b.getAttribute("aria-disabled"), b.dataset.tipWhy]).toEqual([false, "true", "워크스페이스가 있어야 합니다"]);
  });
});

describe("메뉴의 켜고 끄는 항목", () => {
  // 부품이 ✓ 의 자리를 비우므로 앱이 빈 아이콘 자리를 또 두면 그 줄만 들여 써진다
  it("아이콘이 있는 메뉴에서도 앞자리가 하나뿐이다", () => {
    const items = [
      { label: "복제", icon: ListChecks, run: () => undefined },
      { label: "경로 복사", run: () => undefined },
      { label: "폴더로 쓰기", checked: false, checkKind: "checkbox" as const, run: () => undefined },
    ];
    act(() => root.render(<Menu at={{ x: 0, y: 0 }} items={items} onClose={() => undefined} />));
    expect(items.map((it) => menuEntry(it.label)!.querySelectorAll(':scope > [aria-hidden="true"]').length)).toEqual([1, 1, 1]);
  });
});

describe("좌표로 여는 메뉴", () => {
  let unblock: () => void;
  beforeEach(() => (unblock = blockFocusOutside()));
  afterEach(() => unblock());

  const focused = vi.fn();
  function Rows() {
    const [at, setAt] = useState<{ x: number; y: number; row: string } | null>(null);
    const input = useRef<HTMLInputElement>(null);
    return (
      <div tabIndex={0}>
        {["가", "나"].map((row) => (
          <p key={row} id={row} onContextMenu={(e) => (e.preventDefault(), setAt({ x: 1, y: 2, row }))}>
            {row}
          </p>
        ))}
        <input ref={input} />
        {at && (
          <Menu
            at={at}
            onClose={() => setAt(null)}
            items={[
              {
                label: `${at.row} 이름 바꾸기`,
                run: () => {
                  input.current!.focus();
                  focused(document.activeElement === input.current, document.querySelector('[role="menu"]'));
                },
              },
            ]}
          />
        )}
      </div>
    );
  }
  const openAt = (el: Element) => act(() => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));

  it("고른 일은 메뉴가 사라진 뒤, 누른 그 자리에서 바로 한다(포커스가 막히지 않고 클립보드도 쓸 수 있다)", () => {
    act(() => root.render(<Rows />));
    openAt(document.getElementById("가")!);
    act(() => menuEntry("가 이름 바꾸기")!.click());
    expect(focused).toHaveBeenCalledExactlyOnceWith(true, null);
  });

  it("창이 물러나거나 크기가 바뀌면 닫는다", () => {
    act(() => root.render(<Rows />));
    for (const type of ["blur", "resize"]) {
      openAt(document.getElementById("가")!);
      expect(menuEntry("가 이름 바꾸기")).toBeDefined();
      act(() => void window.dispatchEvent(new Event(type)));
      expect(document.querySelector('[role="menu"]')).toBeNull();
    }
  });

  it("떠 있을 때 다른 줄을 오른쪽으로 누르면 그 줄의 메뉴가 뜬다", async () => {
    act(() => root.render(<Rows />));
    openAt(document.getElementById("가")!);
    // jsdom 은 배치를 모른다. 막 아래의 그 줄을 알려 준다
    document.elementFromPoint = () => document.getElementById("나");
    openAt(document.body);
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await act(() => vi.waitFor(() => expect(menuEntry("나 이름 바꾸기")).toBeDefined()));
    expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
  });
});
