// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SearchInput, TextInput } from "@develma/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLanguage } from "./i18n";
import { Modal, useCloseGuard } from "./Modal";
import { keyCapture } from "./shortcuts";
import { askBox, askButtons } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const onClose = vi.fn();
beforeEach(() => {
  setLanguage("ko");
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  onClose.mockReset();
  keyCapture.active = false;
});

/** 닫을지 묻는 일을 거치므로 다음 틱에 닫힌다 */
const escape = (o: KeyboardEventInit = {}) =>
  act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...o })));
const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const box = () => document.querySelector<HTMLElement>('[role="dialog"]')!;

function Search() {
  const [q, setQ] = useState("테마");
  return <SearchInput aria-label="찾기" value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} />;
}

describe("큰 창의 Esc", () => {
  const show = () =>
    act(() =>
      root.render(
        <Modal title="설정" onClose={onClose} nav={<Search />} head={<TextInput aria-label="머리" />}>
          <TextInput aria-label="본문" />
        </Modal>,
      ),
    );

  it("포커스가 상자에 있으면 바로 닫는다", async () => {
    show();
    expect(box().contains(document.activeElement)).toBe(true);
    await escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each(["머리", "본문"])("%s의 입력칸에서는 칸에서 나오고, 한 번 더 눌러야 닫힌다", async (at) => {
    show();
    act(() => field(at).focus());
    await escape();
    expect([onClose.mock.calls.length, document.activeElement === box()]).toEqual([0, true]);
    await escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("목록의 검색칸은 글을 지우고, 비어 있으면 칸에서 나오고, 그다음에 닫힌다", async () => {
    show();
    act(() => field("찾기").focus());
    await escape();
    expect([field("찾기").value, document.activeElement === field("찾기"), onClose.mock.calls.length]).toEqual(["", true, 0]);
    await escape();
    expect([document.activeElement === box(), onClose.mock.calls.length]).toEqual([true, 0]);
    await escape();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("한글을 조합하는 중이거나 단축키를 받는 중이면 아무 일도 없다", async () => {
    show();
    act(() => field("본문").focus());
    await escape({ isComposing: true });
    keyCapture.active = true;
    await escape();
    expect([document.activeElement === field("본문"), onClose.mock.calls.length]).toEqual([true, 0]);
  });

  it("포커스를 쥔 것이 사라져 갈 곳을 잃은 직후에도 닫힌다", async () => {
    show();
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    await escape();
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("닫으면 안 되는 상태", () => {
  const Guard = () => (useCloseGuard({ kind: "confirm", reason: "토큰을 저장했나요?" }), null);
  it.each(["lg", "md", "sheet"] as const)("%s 창은 묻고 나서 닫는다", async (size) => {
    act(() =>
      root.render(
        <Modal title="설정" size={size} onClose={onClose}>
          <Guard />
        </Modal>,
      ),
    );
    const close = () => act(async () => box().querySelector<HTMLButtonElement>('button[aria-label="닫기"]')!.click());
    await close();
    expect([onClose.mock.calls.length, askBox()?.textContent]).toEqual([0, expect.stringContaining("토큰을 저장했나요?")]);
    await act(async () => askButtons()[0].click());
    expect([onClose.mock.calls.length, askBox()]).toEqual([0, null]);
    await close();
    await act(async () => askButtons().at(-1)!.click());
    expect(onClose).toHaveBeenCalledOnce();
  });
});
