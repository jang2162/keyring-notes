// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * 앱(app/src-tauri/src/app_update.rs)의 흉내. 받기는 시험이 끝내 줄 때까지 기다리고, 그 뒤에 설치한 버전을 적는다.
 * 채널마다 다른 버전을 준다
 */
const native = {
  latest: {} as Record<string, string | null>,
  checked: [] as string[],
  installed: [] as string[],
  slowInstall: false,
  /** 들고 있는 것: 찾은 업데이트와 받은 묶음 */
  held: new Map<number, string>(),
  rid: 0,
  finish: (_error?: Error) => {},
};
const wait = () => new Promise<void>((ok, fail) => (native.finish = (e) => (e ? fail(e) : ok())));
const hold = (version: string) => {
  native.held.set(++native.rid, version);
  return native.rid;
};
async function invoke(cmd: string, args: { channel: string; rid: number }) {
  const version = native.held.get(args?.rid)!;
  if (cmd === "update_check") {
    native.checked.push(args.channel);
    const v = native.latest[args.channel];
    return v ? { rid: hold(v), currentVersion: "0.17.0", version: v, rawJson: {} } : null;
  }
  if (cmd === "update_download") {
    await wait();
    return hold(version);
  }
  if (cmd === "update_install") {
    native.held.delete(args.rid);
    native.installed.push(version);
    if (native.slowInstall) await wait();
  }
  if (cmd === "plugin:resources|close" && !native.held.delete(args.rid)) throw new Error("bad resource id");
}
const quit = vi.hoisted(() => ({ ask: (_id: number) => {}, done: vi.fn(async (_quit: boolean) => {}), quitAfterClosing: vi.fn(async () => {}) }));
vi.mock("./closeWindow", async (orig) => ({
  ...(await orig<typeof import("./closeWindow")>()),
  restartAfterClosing: async () => "cancelled" as const,
  quitAfterClosing: quit.quitAfterClosing,
  quitAskDone: quit.done,
  ackQuitAsk: async () => true,
  listenQuitAsks: async (f: (id: number) => void) => ((quit.ask = f), () => {}),
}));

import { setLanguage } from "./i18n";
import { getPrefs, setPrefs } from "./prefs";
import { clearToasts, Toasts } from "./toast";
import { toastTexts } from "./ui.testkit";
import { available, checkForUpdate, showUpdate, UpdateChecker } from "./update";
import { installBusy } from "./updateCheck";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let el: HTMLElement;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));
const dialog = () => document.querySelector(".update-dialog");
const press = async (label: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent === label);
  expect(b, label).toBeTruthy();
  await act(async () => b!.click());
  await settle();
};
const NOTICE = "채널을 변경해 업데이트를 설치하지 않았습니다. 변경한 채널에서 다시 확인합니다.";

beforeEach(async () => {
  setLanguage("ko");
  Object.assign(native, { latest: { preview: "0.18.0-preview.1", stable: null }, checked: [], installed: [], slowInstall: false, held: new Map() });
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke, transformCallback: () => 0, unregisterCallback: () => undefined });
  vi.clearAllMocks();
  // 개발 서버에서는 업데이트를 보지 않는다(updatesSupported)
  vi.stubEnv("DEV", false);
  setPrefs({ updateChannel: "preview" });
  el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () =>
    root.render(
      <>
        <UpdateChecker />
        <Toasts />
      </>,
    ),
  );
  const found = await checkForUpdate();
  await act(async () => {
    available.set(found);
    showUpdate(found);
  });
});
afterEach(async () => {
  await act(async () => {
    showUpdate(null);
    available.set(null);
    clearToasts();
  });
  act(() => root.unmount());
  el.remove();
  setPrefs({ updateChannel: "stable" });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("받는 중에 채널을 바꾸면 앞 채널의 것을 설치하지 않고 새 채널에서 다시 확인한다", async () => {
  await press("업데이트하고 다시 시작");
  expect(installBusy()).toBe(true);
  native.latest.stable = "0.18.0";
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => native.finish());
  await settle();
  expect(native.installed).toEqual([]);
  expect(native.checked).toEqual(["preview", "stable"]);
  expect(available.get()?.version).toBe("0.18.0");
  // 받은 묶음과 앞 채널에서 찾은 것을 놓고, 새로 찾은 것만 들고 있는다
  expect([...native.held.values()]).toEqual(["0.18.0"]);
  // 실패로 보이지 않는다
  expect(dialog()).toBeNull();
  expect(toastTexts()).toEqual([NOTICE]);
  expect(installBusy()).toBe(false);
});

it("받다가 채널을 바꿨다 되돌리면 그대로 설치한다", async () => {
  await press("업데이트하고 다시 시작");
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => setPrefs({ updateChannel: "preview" }));
  await act(async () => native.finish());
  await settle();
  expect(native.installed).toEqual(["0.18.0-preview.1"]);
  expect(toastTexts()).toEqual([]);
});

it("채널을 바꾼 뒤 받기가 실패해도 실패로 알리지 않고 새 채널에서 다시 확인한다", async () => {
  await press("업데이트하고 다시 시작");
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => native.finish(new Error("error sending request")));
  await settle();
  expect([native.installed, native.checked, dialog(), available.get()]).toEqual([[], ["preview", "stable"], null, null]);
  expect(toastTexts()).toEqual([NOTICE]);
});

it("채널이 그대로면 받기의 실패를 창에 알린다", async () => {
  await press("업데이트하고 다시 시작");
  await act(async () => native.finish(new Error("error sending request")));
  await settle();
  expect(dialog()?.textContent).toContain("업데이트하지 못했습니다");
  expect(getPrefs().updateChannel).toBe("preview");
});

it("설치가 시작된 뒤에 채널을 바꾸면 그 설치를 끝낸다", async () => {
  native.slowInstall = true;
  await press("업데이트하고 다시 시작");
  await act(async () => native.finish());
  await settle();
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => native.finish());
  await settle();
  expect([native.installed, native.checked]).toEqual([["0.18.0-preview.1"], ["preview"]]);
  expect(dialog()?.textContent).toContain("업데이트를 설치했습니다");
  expect(toastTexts()).toEqual([]);
});

it("받는 중에 채널을 바꾸고 끄려 하면 끄지 않고, 다 받은 뒤에도 설치하지 않는다", async () => {
  await press("업데이트하고 다시 시작");
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => quit.ask(1));
  await settle();
  expect(quit.done.mock.calls).toEqual([[false]]);
  await act(async () => native.finish());
  await settle();
  expect(native.installed).toEqual([]);
  // 새 채널에 새 버전이 없으면 묻지 않고 끈다
  await act(async () => quit.ask(2));
  await settle();
  expect(quit.done.mock.calls).toEqual([[false], [true]]);
  expect(native.installed).toEqual([]);
});

it("「설치하고 종료」 로 받는 중에 채널을 바꾸면 설치하지 않고, 끄지 않은 채 알린다", async () => {
  await act(async () => showUpdate(null));
  await act(async () => quit.ask(1));
  await settle();
  await press("설치하고 종료");
  await act(async () => setPrefs({ updateChannel: "stable" }));
  await act(async () => native.finish());
  await settle();
  expect([native.installed, native.checked, dialog()]).toEqual([[], ["preview", "stable"], null]);
  expect(quit.quitAfterClosing).not.toHaveBeenCalled();
  expect(quit.done.mock.calls).toEqual([[false]]);
  expect(toastTexts()).toEqual([NOTICE]);
});
