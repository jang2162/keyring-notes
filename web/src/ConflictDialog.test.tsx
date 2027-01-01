// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConflictDialog } from "./ConflictDialog";
import { setLanguage } from "./i18n";
import type { Compared } from "./noteSync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let el: HTMLElement;
let root: Root;
let now: Compared | null;
let kept: boolean;
const resolve = vi.fn<(text: string, seen: Compared) => Promise<"saved" | "changed">>();
const closed = vi.fn();
const copied = vi.fn();
beforeEach(() => {
  setLanguage("ko");
  now = { server: "가\n서버\n나\n서버만\n", hash: "h1", mine: "가\n내 글\n나\n원래\n", base: "가\n원래 글\n나\n원래\n" };
  kept = true;
  resolve.mockReset().mockResolvedValue("saved");
  closed.mockReset();
  copied.mockReset();
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
});
afterEach(async () => {
  await act(async () => root.unmount());
  el.remove();
});
const show = () =>
  act(async () =>
    root.render(
      <ConflictDialog path="W/장보기.md" local={false} load={async () => now} isKept={async () => kept} onResolve={resolve} onCopy={copied} onClose={closed} />,
    ),
  );
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => b.textContent === name);
const groups = () => [...dialog().querySelectorAll<HTMLElement>('[role="radiogroup"]')];
const choose = (at: number, name: string) =>
  act(async () => [...groups()[at]!.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name)!.click());
const chosen = () => groups().map((g) => g.querySelector('[aria-checked="true"]')?.textContent ?? null);
const press = (name: string) => act(async () => button(name)!.click());

it("다른 곳마다 고르고, 한쪽만 변경한 곳은 미리 골라 둔다. 다 골라야 저장된다", async () => {
  await show();
  expect(dialog().textContent).toContain("2곳이 다릅니다");
  expect(chosen()).toEqual([null, "서버 버전"]);
  expect(button("1곳을 더 선택하세요")!.disabled).toBe(true);
  expect(dialog().textContent).not.toContain("버전 기록에 남습니다");
  await choose(0, "둘 다");
  expect(dialog().textContent).toContain("서버 버전은 버전 기록에 남습니다.");
  await press("선택한 대로 저장");
  expect(resolve).toHaveBeenCalledWith("가\n서버\n내 글\n나\n서버만\n", now);
  expect(closed).toHaveBeenCalled();
});

it("서버의 글이 버전 기록에 없으면 남는다고 하지 않는다", async () => {
  kept = false;
  await show();
  await choose(0, "내 변경");
  expect(button("선택한 대로 저장")).toBeDefined();
  expect(dialog().textContent).not.toContain("버전 기록에 남습니다");
});

it("고르는 사이 또 바뀌었으면 저장하지 않고 새로 보인다. 그대로인 곳은 고른 것을 지킨다", async () => {
  now!.mine = "가\n내 글\n나\n내 줄\n";
  await show();
  await choose(0, "내 변경");
  await choose(1, "서버 버전");
  resolve.mockResolvedValueOnce("changed");
  now = { ...now!, server: "가\n서버\n나\n또 바뀜\n", hash: "h2" };
  await press("선택한 대로 저장");
  expect(closed).not.toHaveBeenCalled();
  expect(dialog().textContent).toContain("다시 변경되어 저장하지 않았습니다");
  expect(dialog().textContent).toContain("또 바뀜");
  expect(chosen()).toEqual(["내 변경", null]);
  await choose(1, "내 변경");
  await press("선택한 대로 저장");
  expect(resolve.mock.calls[1]![1].hash).toBe("h2");
});

it("저장하지 못하면 이유를 보이고 고른 것을 지킨다", async () => {
  await show();
  await choose(0, "내 변경");
  resolve.mockRejectedValueOnce(new Error("연결 없음"));
  await press("선택한 대로 저장");
  expect(dialog().querySelector('[role="alert"]')!.textContent).toContain("연결 없음");
  expect([closed.mock.calls.length, chosen()]).toEqual([0, ["내 변경", "서버 버전"]]);
});

it("속성에는 둘 다가 없고, 없는 쪽과 빈 줄은 글로 적는다", async () => {
  now = { server: "---\na: 1\n---\n본문\n\n\n", hash: "h", mine: "---\na: 2\nb: 3\n---\n본문\n", base: null };
  await show();
  expect(groups().map((g) => [...g.querySelectorAll('[role="radio"]')].map((r) => r.textContent))).toEqual([
    ["서버 버전", "내 변경"],
    ["서버 버전", "내 변경"],
    ["서버 버전", "내 변경", "둘 다"],
  ]);
  expect(dialog().textContent).toContain("속성: b");
  expect(dialog().textContent).toContain("(없음)");
  expect(dialog().textContent).toContain("(빈 줄 2개)");
});

it("다르지 않은 속성은 보이지 않는다. 앱이 적는 수정 시각이 섞이지 않게", async () => {
  const note = (edited: string, line: string) => `---\na: 1\nedited: ${edited}\n---\n첫 줄\n${line}\n`;
  now = { server: note("2026-01-01T00:00:00Z", "서버"), hash: "h", mine: note("2026-02-02T00:00:00Z", "내 글"), base: null };
  await show();
  expect(groups()).toHaveLength(1);
  expect(dialog().textContent).not.toMatch(/edited|a: 1/);
  expect(dialog().textContent).toContain("첫 줄");
});

it("비교하려는데 노트가 없어졌으면 닫고, 읽지 못하면 다시 시도하게 한다", async () => {
  now = null;
  await show();
  expect(closed).toHaveBeenCalled();
});

it("사본으로 저장하는 길은 그대로 있다", async () => {
  await show();
  await press("내 변경을 사본으로 저장");
  expect(copied).toHaveBeenCalled();
});
