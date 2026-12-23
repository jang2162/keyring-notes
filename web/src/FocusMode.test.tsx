// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FocusBar, focusStatus, otherSaveIssue, useFocusMode, type FocusMode } from "./FocusMode";
import { setLanguage } from "./i18n";
import { docKeyOf, setConflict, setDraft, setSave, upsertDoc, type DocStore } from "./openDocs";
import { openIn, paneOf, splitPane, type Layout } from "./panes";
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
      '<section role="alertdialog"><span class="ask-dialog"></span></section>',
      '<div role="menu"></div>',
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

describe("집중 모드에서 다른 노트의 저장 문제", () => {
  const FAIL = { kind: "error", message: "500" } as const;
  const opened = (...paths: string[]): DocStore =>
    paths.reduce<DocStore>((s, path) => upsertDoc(s, { path, saved: "글", hash: "h", draft: "글", generated: false }), {});
  const edited = (s: DocStore, path: string) => setDraft(s, path, "고친 글", docKeyOf(s[path].doc));
  const failed = (s: DocStore, path: string) => setSave(edited(s, path), path, FAIL);
  const conflicted = (s: DocStore, path: string) => setSave(setConflict(edited(s, path), path, { currentHash: "x" }), path, { kind: "conflict" });
  /** 지금 배치에서 초점 있는 노트 */
  const current = (l: Layout) => paneOf(l, l.focused)?.active ?? null;

  it("칸 둘: 오른쪽 칸의 저장이 실패한 채 왼쪽 칸으로 가면 보이고, 돌아오면 그 노트의 상태가 맡는다", () => {
    const one = openIn({ root: null, focused: "" } as Layout, "", "W/a.md");
    const left = one.focused;
    const two = splitPane(one, left, "right", "W/b.md");
    const docs = failed(opened("W/a.md", "W/b.md"), "W/b.md");
    expect(current(two)).toBe("W/b.md");
    expect(otherSaveIssue(docs, current(two))).toBeNull();
    expect(otherSaveIssue(docs, current({ ...two, focused: left }))).toEqual({ path: "W/b.md", state: "failed", more: 0 });
  });

  it("배경 탭: 같은 칸의 다른 탭으로 가도 충돌이 보인다", () => {
    const one = openIn({ root: null, focused: "" } as Layout, "", "W/a.md");
    const tabs = openIn(one, one.focused, "W/b.md", { newTab: true });
    expect(otherSaveIssue(conflicted(opened("W/a.md", "W/b.md"), "W/a.md"), current(tabs))).toEqual({ path: "W/a.md", state: "conflict", more: 0 });
  });

  it("여럿이면 충돌을 먼저 하나 보이고 나머지는 개수로, 초점 있는 노트는 세지 않는다", () => {
    const docs = failed(conflicted(failed(opened("W/a.md", "W/b.md", "W/c.md"), "W/a.md"), "W/b.md"), "W/c.md");
    expect(otherSaveIssue(docs, "W/none.md")).toEqual({ path: "W/b.md", state: "conflict", more: 2 });
    expect(otherSaveIssue(docs, "W/b.md")).toEqual({ path: "W/a.md", state: "failed", more: 1 });
  });

  it("편집 중·저장 중·저장됨·기기에 저장함은 문제가 아니다", () => {
    let docs = edited(opened("W/a.md", "W/b.md", "W/c.md"), "W/a.md");
    docs = setSave(edited(docs, "W/b.md"), "W/b.md", { kind: "saving" });
    docs = setSave(docs, "W/c.md", { kind: "queued" });
    expect(otherSaveIssue(docs, null)).toBeNull();
    // 실패한 뒤 글을 저장본으로 되돌렸으면 잃을 것이 없다
    expect(otherSaveIssue(setSave(opened("W/a.md"), "W/a.md", FAIL), null)).toBeNull();
  });

  const draw = (more: number, onOther = () => undefined as void) => {
    const other = { path: "W/회의록.md", state: "failed" as const, more };
    act(() => root.render(<FocusBar status={[]} other={other} otherName="회의록" onOther={onOther} onLeave={() => undefined} />));
    return document.querySelector<HTMLButtonElement>("button.focus-other")!;
  };
  it("윗줄에 이름·상태·나머지 개수를 보이고 누르면 그 노트로 간다", () => {
    let went = 0;
    const b = draw(2, () => void went++);
    expect([...b.children].map((c) => c.textContent)).toEqual(["회의록", "Not saved", "and 2 more"]);
    expect(b.classList.contains("error")).toBe(true);
    act(() => b.click());
    expect(went).toBe(1);
    expect(draw(0).children).toHaveLength(2);
  });

  it("긴 이름은 이름만 줄인다: 상태·개수·나가기 단추는 줄지 않는다", () => {
    expect(css).toMatch(/\.focus-other-name \{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;/);
    expect(css).toMatch(/\.focus-other > :not\(\.focus-other-name\) \{[^}]*flex: none;/);
    expect(css).toMatch(/\.focus-bar > \.icon-btn \{[^}]*flex: none;/);
  });
});
