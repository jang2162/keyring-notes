// @vitest-environment jsdom
import { NotFoundError } from "@keyring-notes/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { setLanguage, t } from "./i18n";
import { RevisionDiff, type RevisionCompare } from "./RevisionDiff";

const ask = vi.hoisted(() => vi.fn());
vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), api: { previousRevision: ask } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = (time: string, body: string) => `---\nedited: 2026-01-01T00:00:${time}Z\n---\n${body}`;

describe("이력의 변경점", () => {
  let host: HTMLElement;
  let root: Root;
  const show = (props: { rev?: string; content: string | null; current?: string; compare?: RevisionCompare }) =>
    act(async () => root.render(<RevisionDiff path="W/a.md" rev="r1" current="" compare="own" {...props} />));
  /** 더한 줄·지운 줄의 글. 묶음(ins·del)의 첫 칸은 낭독기가 읽는 말이다 */
  const texts = (kind: "ins" | "del") => [...host.querySelectorAll(kind)].flatMap((e) => [...e.children].slice(1).map((line) => line.textContent));
  const notes = () => [...host.querySelectorAll("p")].map((e) => e.textContent);

  beforeEach(() => {
    setLanguage("en");
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    ask.mockReset();
  });

  it("바로 앞 버전과 견주고, 앱이 적는 수정 시각은 변경으로 보이지 않는다", async () => {
    ask.mockResolvedValue({ path: "W/a.md", content: at("01", "하나\n둘") });
    await show({ content: at("02", "하나\n셋") });
    expect([texts("del"), texts("ins"), notes()]).toEqual([["둘"], ["셋"], []]);
  });

  it("첫 버전은 전부 추가로 보이고 그렇다고 알린다", async () => {
    ask.mockResolvedValue({ path: "W/a.md", content: null });
    await show({ content: "하나\n둘" });
    expect([texts("del"), texts("ins"), notes()]).toEqual([[], ["하나", "둘"], [t("history.noPrevious")]]);
  });

  it("이름만 바뀐 버전은 옛 경로를 알리고 내용이 같다고 한다", async () => {
    ask.mockResolvedValue({ path: "W/옛.md", content: at("01", "하나") });
    await show({ content: at("02", "하나") });
    expect(notes()).toEqual([t("history.renamedFrom", { path: "W/옛.md" }), t("history.noDiff")]);
  });

  it("지금과 견줄 때는 앞 버전을 묻지 않고, 수정 시각이 아직 없는 초안과도 바뀐 줄만 보인다", async () => {
    await show({ content: at("01", "하나"), current: "하나\n둘", compare: "now" });
    expect([texts("del"), texts("ins")]).toEqual([[], ["둘"]]);
    expect(ask).not.toHaveBeenCalled();
  });

  const legend = () => [...host.querySelectorAll(".diff-legend li")].map((e) => e.textContent);

  it("현재와 비교하면 어느 줄이 그때 것이고 복원하면 어떻게 되는지 글로 적는다", async () => {
    setLanguage("ko");
    await show({ content: "하나\n옛 줄\n셋\n", current: "하나\n새 줄\n또 새 줄\n셋\n", compare: "now" });
    expect(legend()).toEqual(["− 이 버전에만 있는 줄 1개. 복원하면 다시 생깁니다.", "+ 현재에만 있는 줄 2개. 복원하면 없어집니다."]);
    // 낭독기도 더한 줄·지운 줄이 아니라 어느 쪽 글인지 읽는다
    expect([host.querySelector("del")!.firstElementChild!.textContent, host.querySelector("ins")!.firstElementChild!.textContent]).toEqual([
      "이 버전에만 있음",
      "현재에만 있음",
    ]);
    await show({ content: "하나\n", current: "하나\n둘\n", compare: "now" });
    expect(legend()).toEqual(["+ 현재에만 있는 줄 1개. 복원하면 없어집니다."]);
  });

  it("그때 노트가 없었으면 복원 이야기를 하지 않는다", async () => {
    setLanguage("ko");
    await show({ content: null, current: "하나\n", compare: "now" });
    expect([legend(), notes()]).toEqual([[], ["이 버전에서는 노트가 없었습니다."]]);
  });

  it("이전 버전과 비교하면 그 버전이 바꾼 줄 수를 적는다", async () => {
    setLanguage("ko");
    ask.mockResolvedValue({ path: "W/a.md", content: "하나\n둘\n" });
    await show({ content: "하나\n셋\n넷\n" });
    expect(legend()).toEqual(["− 이 버전에서 삭제한 줄 1개", "+ 이 버전에서 추가한 줄 2개"]);
  });

  it("다른 버전으로 옮긴 직후에는 앞서 받은 응답과 섞어 견주지 않는다", async () => {
    ask.mockResolvedValueOnce({ path: "W/a.md", content: "하나" });
    await show({ content: "하나\n둘" });
    ask.mockReturnValueOnce(new Promise(() => undefined));
    await show({ rev: "r2", content: "아주 다른 글" });
    expect([texts("ins"), notes()]).toEqual([[], [t("common.loading")]]);
  });

  it("자동 저장에 합쳐져 사라진 버전은 첫 버전이 아니라 사라졌다고 한다(서버와 기기 볼트)", async () => {
    for (const e of [new ApiError(404, "not_found", "x", undefined, "rev_missing", { rev: "r1" }), new NotFoundError("rev_missing", { rev: "r1" })]) {
      ask.mockRejectedValueOnce(e);
      await show({ rev: e.name + String(e instanceof ApiError), content: "하나" });
      expect([texts("ins"), host.querySelector('[role="alert"]')?.textContent]).toEqual([[], t("history.versionGone")]);
    }
  });

  it("앞 버전을 받지 못하면 이유를 보인다(전부 새로 쓴 것으로 보이지 않게)", async () => {
    ask.mockRejectedValue(new Error("없음"));
    await show({ content: "하나" });
    expect(texts("ins")).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("없음");
  });
});
