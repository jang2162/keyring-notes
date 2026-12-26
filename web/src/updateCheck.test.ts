import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  availableUpdate,
  checkOnChannel,
  DOWNLOAD_TIMEOUT_MS,
  InstallBusyError,
  installAndQuit,
  installAndRestart,
  installBusy,
  onChannelChange,
  quitAskHandler,
  startupCheck,
  updateErrorKey,
} from "./updateCheck";

// 다시 시작·끄기는 창마다 묻는 길(restartAfterClosing·quitAfterClosing)로만 한다
const { restartAfterClosing, quitAfterClosing } = vi.hoisted(() => ({
  restartAfterClosing: vi.fn(async () => "cancelled" as const),
  quitAfterClosing: vi.fn(async () => {}),
}));
vi.mock("./closeWindow", async (orig) => ({ ...(await orig<typeof import("./closeWindow")>()), restartAfterClosing, quitAfterClosing }));

describe("실행 때 업데이트 확인", () => {
  it("「업데이트 자동 확인」 이 꺼져 있으면 확인 요청을 보내지 않는다", async () => {
    const check = vi.fn(async () => ({ version: "9.9.9" }));
    const onFound = vi.fn();
    expect(await startupCheck({ enabled: false, supported: true, check, onFound })).toBe("off");
    expect(check).not.toHaveBeenCalled();
    expect(onFound).not.toHaveBeenCalled();
  });

  it("데스크톱 앱이 아니면(웹·모바일) 켜져 있어도 확인하지 않는다", async () => {
    const check = vi.fn(async () => null);
    expect(await startupCheck({ enabled: true, supported: false, check, onFound: vi.fn() })).toBe("off");
    expect(check).not.toHaveBeenCalled();
  });

  it("켜져 있으면 한 번 확인하고, 찾은 것은 넘기기만 한다(설치는 대화상자에서 고른 뒤)", async () => {
    const update = { version: "0.9.0", download: vi.fn(), install: vi.fn() };
    const check = vi.fn(async () => update);
    const onFound = vi.fn();
    expect(await startupCheck({ enabled: true, supported: true, check, onFound })).toBe("found");
    expect(check).toHaveBeenCalledTimes(1);
    expect(onFound).toHaveBeenCalledWith(update);
    expect(update.download).not.toHaveBeenCalled();
  });

  it("새 버전이 없거나 확인이 실패하면 아무것도 띄우지 않고, 실패는 콘솔에 남긴다", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onFound = vi.fn();
    expect(await startupCheck({ enabled: true, supported: true, check: async () => null, onFound })).toBe("none");
    expect(await startupCheck({ enabled: true, supported: true, check: () => Promise.reject(new Error("offline")), onFound })).toBe("failed");
    expect(onFound).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ message: "offline" }));
    warn.mockRestore();
  });
});

describe("업데이트 설치 뒤 다시 시작", () => {
  it("설치한 뒤 창마다 닫기 물음을 거치는 다시 시작을 요청한다", async () => {
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    const onRestart = vi.fn();
    await installAndRestart(update, () => {}, onRestart);
    expect(update.download).toHaveBeenCalledOnce();
    // 확인 때의 15초 제한이 받기에도 걸리지 않게 받기에는 긴 제한을 따로 준다
    expect(update.download).toHaveBeenCalledWith(expect.any(Function), { timeout: DOWNLOAD_TIMEOUT_MS });
    expect(DOWNLOAD_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60_000);
    expect(restartAfterClosing).toHaveBeenCalledOnce();
    expect(update.install.mock.invocationCallOrder[0]).toBeLessThan(restartAfterClosing.mock.invocationCallOrder[0]);
    expect(onRestart).toHaveBeenCalledOnce();
  });

  it("누가 취소하면 다시 시작하지 않고 cancelled 로 끝난다(업데이트는 설치된 채)", async () => {
    const restart = vi.fn(async () => "cancelled" as const);
    expect(
      await installAndRestart(
        { download: async () => {}, install: async () => {} },
        () => {},
        () => {},
        restart,
      ),
    ).toBe("cancelled");
  });

  it("설치가 실패하면 다시 시작을 요청하지 않는다", async () => {
    const restart = vi.fn(async () => "cancelled" as const);
    const update = { download: async () => Promise.reject(new Error("bad signature")), install: vi.fn(async () => {}) };
    await expect(
      installAndRestart(
        update,
        () => {},
        () => {},
        restart,
      ),
    ).rejects.toThrow("bad signature");
    expect(restart).not.toHaveBeenCalled();
  });
});

