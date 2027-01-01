// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerSettings } from "./Admin";
import { admin, review, type AgentInfo, type Level } from "./api";
import { setLanguage } from "./i18n";
import { askButtons, blockFocusOutside } from "./ui.testkit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let restoreFocus: () => void;
let agents: AgentInfo[];
let targets: string[];
/** 서버에 온 쓰기의 차례 */
let wrote: string[];
const agent = (name: string, rules: Record<string, Level>, issuedBy: string | null = null): AgentInfo => ({
  name,
  rules,
  issuedBy,
  createdAt: "2026-01-01T00:00:00Z",
  lastUsed: null,
});

beforeEach(async () => {
  setLanguage("ko");
  restoreFocus = blockFocusOutside();
  agents = [agent("claude-notes", { 업무: "write", "연구/raw": "append", "업무/비밀": "hidden" }), agent("reader", { 개인: "read" })];
  targets = [];
  wrote = [];
  vi.spyOn(admin, "agents").mockImplementation(async () => structuredClone(agents));
  vi.spyOn(admin, "createAgent").mockImplementation(async (name) => {
    wrote.push(`만듦 ${name}`);
    agents.push(agent(name, {}));
    return { name, token: "krn_비밀" };
  });
  vi.spyOn(admin, "setRules").mockImplementation(async (name, rules) => {
    wrote.push(`규칙 ${name} ${JSON.stringify(rules)}`);
    agents.find((a) => a.name === name)!.rules = rules;
    return { rules };
  });
  vi.spyOn(admin, "removeAgent").mockImplementation(async (name) => {
    wrote.push(`지움 ${name}`);
    agents = agents.filter((a) => a.name !== name);
    return { ok: true, removed: [name] };
  });
  vi.spyOn(review, "settings").mockImplementation(async () => ({ reviewPaths: [...targets] }));
  vi.spyOn(review, "saveSettings").mockImplementation(async (reviewPaths) => {
    wrote.push(`대상 ${reviewPaths.join(",")}`);
    targets = reviewPaths;
    return { reviewPaths };
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () =>
    root.render(
      <ServerSettings section="server-agents" folders={["업무", "업무/회의", "업무/회의/1월", "개인", "개인/일기", "연구", "연구/raw", "연구/raw/가"]} />,
    ),
  );
});
afterEach(async () => {
  restoreFocus();
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1)!;
const button = (name: string, at: ParentNode = document) =>
  [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
const click = (e: HTMLElement | null | undefined) => act(async () => e!.click());
const set = (el: HTMLInputElement | HTMLSelectElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
const rows = () => [...dialog().querySelectorAll<HTMLElement>(".agent-row")];
const folder = (at: number, path: string) => set(rows()[at]!.querySelector("select")!, path);
const level = (at: number, name: string) => click([...rows()[at]!.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent === name));
const ask = (at: number) => rows()[at]!.querySelector<HTMLInputElement>('[role="switch"]');
const name = (text: string) => set(dialog().querySelector<HTMLInputElement>("input")!, text);
const start = async (text = "writer") => {
  await click(button("새 에이전트"));
  await name(text);
};

describe("새 에이전트", () => {
  it("이름, 폴더, 권한을 정해야 만들 수 있고, 권한을 정한 뒤에 토큰이 나온다", async () => {
    await start();
    expect(button("만들기", dialog())!.disabled).toBe(true);
    await folder(0, "개인/일기");
    expect(ask(0)).toBeNull();
    await level(0, "쓰기");
    expect(ask(0)!.checked).toBe(true);
    await click(button("만들기", dialog()));
    // 규칙이 먼저 걸리면 그사이 승인 없이 쓸 수 있다
    expect(wrote).toEqual(["만듦 writer", "대상 개인/일기", '규칙 writer {"개인/일기":"write"}']);
    expect([...dialog().querySelectorAll<HTMLInputElement>("input, textarea")].some((i) => i.value === "krn_비밀")).toBe(true);
  });

  it("쓸 수 없는 이름과 있는 이름은 그 자리에서 알린다", async () => {
    await start("내 봇");
    expect(dialog().textContent).toContain("영문 소문자");
    await name("reader");
    expect(dialog().textContent).toContain("이미 있는 이름입니다");
    await folder(0, "개인");
    expect(button("만들기", dialog())!.disabled).toBe(true);
  });

  it("다른 에이전트가 이미 쓰는 폴더면 꺼 둔 채로 이름과 까닭을 보인다. 켜면 켜진다", async () => {
    await start();
    await folder(0, "업무/회의");
    await level(0, "추가 전용");
    expect(ask(0)!.checked).toBe(false);
    expect(rows()[0]!.textContent).toContain("‘claude-notes’");
    await click(ask(0));
    expect(ask(0)!.checked).toBe(true);
    expect(rows()[0]!.textContent).toContain("‘claude-notes’");
    await click(button("만들기", dialog()));
    expect(targets).toEqual(["업무/회의"]);
  });

  it("꺼 둔 채 만들면 그 폴더의 설정을 건드리지 않는다", async () => {
    await start();
    await folder(0, "업무");
    await level(0, "쓰기");
    await click(button("만들기", dialog()));
    expect(wrote).toEqual(["만듦 writer", '규칙 writer {"업무":"write"}']);
  });

  it("아래 폴더에만 쓰는 에이전트도 센다", async () => {
    await start();
    await folder(0, "연구");
    await level(0, "쓰기");
    expect(ask(0)!.checked).toBe(false);
    expect(rows()[0]!.textContent).toContain("‘claude-notes’");
  });

  it("폴더마다 따로 정한다. 한 폴더의 사정이 다른 폴더를 끄지 않는다", async () => {
    await start();
    await folder(0, "업무");
    await level(0, "쓰기");
    await click(button("폴더 추가", dialog()));
    await folder(1, "개인");
    await level(1, "쓰기·삭제");
    expect([ask(0)!.checked, ask(1)!.checked]).toEqual([false, true]);
    await click(button("만들기", dialog()));
    expect(targets).toEqual(["개인"]);
  });

  it("위 폴더를 승인 대상으로 골랐거나 이미 대상이면 함께 걸린다고 알리고 끄지 못하게 한다", async () => {
    targets = ["연구"];
    await start();
    await folder(0, "개인");
    await level(0, "쓰기");
    await click(button("폴더 추가", dialog()));
    await folder(1, "개인/일기");
    await level(1, "쓰기");
    await click(button("폴더 추가", dialog()));
    await folder(2, "연구/raw");
    await level(2, "추가 전용");
    expect([1, 2].map((i) => [ask(i)!.checked, ask(i)!.disabled])).toEqual([
      [true, true],
      [true, true],
    ]);
    expect(rows()[1]!.textContent).toContain("‘개인’");
    await click(button("만들기", dialog()));
    expect(targets).toEqual(["연구", "개인"]);
  });

  it("고른 폴더를 바꾸면 처음 값으로 돌아간다", async () => {
    await start();
    await folder(0, "업무");
    await level(0, "쓰기");
    await click(ask(0));
    await folder(0, "업무/회의");
    expect(ask(0)!.checked).toBe(false);
  });

  it("같은 폴더를 두 번 고르지 못한다", async () => {
    await start();
    await folder(0, "개인");
    await click(button("폴더 추가", dialog()));
    expect([...rows()[1]!.querySelectorAll("option")].find((o) => o.value === "개인")!.disabled).toBe(true);
  });

  it("규칙을 걸지 못하면 만든 것과 승인 대상을 되돌리고 토큰을 보이지 않는다", async () => {
    targets = ["연구"];
    vi.mocked(admin.setRules).mockRejectedValueOnce(new Error("연결 끊김"));
    await start();
    await folder(0, "개인");
    await level(0, "쓰기");
    await click(button("만들기", dialog()));
    expect(wrote).toEqual(["만듦 writer", "대상 연구,개인", "지움 writer", "대상 연구"]);
    expect(dialog().textContent).toContain("연결 끊김");
    expect(dialog().querySelector("input")!.value).toBe("writer");
    await click(button("만들기", dialog()));
    expect(agents.at(-1)).toMatchObject({ name: "writer", rules: { 개인: "write" } });
  });

  it("되돌리지도 못하면 남은 것을 알린다", async () => {
    vi.mocked(admin.setRules).mockRejectedValueOnce(new Error("연결 끊김"));
    vi.mocked(admin.removeAgent).mockRejectedValueOnce(new Error("연결 끊김"));
    await start();
    await folder(0, "개인");
    await click(button("만들기", dialog()));
    expect(dialog().textContent).toContain("권한이 없는 ‘writer’");
  });

  it("보는 사이 다른 에이전트가 쓸 수 있게 됐으면 만들지 않고 다시 보인다", async () => {
    await start();
    await folder(0, "개인");
    await level(0, "쓰기");
    agents[1]!.rules = { 개인: "write" };
    await click(button("만들기", dialog()));
    expect(wrote).toEqual([]);
    expect(ask(0)!.checked).toBe(false);
    expect(dialog().textContent).toContain("‘reader’");
    await click(button("만들기", dialog()));
    expect(wrote).toEqual(["만듦 writer", '규칙 writer {"개인":"write"}']);
  });

  it("누가 쓰는지 읽지 못했으면 만들 수 없고 다시 시도하게 한다", async () => {
    vi.mocked(review.settings).mockRejectedValueOnce(new Error("연결 끊김"));
    await start();
    await folder(0, "개인");
    expect(button("만들기", dialog())!.disabled).toBe(true);
    await click(button("다시 시도", dialog()));
    expect(button("만들기", dialog())!.disabled).toBe(false);
  });

  it("토큰을 보이는 동안 닫으려면 묻는다", async () => {
    await start();
    await folder(0, "개인");
    await click(button("만들기", dialog()));
    await click(button("닫기", dialog()));
    expect(document.body.textContent).toContain("‘writer’ 토큰은 지금만 볼 수 있습니다");
    await click(askButtons()[0]);
    await click(button("완료", dialog()));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("에이전트 목록", () => {
  const card = (at: number) => document.querySelectorAll<HTMLElement>(".agent-card")[at]!;

  it("권한을 센 것부터 한 줄로 보이고, 고치는 칸은 접어 둔다", () => {
    expect(card(0).textContent).toContain("쓰기: 업무 · 추가 전용: 연구 › raw · 숨김: 업무 › 비밀");
    expect(card(0).querySelector("input")).toBeNull();
    expect(card(1).textContent).toContain("읽기: 개인");
  });

  it("권한 수정을 눌러 고치고 저장하면 다시 접힌다", async () => {
    await click(button("권한 수정: reader", card(1)));
    expect(card(1).querySelector<HTMLInputElement>("input")!.value).toBe("개인");
    await set(card(1).querySelector("select")!, "append");
    await click(button("저장", card(1)));
    expect(wrote).toEqual(['규칙 reader {"개인":"append"}']);
    expect(card(1).querySelector("input")).toBeNull();
    expect(card(1).textContent).toContain("추가 전용: 개인");
  });

  it("취소하면 고치던 것을 버리고 접는다. 저장하지 못하면 접지 않는다", async () => {
    await click(button("권한 수정: reader", card(1)));
    await set(card(1).querySelector("select")!, "append");
    await click(button("취소", card(1)));
    expect([wrote, card(1).textContent!.includes("읽기: 개인")]).toEqual([[], true]);
    vi.mocked(admin.setRules).mockRejectedValueOnce(new Error("연결 끊김"));
    await click(button("권한 수정: reader", card(1)));
    await set(card(1).querySelector("select")!, "append");
    await click(button("저장", card(1)));
    expect(card(1).querySelector("select")!.value).toBe("append");
  });
});
