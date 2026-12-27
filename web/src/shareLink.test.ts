// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { approveHref, canOpenShare, isApproveAddress, openShare, readShareAddress, setShareOpener, shareHref, takeShareNote } from "./shareLink";

describe("공유 창을 여는 주소", () => {
  it("노트의 경로는 # 뒤에 있다(접근 로그에 남지 않는다)", () => {
    const url = new URL(shareHref("https://notes.example.com/", "작업실/봄 모임.md"));
    expect(url.search).toBe("?share");
    expect(url.pathname).toBe("/");
    expect(decodeURIComponent(url.hash)).toBe("#/작업실/봄 모임.md");
  });

  it("연 쪽은 노트를 한 번만 받고, 주소에서 표시를 떼 새로 고쳐도 다시 열리지 않는다", () => {
    const replaceState = vi.fn();
    const href = shareHref("http://127.0.0.1:8787", "W/가 나.md");
    readShareAddress({ href, hash: new URL(href).hash } as Location, { state: null, replaceState });
    expect(replaceState).toHaveBeenCalledWith(null, "", `/#/${encodeURIComponent("W/가 나.md")}`);
    expect(takeShareNote()).toBe("W/가 나.md");
    expect(takeShareNote()).toBeNull();
  });

  it("허용하는 화면의 주소에는 서버의 출처와 표시만 있다", () => {
    expect(approveHref("https://notes.example.com/어떤/경로?x=1#y")).toBe("https://notes.example.com/?approve");
    expect(isApproveAddress("?approve")).toBe(true);
    expect(isApproveAddress("?share")).toBe(false);
  });

  it("보통 주소는 건드리지 않는다", () => {
    const replaceState = vi.fn();
    readShareAddress({ href: "http://127.0.0.1:8787/#/W%2Fa.md", hash: "#/W%2Fa.md" } as Location, { state: null, replaceState });
    expect(replaceState).not.toHaveBeenCalled();
    expect(takeShareNote()).toBeNull();
  });

  it("데스크톱 앱은 앱의 명령으로, 브라우저는 새 창으로 연다", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await openShare("https://n.example.com", "W/a.md");
    expect(open).toHaveBeenCalledWith("https://n.example.com/?share#/W%2Fa.md", "_blank", "noreferrer");
    const command = vi.fn(async () => undefined);
    setShareOpener(command);
    await openShare("https://n.example.com", "W/a.md");
    expect(command).toHaveBeenCalledWith("https://n.example.com/?share#/W%2Fa.md");
    expect(open).toHaveBeenCalledTimes(1);
    expect(canOpenShare()).toBe(true);
    setShareOpener(null);
    open.mockRestore();
  });
});