describe("업데이트 설치하고 끄기(Quit 앞의 물음)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("설치한 뒤 다시 시작이 아니라 창마다 닫기 물음을 거치는 Quit 차례를 요청한다", async () => {
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    const onInstalled = vi.fn();
    await installAndQuit(update, () => {}, onInstalled);
    expect(quitAfterClosing).toHaveBeenCalledOnce();
    expect(restartAfterClosing).not.toHaveBeenCalled();
    expect(update.install.mock.invocationCallOrder[0]).toBeLessThan(onInstalled.mock.invocationCallOrder[0]);
    expect(onInstalled.mock.invocationCallOrder[0]).toBeLessThan(quitAfterClosing.mock.invocationCallOrder[0]);
  });

  it("설치가 실패하면 끄지 않는다(오류를 보이고 다시 고르게 한다)", async () => {
    const quit = vi.fn(async () => {});
    const onInstalled = vi.fn();
    const update = { download: async () => Promise.reject(new Error("offline")), install: vi.fn(async () => {}) };
    await expect(installAndQuit(update, () => {}, onInstalled, quit)).rejects.toThrow("offline");
    expect(onInstalled).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });
});

describe("「새 버전이 있다」 상태(알림 점)", () => {
  const upd = (version: string) => ({ version, close: vi.fn(async () => {}) });

  it("있고 없음이 바뀔 때만 앱에 알리고, 듣는 쪽에 넘긴다", () => {
    const report = vi.fn();
    const a = availableUpdate({ report, inUse: () => false });
    const seen = vi.fn();
    a.subscribe(seen);
    const one = upd("0.9.0");
    a.set(one);
    a.set(one);
    a.set(upd("0.9.1"));
    expect(report.mock.calls).toEqual([[true]]);
    a.set(null);
    expect(report.mock.calls).toEqual([[true], [false]]);
    expect(seen).toHaveBeenCalledTimes(3);
    expect(a.get()).toBeNull();
  });

  it("갈아 끼운 업데이트는 놓되, 대화상자가 쥔 것은 놓지 않는다", () => {
    const shown = upd("0.9.0");
    const a = availableUpdate<ReturnType<typeof upd>>({ report: () => {}, inUse: (u) => u === shown });
    a.set(shown);
    a.set(null);
    expect(shown.close).not.toHaveBeenCalled();
    const other = upd("0.9.1");
    a.set(other);
    a.set(upd("0.9.2"));
    expect(other.close).toHaveBeenCalledOnce();
  });
});

describe("받기·설치는 한 번에 하나만(설정의 대화상자와 Quit 물음이 겹칠 때)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("받는 중에 다른 길로 또 설치하면 다시 받지 않고 거절한다", async () => {
    let finish = () => {};
    const update = { download: vi.fn(() => new Promise<void>((r) => (finish = r))), install: vi.fn(async () => {}) };
    const first = installAndRestart(
      update,
      () => {},
      () => {},
    );
    expect(installBusy()).toBe(true);
    const onInstalled = vi.fn();
    await expect(installAndQuit(update, () => {}, onInstalled)).rejects.toBeInstanceOf(InstallBusyError);
    expect(update.download).toHaveBeenCalledOnce();
    expect(onInstalled).not.toHaveBeenCalled();
    expect(quitAfterClosing).not.toHaveBeenCalled();
    finish();
    await first;
    expect(installBusy()).toBe(false);
  });

  it("앞의 설치가 끝나거나 실패하면 다시 설치할 수 있다", async () => {
    const failing = { download: vi.fn(async () => Promise.reject(new Error("offline"))), install: vi.fn(async () => {}) };
    await expect(
      installAndQuit(
        failing,
        () => {},
        () => {},
      ),
    ).rejects.toThrow("offline");
    expect(installBusy()).toBe(false);
    const ok = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    await installAndQuit(
      ok,
      () => {},
      () => {},
    );
    expect(ok.download).toHaveBeenCalledOnce();
  });
});

describe("Quit 물음 요청(quit-ask) 처리", () => {
  const steps = (over: Partial<Parameters<typeof quitAskHandler<string>>[0]> = {}) => ({
    ack: vi.fn(async () => true),
    busy: () => false,
    pending: () => "0.9.1" as string | null,
    ask: vi.fn(),
    done: vi.fn(),
    onBusy: vi.fn(),
    ...over,
  });

  it("받는 중이면 묻지 않고 물음을 끝낸다(끄지도 않는다)", async () => {
    const s = steps({ busy: () => true });
    await quitAskHandler(s)(1);
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.done).toHaveBeenCalledWith(false);
    expect(s.onBusy).toHaveBeenCalledOnce();
  });

  it("새 버전이 있으면 묻고, 상태가 비었으면 묻지 않고 Quit 차례로 간다", async () => {
    const s = steps();
    await quitAskHandler(s)(1);
    expect(s.ask).toHaveBeenCalledWith("0.9.1");
    expect(s.done).not.toHaveBeenCalled();
    const empty = steps({ pending: () => null });
    await quitAskHandler(empty)(2);
    expect(empty.ask).not.toHaveBeenCalled();
    expect(empty.done).toHaveBeenCalledWith(true);
  });

  it("앱이 새로 묻지 말라고 하면(이미 묻는 중·늦은 답) 아무것도 하지 않는다", async () => {
    const s = steps({ ack: vi.fn(async () => false), busy: () => true });
    await quitAskHandler(s)(3);
    expect(s.ask).not.toHaveBeenCalled();
    expect(s.done).not.toHaveBeenCalled();
    expect(s.onBusy).not.toHaveBeenCalled();
  });
});

