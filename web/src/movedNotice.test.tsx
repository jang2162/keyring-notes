// @vitest-environment jsdom
import { Toasts } from "./toast";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { toastMoved } from "./movedNotice";
import source from "./Workspace.tsx?raw";

let root: ReturnType<typeof createRoot>;
let box: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  setLanguage("ko");
  box = document.createElement("div");
  root = createRoot(box);
  act(() => root.render(<Toasts />));
});
afterEach(() => {
  act(() => vi.runAllTimers());
  act(() => root.unmount());
  vi.useRealTimers();
});
const alerts = () => [...document.querySelectorAll<HTMLElement>('[role="region"] [role="alert"]')];
const shown = () => alerts().map((e) => [...e.children].map((x) => x.textContent).join(" "));
/** 사람이 닫는 길 */
const closeAll = () => act(() => document.querySelector<HTMLElement>('[role="alertdialog"] button[aria-label="닫기"]')!.click());

describe("이동을 마친 알림", () => {
  it("남은 링크가 없으면 잠시 뒤 사라진다", () => {
    act(() => toastMoved(["옮겼습니다.", ""], []));
    expect(shown()).toEqual(["옮겼습니다."]);
    act(() => vi.advanceTimersByTime(60_000));
    expect(shown()).toEqual([]);
  });

  it("이름마다 글의 방향을 격리하고, 글자는 더하지 않는다", () => {
    act(() => toastMoved(["שלום, 나 을(를) 옮겼습니다."], ["W/שלום.md", "W/나.md"]));
    expect(shown()).toEqual(["שלום, 나 을(를) 옮겼습니다. 노트 2개에 이전 이름의 링크가 남았습니다(שלום, 나)."]);
    expect([...document.querySelectorAll('[role="alert"] bdi')].map((e) => e.textContent)).toEqual(["שלום", "나"]);
    closeAll();
  });

  it("옛 이름의 링크가 남은 노트가 있으면 이름을 알리고 닫을 때까지 둔다", () => {
    act(() => toastMoved(["옮겼습니다."], ["W/가.md", "W/나.md", "W/다.md", "W/라.md"]));
    act(() => vi.advanceTimersByTime(3_600_000));
    expect(shown()).toEqual(["옮겼습니다. 노트 4개에 이전 이름의 링크가 남았습니다(가, 나, 다 등)."]);
    closeAll();
    expect(shown()).toEqual([]);
  });
});

/** Workspace 의 함수 하나의 원문(같은 들여쓰기로 닫히는 데까지) */
function body(name: string): string {
  const found = new RegExp(`^( +)(?:const ${name} = async|async ${name}) ?\\([^]*?\\n\\1\\}[,;]`, "m").exec(source);
  expect(found, name).not.toBeNull();
  return found![0];
}

/** Workspace 는 통째로 그려 시험하기에 커서 원문으로 지킨다. 동작은 브라우저에서 본다 */
describe("이름 바꾸기와 옮기기(Workspace.tsx)", () => {
  it("「되돌리기」 가 부르는 함수는 옮기던 때의 목록을 붙잡지 않는다", () => {
    for (const name of ["moveNodeTo", "moveAttachment"]) {
      expect(body(name), name).toContain("resolverRef.current.paths");
      expect(body(name), name).not.toMatch(/\bresolver\.paths|\bfileView\b/);
    }
  });

  it("이동을 부르는 길은 모두 남은 링크를 알린다", () => {
    const moves = /\bapi\.(?:move|moveNode|moveFiles)\(/g;
    const places = ["moveNodeTo", "moveAttachment", "runMigration", "rename"];
    for (const name of places) expect(body(name), name).toMatch(/toastMoved\([^]*(?:linksLeft|\bleft\b)/);
    const count = (s: string) => s.match(moves)?.length ?? 0;
    expect(places.reduce((n, name) => n + count(body(name)), 0)).toBe(count(source));
  });
});
