// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import rust from "../../app/src-tauri/src/lib.rs?raw";
import { menuLabels, watchMenuLanguage } from "./appMenu";
import { setLanguage } from "./i18n";

const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true, invoke }));

it("맥 앱의 메뉴는 화면 언어를 따르고, 언어를 바꾸면 다시 보낸다", async () => {
  setLanguage("ko");
  watchMenuLanguage(true);
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("set_menu_labels", { labels: expect.objectContaining({ edit: "편집", quit: "Keyring Notes 종료" }) }),
  );
  setLanguage("en");
  await vi.waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith("set_menu_labels", { labels: expect.objectContaining({ edit: "Edit", quit: "Quit Keyring Notes" }) }),
  );
});

it("앱이 받는 글과 이름이 같고, 메뉴에 박아 둔 글이 없다", () => {
  const fields = [...rust.match(/pub struct Labels \{([^}]*)\}/)![1].matchAll(/(\w+): String/g)].map((m) =>
    m[1].replace(/_(\w)/g, (_x: string, c: string) => c.toUpperCase()),
  );
  expect(fields.sort()).toEqual(Object.keys(menuLabels()).sort());
  const menu = rust.slice(rust.indexOf("fn menu<R"));
  expect(menu.match(/PredefinedMenuItem::(?!separator)\w+\(app, None/g)).toBeNull();
  for (const f of fields) expect(menu).toContain(`t.${f.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`);
});