describe("업데이트 오류의 까닭", () => {
  // 왼쪽은 플러그인 2.14 와 그 의존성이 실제로 넘기는 글이다
  it.each([
    ["The signature verification failed", "update.errorSignature"],
    [
      "The update was signed for version 0.14.0 but the update endpoint announced version 0.15.0. The endpoint response may have been tampered with to force installing a different release.",
      "update.errorSignature",
    ],
    ["The update signature does not specify the version it was signed for, which `requireSignedVersion` requires.", "update.errorSignature"],
    ["Read-only file system (os error 30)", "update.errorReadOnly"],
    ["Could not fetch a valid release JSON from the remote", "update.errorMissing"],
    ["the platform `darwin-aarch64` was not found in the response `platforms` object", "update.errorTarget"],
    ['None of the fallback platforms `["darwin-aarch64-app", "darwin-aarch64"]` were found in the response `platforms` object', "update.errorTarget"],
    ["error sending request for url (https://github.com/x/latest.json)", "update.errorNetwork"],
    ["`Download request failed with status: 503 Service Unavailable`", "update.errorNetwork"],
  ])("%s → %s", (raw, key) => {
    expect(updateErrorKey(raw)).toBe(key);
  });

  it("모르는 오류는 null — 화면이 원문을 보인다", () => {
    expect(updateErrorKey("failed to create temporary directory")).toBeNull();
  });
});

describe("업데이트 채널", () => {
  const found = (version: string) => ({ version, close: vi.fn(async () => {}) });

  it("확인하는 사이 채널을 바꾸면 앞 채널의 답을 버리고 새 채널에 다시 묻는다", async () => {
    let channel = "preview";
    const old = found("0.16.0-preview.1");
    const ask = vi.fn(async (c: string) => {
      if (c === "stable") return null;
      channel = "stable";
      return old;
    });
    expect(await checkOnChannel(() => channel, ask)).toBeNull();
    expect(ask.mock.calls).toEqual([["preview"], ["stable"]]);
    expect(old.close).toHaveBeenCalledOnce();
  });

  it("바꾸기 전 채널의 실패는 알리지 않고, 지금 채널의 실패는 알린다", async () => {
    let channel = "preview";
    const ask = async (c: string) => {
      channel = "stable";
      if (c === "preview") throw new Error("release list answered 403 Forbidden");
      return found("0.16.0");
    };
    expect((await checkOnChannel(() => channel, ask))?.version).toBe("0.16.0");
    await expect(
      checkOnChannel(
        () => "stable",
        () => Promise.reject(new Error("offline")),
      ),
    ).rejects.toThrow("offline");
  });

  it("채널을 바꾸면 찾아 둔 업데이트를 버리고 다시 확인한다", async () => {
    const report = vi.fn();
    const state = availableUpdate<ReturnType<typeof found>>({ report, inUse: () => false });
    const old = found("0.16.0-preview.1");
    state.set(old);
    const run = (check: () => Promise<ReturnType<typeof found> | null>, busy = false) =>
      onChannelChange({ busy: () => busy, drop: () => state.set(null), check, onFound: state.set, onFailed: vi.fn() });
    await run(async () => {
      expect(state.get()).toBeNull();
      return null;
    });
    expect(state.get()).toBeNull();
    expect(old.close).toHaveBeenCalledOnce();
    expect(report.mock.calls).toEqual([[true], [false]]);
    const next = found("0.16.0");
    await run(async () => next);
    expect(state.get()).toBe(next);
    // 받는 중이면 건드리지 않는다
    const check = vi.fn(async () => null);
    await run(check, true);
    expect([state.get(), check.mock.calls.length]).toEqual([next, 0]);
  });

  it("릴리스 목록의 실패도 할 일이 보이는 글이 된다", () => {
    expect(updateErrorKey("release list answered 403 Forbidden")).toBe("update.errorLimit");
    expect(updateErrorKey("release list answered 429 Too Many Requests")).toBe("update.errorLimit");
    expect(updateErrorKey("release list answered 502 Bad Gateway")).toBe("update.errorNetwork");
  });
});
