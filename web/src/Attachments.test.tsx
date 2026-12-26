// @vitest-environment jsdom
import { menuEntry } from "./ui.testkit";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachmentMenu, AttachmentList, type AttachmentMenuActions } from "./Attachments";
import { setLanguage, t } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "W/_첨부/그림.png";
const spies = () => ({ openAttachment: vi.fn(), replace: vi.fn(), remove: vi.fn() }) satisfies AttachmentMenuActions;

beforeEach(() => setLanguage("en"));

describe("「파일」 패널 항목 메뉴", () => {
  const labels = (path: string) => attachmentMenu(path, spies()).map((it) => (it === "-" ? "-" : it.label));

  it("이미지가 아니면 열기 · 내용 바꾸기… · 삭제(danger)", () => {
    expect(labels("W/표.pdf")).toEqual([t("common.open"), "-", t("file.replace"), "-", t("common.delete")]);
    const del = attachmentMenu(PATH, spies()).at(-1);
    expect(del !== "-" && del?.danger).toBe(true);
  });

  it("이미지는 열기 자리에 이미지의 동작이 온다", () => {
    expect(labels(PATH)).toEqual([
      t("diagram.open"),
      "-",
      t("image.copy"),
      t("image.download"),
      "-",
      t("file.openOriginal"),
      "-",
      t("file.replace"),
      "-",
      t("common.delete"),
    ]);
  });

  it('각 항목은 트리 동작을 그 경로로 부른다(삭제는 remove(path, "file"))', () => {
    const a = spies();
    for (const it of attachmentMenu(PATH, a)) if (it !== "-" && [t("diagram.open"), t("file.replace"), t("common.delete")].includes(it.label)) it.run();
    expect(a.openAttachment).toHaveBeenCalledWith(PATH);
    expect(a.replace).toHaveBeenCalledWith(PATH);
    expect(a.remove).toHaveBeenCalledWith(PATH, "file");
  });
});

describe("「파일」 패널에서 메뉴 띄우기", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const draw = (actions?: AttachmentMenuActions) =>
    act(() => root.render(<AttachmentList paths={[PATH, "W/다른.pdf"]} embedText={(p) => p} onOpen={() => undefined} actions={actions} />));
  const item = (name: string) => [...host.querySelectorAll<HTMLElement>(".attachment-item")].find((el) => el.textContent?.includes(name))!;

  it("거르기: 파일 이름의 초성으로도 찾고, 글자 그대로 맞은 것이 먼저다", () => {
    const paths = ["W/회의.png", "W/나중 ㅎㅇ.png", "W/일기.png"];
    act(() => root.render(<AttachmentList paths={paths} embedText={(p) => p} onOpen={() => undefined} />));
    const input = host.querySelector<HTMLInputElement>(".attachments-filter input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "ㅎㅇ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const shown = [...host.querySelectorAll(".attachment-item")].map((el) => el.textContent);
    expect(shown).toHaveLength(2);
    expect(shown[0]).toContain("나중 ㅎㅇ.png");
    expect(shown[1]).toContain("회의.png");
  });

  it("오른쪽 클릭 → 메뉴 → 「삭제」 가 트리의 remove 를 그 첨부 경로로 부른다", () => {
    const a = spies();
    draw(a);
    act(() => void item("그림.png").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 40 })));
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    act(() => menuEntry(t("common.delete"))!.click());
    expect(a.remove).toHaveBeenCalledWith(PATH, "file");
    expect(a.remove).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("메뉴 키로도 열린다(트리와 같이)", () => {
    const a = spies();
    draw(a);
    act(() => void item("다른.pdf").dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true })));
    act(() => menuEntry(t("file.replace"))!.click());
    expect(a.replace).toHaveBeenCalledWith("W/다른.pdf");
  });

  it("동작을 안 넘기면 메뉴를 띄우지 않고 브라우저 기본 메뉴를 막지 않는다", () => {
    draw(undefined);
    const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => void item("그림.png").dispatchEvent(ev));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(ev.defaultPrevented).toBe(false);
  });
});
