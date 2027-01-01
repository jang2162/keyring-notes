// @vitest-environment jsdom
import { vaultText } from "@keyring-notes/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitInfo } from "./api";
import { HistoryList } from "./HistoryList";
import { setLanguage, t } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const KO = vaultText("ko").commit;
const EN = vaultText("en").commit;
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).toISOString();
const commit = (rev: string, date: string, message: string, author = "me"): CommitInfo => ({ rev, date, message, author, email: "" });

describe("버전 목록", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    setLanguage("ko");
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 31, 20) });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });
  const show = (commits: CommitInfo[], onPick: (c: CommitInfo) => void = () => undefined) =>
    act(() => root.render(<HistoryList commits={commits} current="b" onPick={onPick} />));
  const days = () =>
    [...host.querySelectorAll("section")].map((s) => [s.querySelector("p")!.textContent, [...s.querySelectorAll("li")].map((li) => li.textContent)]);

  it("날마다 묶고 시각을 먼저 보인다. 오늘은 오늘이라고 적고, 다른 해에는 해도 적는다", () => {
    show([
      commit("a", at(31, 19), KO.modify("W/a.md")),
      commit("b", at(31, 9), EN.modify("W/a.md"), "봇"),
      commit("c", at(30, 9), KO.modify("W/옛 이름.md")),
      commit("d", "2025-03-02T03:05:00Z", KO.create("W/a.md")),
    ]);
    expect(days()).toEqual([
      ["오늘", ["오후 7:05나", "오전 9:05봇"]],
      ["12월 30일 (수)", ["오전 9:05나"]],
      [expect.stringContaining("2025"), [expect.stringMatching(/나 · 생성$/)]],
    ]);
  });

  it("고친 것 말고 다른 일은 무엇인지 적는다", () => {
    show([
      commit("a", at(31, 5), KO.append("W/a.md"), "봇"),
      commit("b", at(31, 4), KO.move("W/b.md", "W/a.md")),
      commit("c", at(31, 3), KO.restore("W/a.md", "abc1234")),
      commit("d", at(31, 2), "회의 내용 정리", "봇"),
      commit("e", at(31, 1), KO.outside, "system"),
    ]);
    expect(days()[0]![1]).toEqual([
      "오전 5:05봇 · 끝에 추가",
      "오전 4:05나 · 이동: W/b.md → W/a.md",
      "오전 3:05나 · 복원: W/a.md @ abc1234",
      "오전 2:05봇 · 회의 내용 정리",
      `오전 1:05${KO.outside}`,
    ]);
  });

  it("보고 있는 버전을 표시하고, 누르면 그 버전을 준다", () => {
    const picked: string[] = [];
    show([commit("a", at(31, 5), KO.modify("x")), commit("b", at(31, 4), KO.modify("x"))], (c) => void picked.push(c.rev));
    expect([...host.querySelectorAll("[aria-current]")].map((e) => e.textContent)).toEqual(["오전 4:05나"]);
    act(() => host.querySelector<HTMLElement>(".history-list button")!.click());
    expect(picked).toEqual(["a"]);
  });

  it("없으면 없다고 한다", () => {
    show([]);
    expect(host.textContent).toBe(t("history.none"));
  });
});
