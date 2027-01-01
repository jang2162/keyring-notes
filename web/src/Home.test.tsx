// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildNodeTree } from "@keyring-notes/core";
import type { ProposalSummary, TreeNode } from "./api";
import { changedNotes, Home } from "./Home";
import { setLanguage } from "./i18n";
import { markViewed } from "./viewed";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = (path: string, edited: number): TreeNode => ({ name: path.split("/").pop()!, path, type: "file", edited });
const dir = (path: string, children: TreeNode[]): TreeNode => ({ name: path.split("/").pop()!, path, type: "dir", children });
const tree = buildNodeTree(
  [
    file("업무.md", 900),
    dir("업무", [
      file("업무/가.md", 100),
      file("업무/나.md", 300),
      dir("업무/위키", [dir("업무/위키/wiki", [file("업무/위키/wiki/index.md", 800), file("업무/위키/wiki/물.md", 200)])]),
    ]),
    dir("개인", [file("개인/다.md", 400)]),
  ] as never,
  {},
);

describe("최근에 바뀐 노트", () => {
  it("바뀐 차례로 준다. 워크스페이스의 노트와 저절로 만드는 목차는 뺀다", () => {
    expect(changedNotes(tree, null).map((n) => n.path)).toEqual(["개인/다.md", "업무/나.md", "업무/위키/wiki/물.md", "업무/가.md"]);
  });
  it("보고 있는 워크스페이스의 것만 준다", () => {
    expect(changedNotes(tree, "업무").map((n) => n.path)).toEqual(["업무/나.md", "업무/위키/wiki/물.md", "업무/가.md"]);
  });
});

let root: Root;
const did: string[] = [];
beforeEach(() => {
  setLanguage("ko");
  localStorage.clear();
  did.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const show = (props: Partial<ComponentProps<typeof Home>> = {}) =>
  act(async () =>
    root.render(
      <Home
        workspace="업무"
        wsIcon={null}
        recent={[]}
        pinned={[]}
        nodes={tree}
        tabs={[]}
        proposals={[]}
        ready
        hasWorkspace
        local={false}
        keyOf={() => undefined}
        dragWindow={false}
        onOpen={(p) => void did.push(`open ${p}`)}
        onOpenNode={(n) => void did.push(`node ${n}`)}
        onNew={() => undefined}
        onQuick={() => undefined}
        onReview={(id) => void did.push(`review ${id}`)}
        onTrash={() => undefined}
        onStart={async (n) => void did.push(`start ${n}`)}
        onSync={() => void did.push("sync")}
        {...props}
      />,
    ),
  );
const section = (title: string) => [...document.querySelectorAll("section")].find((s) => s.querySelector("h2")?.textContent?.startsWith(title));
const rows = (title: string) => [...(section(title)?.querySelectorAll("li") ?? [])].map((li) => li.textContent);
const click = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);

const proposal = (n: number): ProposalSummary => ({
  id: `p${n}`,
  agent: "비서",
  message: "",
  createdAt: new Date(Date.now() - n * 60_000).toISOString(),
  status: "pending",
  stale: false,
  files: [{ path: `업무/회의/노트 ${n}.md`, change: "modify", binary: false }],
});

describe("홈", () => {
  it("기다리는 제안을 노트 이름으로 보이고, 누르면 그 제안을 연다. 여기서 승인하지는 않는다", async () => {
    await show({ proposals: [proposal(3), proposal(8)] });
    expect(rows("검토할 제안 2")).toEqual(["노트 3비서 · 수정 · 업무 › 회의3분 전", "노트 8비서 · 수정 · 업무 › 회의8분 전"]);
    await click(section("검토할 제안")!.querySelectorAll("li button")[1]);
    expect(did).toEqual(["review p8"]);
    expect(button("승인")).toBeUndefined();
  });

  it("제안이 많으면 다섯까지 보이고 모두 보는 길을 둔다", async () => {
    await show({ proposals: [1, 2, 3, 4, 5, 6, 7].map(proposal) });
    expect(rows("검토할 제안 7")).toHaveLength(5);
    await click(button("모두 보기"));
    expect(did).toEqual(["review null"]);
  });

  it("연 것은 여덟까지 연 때와 함께, 바뀐 것은 위에 보이지 않는 것만", async () => {
    markViewed("업무/나.md", Date.now() - 2 * 60_000);
    await show({ recent: ["업무/나.md"] });
    expect(rows("최근에 연 노트")).toEqual(["나업무2분 전"]);
    expect(rows("최근에 바뀐 노트").map((r) => r!.slice(0, 1))).toEqual(["물", "가"]);
    await show({ recent: Array.from({ length: 12 }, (_, i) => `업무/${i}.md`) });
    expect(rows("최근에 연 노트")).toHaveLength(8);
  });

  it("아직 아무것도 안 열었어도 바뀐 노트가 보인다", async () => {
    await show();
    expect(section("최근에 연 노트")).toBeUndefined();
    expect(rows("최근에 바뀐 노트")).toHaveLength(3);
    await click(section("최근에 바뀐 노트")!.querySelector("li button"));
    expect(did).toEqual(["open 업무/나.md"]);
  });
});

describe("처음 시작", () => {
  const first = { hasWorkspace: false, workspace: null, nodes: [] };
  const name = () => document.querySelector<HTMLInputElement>("form input")!;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name(), text);
      name().dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("노트 목록을 받기 전에는 워크스페이스가 없다고 하지 않는다", async () => {
    await show({ ...first, ready: false });
    expect(document.querySelector("form")).toBeNull();
    expect(document.body.textContent).not.toContain("워크스페이스");
  });

  it("이름이 채워져 있어 한 번 누르면 시작한다", async () => {
    await show(first);
    expect(name().value).toBe("내 노트");
    await click(button("만들고 첫 노트 쓰기"));
    expect(did).toEqual(["start 내 노트"]);
  });

  it("만들지 못하면 이유를 칸에 적고 친 이름을 지킨다. 만드는 동안 두 번 누르지 못한다", async () => {
    let fail!: (e: Error) => void;
    let calls = 0;
    await show({ ...first, onStart: () => (calls++, new Promise((_, r) => (fail = r))) });
    await type("회사");
    const go = button("만들고 첫 노트 쓰기")!;
    await click(go);
    await click(go);
    expect(calls).toBe(1);
    await act(async () => fail(new Error("이미 있는 이름입니다.")));
    expect(document.body.textContent).toContain("이미 있는 이름입니다.");
    expect(name().value).toBe("회사");
    expect(name().getAttribute("aria-invalid")).toBe("true");
  });

  it("맥 앱에서만 쓰던 노트를 가져오는 길을 보인다. 폴더를 고를 수 없는 앱에는 그 단추가 없다", async () => {
    await show(first);
    expect(button("서버와 동기화")).toBeUndefined();
    await show({ ...first, local: true });
    expect(button("다른 폴더 열기")).toBeUndefined();
    await click(button("서버와 동기화"));
    await show({ ...first, local: true, onFolder: () => void did.push("folder") });
    await click(button("다른 폴더 열기"));
    expect(did).toEqual(["sync", "folder"]);
  });
});
