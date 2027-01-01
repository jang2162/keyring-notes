// @vitest-environment jsdom
import { parseWidget, runWidget, type DocMeta } from "@keyring-notes/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WidgetResult } from "./api";
import { setLanguage } from "./i18n";
import { QueryForm } from "./QueryForm";
import { blockFocusOutside } from "./ui.testkit";
import { forgetWidgets, Widget } from "./Widget";

const { properties, widget } = vi.hoisted(() => ({ properties: vi.fn<() => Promise<unknown>>(), widget: vi.fn<(source: string) => Promise<unknown>>() }));
vi.mock("./api", async (original) => ({ ...(await original<typeof import("./api")>()), api: { properties, widget } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let restoreFocus: () => void;
let done: string[];
let docs: DocMeta[];
const doc = (path: string, frontmatter: Record<string, unknown>) =>
  ({ path, title: path.split("/").at(-1)!.slice(0, -3), frontmatter, tags: [], links: [], tasks: [], mtime: 1, size: 1 }) as unknown as DocMeta;

beforeEach(() => {
  setLanguage("ko");
  restoreFocus = blockFocusOutside();
  done = [];
  docs = [
    doc("업무/가.md", { 상태: "완료", 담당: "민지", rank: "a" }),
    doc("업무/나.md", { 상태: "할 일", 담당: "준호", 마감: "2027-01-03" }),
    doc("업무/다.md", { 상태: "진행" }),
    doc("개인/라.md", { "종류: 큰,것": "책 [1]" }),
  ];
  properties.mockImplementation(async () => [...new Set(docs.flatMap((d) => Object.keys(d.frontmatter ?? {})))].map((key) => ({ key, count: 1, values: [] })));
  widget.mockImplementation(async (source) => runWidget(parseWidget(source), docs, []) as unknown as WidgetResult);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  restoreFocus();
  await act(async () => root.unmount());
  forgetWidgets();
  document.body.replaceChildren();
});

const open = (source: string | null, here = "업무", kind: "kanban" | "table" = "kanban") =>
  act(async () =>
    root.render(
      <QueryForm kind={kind} source={source} folders={["업무", "개인"]} here={here} onClose={() => undefined} onDone={(text) => void done.push(text)} />,
    ),
  );
const submit = () => act(async () => [...document.querySelectorAll<HTMLButtonElement>(".query-side button")].at(-1)!.click());
const pick = (at: number, value: string) =>
  act(async () => {
    const el = document.querySelectorAll<HTMLSelectElement>(".query-side select")[at]!;
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });

describe("보드와 표를 고르는 창", () => {
  it("아무것도 고르지 않아도 폴더의 속성으로 칸을 나눈 보드가 된다", async () => {
    await open(null);
    await submit();
    expect(parseWidget(done[0]!)).toMatchObject({ type: "kanban", from: ["업무"], group: "상태", lanes: ["할 일", "진행", "완료"], show: ["담당", "마감"] });
  });

  it("속성 이름에 쉼표, 콜론, 대괄호가 있어도 읽은 것과 같은 글이 된다", async () => {
    await open(null, "개인");
    await submit();
    expect(parseWidget(done[0]!)).toMatchObject({ from: ["개인"], group: "종류: 큰,것", lanes: ["책 [1]"] });
  });

  it("고치다 폴더를 바꿔도 적어 둔 조건은 남고, 노트의 수도 그 조건으로 센다", async () => {
    await open('type: kanban\nfrom: 개인\nwhere: "상태 != 완료"\ngroup: 상태');
    await pick(0, "업무");
    expect(document.querySelector(".query-side")!.textContent).toContain("노트 2개");
    await submit();
    expect(done[0]).toContain('where: "상태 != 완료"');
    expect(parseWidget(done[0]!)).toMatchObject({ from: ["업무"] });
  });

  it("한 줄로 적은 블록과 개수를 적은 블록도 읽는다", async () => {
    for (const source of ["{type: kanban, from: 업무, group: 상태, limit: 1}", "type: kanban\nfrom: 업무\ngroup: 상태\nlimit: 1"]) {
      await open(source);
      expect(document.querySelector('[role="alert"]'), source).toBeNull();
      await submit();
      expect(parseWidget(done.pop()!), source).toMatchObject({ limit: 1, lanes: ["할 일", "진행", "완료"] });
      await act(async () => root.render(null));
    }
  });
});

it("로그아웃하면 마지막에 본 보드도 지운다", async () => {
  const board = <Widget source={"type: table\nfrom: 업무"} onOpen={() => undefined} onChanged={() => undefined} />;
  await act(async () => root.render(board));
  await act(async () => root.render(null));
  widget.mockImplementation(() => new Promise(() => undefined));
  forgetWidgets();
  await act(async () => root.render(board));
  expect(document.body.textContent).not.toContain("가");
});
