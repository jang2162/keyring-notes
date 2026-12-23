// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { Properties } from "./Properties";

const NOTE = "---\n제목: 옛 제목\ntags: [하나]\n쪽수: 3\n날: 2026-01-02\n다 읽음: false\n---\n본문\n";

let root: Root;
let box: HTMLElement;
/** 화면의 초안. 잠금은 다른 곳에서 바뀐다 */
let now = { draft: NOTE, locked: false, note: 1, fixed: false };

const draw = (next: Partial<typeof now> = {}) =>
  act(() => {
    now = { ...now, ...next };
    root.render(
      <Properties
        content={now.draft}
        stats={[]}
        locked={now.locked}
        readOnly={now.fixed}
        key={now.note}
        onChange={(draft) => {
          now = { ...now, draft };
        }}
      />,
    );
  });
/** 값 칸. 목록이면 더하는 칸 */
const field = (name: string) => box.querySelector<HTMLInputElement>(`input[aria-label="${name}"], input[aria-label="${name}에 추가"]`);
const write = (name: string, value: string) =>
  act(() => {
    const el = field(name)!;
    el.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
const usable = (name: string) => !!field(name) && !field(name)!.disabled;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage("ko");
  now = { draft: NOTE, locked: false, note: 1, fixed: false };
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  draw();
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("속성 칸에 쓰던 중에 잠기면", () => {
  it.each([
    ["제목", "새 [[W/글]]", "제목: "],
    ["tags", "둘", "둘"],
    ["쪽수", "42", "쪽수: 42"],
  ])("%s: 칸을 떠날 때 값을 넘기고 그다음에 막는다", (name, value, line) => {
    write(name, value);
    draw({ locked: true });
    expect(usable(name)).toBe(true);
    expect(field(name)!.value).toBe(value);
    act(() => field(name)!.blur());
    draw();
    expect(now.draft).toContain(line);
    expect(now.draft).toContain(value);
    for (const n of ["제목", "tags", "쪽수"]) expect(usable(n), n).toBe(false);
    draw({ locked: false });
    for (const n of ["제목", "tags", "쪽수"]) expect(usable(n), n).toBe(true);
  });

  it("목록에서 Enter 로 값을 넘기면 칸에 포커스가 남아 있어도 막는다", () => {
    write("tags", "둘");
    draw({ locked: true });
    act(() => void field("tags")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    draw();
    expect(now.draft).toContain("둘");
    expect(field("tags")).toBeNull();
  });

  it("속성 이름을 고치던 중이어도 같다", () => {
    const key = () => box.querySelector<HTMLInputElement>(".prop-key input")!;
    act(() => key().focus());
    key().value = "새 이름";
    draw({ locked: true });
    expect(key().disabled).toBe(false);
    act(() => key().blur());
    draw();
    expect(now.draft).toContain("새 이름: 옛 제목");
    expect(key().disabled).toBe(true);
  });

  it("치던 칸이 없으면 바로 막는다. 체크 상자는 누를 때 값을 넘기므로 기다리지 않는다", () => {
    draw({ locked: true });
    expect(usable("제목")).toBe(false);
    draw({ locked: false });
    act(() => field("다 읽음")!.focus());
    draw({ locked: true });
    expect(usable("제목")).toBe(false);
  });

  it("잠긴 다른 노트로 바뀌었거나 옛 판을 보는 것이면 기다리지 않는다 — 앞 노트에 치던 값이 들어간다", () => {
    write("제목", "앞 노트의 글");
    draw({ locked: true, note: 2 });
    expect(usable("제목")).toBe(false);
    draw({ locked: false, note: 1 });
    write("제목", "쓰던 글");
    draw({ fixed: true });
    expect(usable("제목")).toBe(false);
  });
});
