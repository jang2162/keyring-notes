// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnusedAttachment } from "@keyring-notes/core";
import { api } from "./api";
import { confirmDialog } from "./dialog";
import { setLanguage } from "./i18n";
import { offline } from "./offline";
import { toast } from "./toast";
import { UnusedAttachments } from "./UnusedAttachments";

vi.mock("./api", async (orig) => ({
  ...(await orig<typeof import("./api")>()),
  api: { unusedAttachments: vi.fn(), deleteUnusedAttachments: vi.fn(), rawUrl: (p: string) => `raw:${p}` },
}));
vi.mock("./dialog", () => ({ confirmDialog: vi.fn() }));
vi.mock("./toast", async (orig) => ({ ...(await orig<typeof import("./toast")>()), toast: vi.fn() }));
vi.mock("./offline", () => ({ offline: { pending: vi.fn() } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (path: string, restorable = true): UnusedAttachment => ({ path, size: 1024, mtime: 1_700_000_000_000, restorable });
const items = [item("W/a.png"), item("W/b.pdf"), item("W/c.png", false)];

describe("정리 점검의 「사용하지 않는 첨부」", () => {
  let host: HTMLElement;
  let root: Root;
  const onOpen = vi.fn();
  const onChanged = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    setLanguage("en");
    vi.mocked(offline.pending).mockResolvedValue([]);
    vi.mocked(api.unusedAttachments).mockResolvedValue({ checkedAt: "", folder: null, items, unreadable: [] });
    vi.mocked(confirmDialog).mockResolvedValue(true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const draw = (folder = "W", unsaved: () => string[] = () => []) =>
    act(async () => root.render(<UnusedAttachments folder={folder} unsaved={unsaved} onOpen={onOpen} onChanged={onChanged} />));
  const press = (text: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent!.includes(text))!.click());
  const rows = () =>
    [...host.querySelectorAll(".unused-list li")].map((li) => [li.querySelector(".attachment-name")!.textContent, li.querySelector("input")!.checked]);

  it("누르기 전에는 찾지 않고, 찾으면 되살릴 수 없는 것만 고르지 않은 채 보인다", async () => {
    await draw();
    expect(api.unusedAttachments).not.toHaveBeenCalled();
    await press("Find");
    expect(api.unusedAttachments).toHaveBeenCalledWith("W");
    expect(rows()).toEqual([
      ["a.png", true],
      ["b.pdf", true],
      ["c.png", false],
    ]);
    expect(host.textContent).toContain("Can't be restored");
  });

  it("저장하지 않은 글과 오프라인 대기분이 쓰는 것은 빼고, 지우기 직전에도 다시 뺀다", async () => {
    let draft = "![[a.png]]";
    await draw("W", () => [draft]);
    await press("Find");
    expect(rows().map((r) => r[0])).toEqual(["b.pdf", "c.png"]);
    draft = "";
    await press("Find");
    vi.mocked(offline.pending).mockResolvedValue([{ path: "W/n.md", content: "[[b.pdf]]" } as never]);
    vi.mocked(api.deleteUnusedAttachments).mockResolvedValue({ deleted: ["W/a.png"], kept: [] });
    await press("Delete 2 selected");
    expect(api.deleteUnusedAttachments).toHaveBeenCalledWith([items[0]]);
    expect(vi.mocked(toast).mock.calls[0][0]).toBe("Deleted 1 attachment · 1 was kept: it is now in use or locked, has changed or could not be deleted");
    expect(rows().map((r) => r[0])).toEqual(["c.png"]);
    expect(onChanged).toHaveBeenCalled();
  });

  it("확인 글은 되살릴 수 없는 개수를 말하고, 취소하면 지우지 않는다", async () => {
    await draw();
    await press("Find");
    await act(async () => host.querySelector<HTMLInputElement>(".unused-bar input")!.click());
    vi.mocked(confirmDialog).mockResolvedValue(false);
    await press("Delete 3 selected");
    expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain("1 of them can't be restored");
    expect(api.deleteUnusedAttachments).not.toHaveBeenCalled();
  });

  it("읽지 못한 파일이 있으면 파일마다 까닭을 보이고 할 일을 말하며, 안 쓰는 첨부가 없다고 하지 않는다", async () => {
    const failed = { path: "W/bad.md", reason: "failed", code: "EIO" } as const;
    const unreadable = [failed, { path: "W/locked.csv", reason: "permission" } as const];
    vi.mocked(api.unusedAttachments).mockResolvedValue({ checkedAt: "", folder: null, items: [], unreadable });
    await draw();
    await press("Find");
    const lines = () => [...host.querySelectorAll('[role="alert"] li')].map((li) => li.textContent);
    expect(lines()).toEqual(["W/bad.md · couldn't be read (EIO)", "W/locked.csv · no permission to read"]);
    expect(host.textContent).toContain("move it out of the vault");
    expect(host.textContent).not.toContain("S3");
    expect(host.textContent).not.toContain("No unused attachments");
    // 휴지통의 파일은 옮길 수 없다
    const trash = { path: "W/t.csv", reason: "trash" } as const;
    vi.mocked(api.unusedAttachments).mockResolvedValue({ checkedAt: "", folder: null, items: [], unreadable: [trash] });
    await press("Find");
    expect(host.textContent).toContain("connection to S3");
    expect(host.textContent).not.toContain("move it out of the vault");
  });

  it("범위를 바꾸면 앞 범위의 목록을 버린다", async () => {
    await draw();
    await press("Find");
    await draw("V");
    expect(rows()).toEqual([]);
  });
});
