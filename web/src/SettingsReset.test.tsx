// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmDialog } from "./dialog";
import { setLanguage } from "./i18n";
import { SettingsModal } from "./Settings";
import { updateVaultSetting } from "./vaultSettings";

vi.mock("./dialog", () => ({ confirmDialog: vi.fn(), promptDialog: vi.fn() }));
vi.mock("./vaultSettings", async (original) => ({ ...(await original<typeof import("./vaultSettings")>()), updateVaultSetting: vi.fn(async () => undefined) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
const none = async () => undefined;
beforeEach(() => {
  setLanguage("ko");
  vi.mocked(updateVaultSetting).mockClear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it("워크스페이스 설정 초기화는 묻고, 취소하면 아무것도 지우지 않는다", async () => {
  await act(async () =>
    root.render(
      <SettingsModal
        section="workspaces"
        onSection={() => undefined}
        onClose={() => undefined}
        commands={[]}
        local
        folders={[]}
        workspaces={{
          names: ["업무"],
          current: "업무",
          iconOf: () => null,
          create: none,
          rename: none,
          reorder: none,
          remove: none,
          pickIcon: () => undefined,
        }}
        dailyWorkspace="업무"
        onOpen={() => undefined}
        onMigrateDaily={() => undefined}
      />,
    ),
  );
  const reset = [...document.querySelectorAll("button")].find((b) => b.textContent === "초기화")!;
  vi.mocked(confirmDialog).mockResolvedValue(false);
  await act(async () => reset.click());
  expect(vi.mocked(confirmDialog).mock.calls[0][0]).toContain("업무");
  expect(updateVaultSetting).not.toHaveBeenCalled();
  vi.mocked(confirmDialog).mockResolvedValue(true);
  await act(async () => reset.click());
  expect(updateVaultSetting).toHaveBeenCalledWith(["workspaces", "업무"], null);
});
