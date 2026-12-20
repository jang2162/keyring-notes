// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FocusBar, focusStatus, useFocusMode, type FocusMode } from "./FocusMode";
import { setLanguage } from "./i18n";
import css from "./styles.css?raw";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let mode: FocusMode;
function Probe({ available }: { available: boolean }) {
  mode = useFocusMode(available);
  return null;
}
const render = (available: boolean) => act(() => root.render(<Probe available={available} />));
const esc = (target: EventTarget = document.body, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(e));
  return e;
};

beforeEach(() => {
  setLanguage("en");
  document.body.innerHTML = '<div id="app"></div>';
  root = createRoot(document.getElementById("app")!);
  render(true);
});
afterEach(() => act(() => root.unmount()));

describe("집중 모드 켜고 끄기", () => {
  it("처음에는 꺼져 있고, 같은 명령과 Esc 로 나간다", () => {
    expect(mode.on).toBe(false);
    act(() => mode.toggle());
    expect(mode.on).toBe(true);
    act(() => mode.toggle());
    expect(mode.on).toBe(false);
    act(() => mode.toggle());
    expect(esc().defaultPrevented).toBe(true);
    expect(mode.on).toBe(false);
  });

  it("꺼져 있으면 Esc 를 건드리지 않는다", () => expect(esc().defaultPrevented).toBe(false));

  it("마지막 탭을 닫으면 나가고, 다시 노트를 열어도 켜지지 않는다", () => {
    act(() => mode.toggle());
    render(false);
    expect(mode.on).toBe(false);
    render(true);
    expect(mode.on).toBe(false);
  });

  it("다른 창·메뉴·자동 완성·찾기가 떠 있으면 Esc 는 그쪽 것이다 — 같은 키에 먼저 닫혀 사라져도", () => {
    act(() => mode.toggle());
    for (const html of [
      '<div class="kmodal-backdrop"></div>',
      '<div class="modal-backdrop"></div>',
      '<div class="menu"></div>',
      '<div role="dialog"></div>',
      '<div class="cm-tooltip-autocomplete"></div>',
      '<div class="find-bar"></div>',
    ]) {
      const box = document.createElement("div");
      box.innerHTML = html;
      document.body.append(box);
      const close = () => box.remove();
      document.addEventListener("keydown", close, { once: true });
      esc();
      expect(box.isConnected).toBe(false);
      expect(mode.on, html).toBe(true);
    }
    esc();
    expect(mode.on).toBe(false);
  });

  it("누가 이미 쓴 Esc(편집기의 선택 풀기), 입력칸의 Esc, 한글 조합 중의 Esc 로는 나가지 않는다", () => {
    act(() => mode.toggle());
    const used = document.createElement("div");
    used.addEventListener("keydown", (e) => e.preventDefault());
    const input = document.createElement("input");
    document.body.append(used, input);
    esc(used);
    esc(input);
    esc(document.body, { isComposing: true });
    esc(document.body, { keyCode: 229 });
    expect(mode.on).toBe(true);
  });
});

describe("집중 모드의 윗줄", () => {
  const line = (id: string) => ({ id, text: id, kind: "warn" as const });
  it("저장·오프라인·보낼 변경·동기화는 보이고 검토 대기는 뺀다", () =>
    expect(focusStatus(["save", "offline", "outbox", "sync", "review-waiting"].map(line)).map((l) => l.id)).toEqual(["save", "offline", "outbox", "sync"]));

  it("상태와 나가기 단추가 있다", () => {
    const html = renderToStaticMarkup(<FocusBar status={[{ ...line("save"), run: () => undefined }, line("offline")]} onLeave={() => undefined} />);
    expect(html).toContain('aria-label="Leave focus mode"');
    expect(html).toMatch(/<button[^>]*class="status-item warn"[^>]*>save</);
    expect(html).toMatch(/<span class="status-item warn">offline</);
  });

  it("신호등 자리만큼 비켜 앉는다", () => expect(css).toMatch(/\.focus-bar \{[^}]*max\(var\(--sp-2\), var\(--lights-w\)\)/));
});
