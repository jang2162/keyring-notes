/** 맥 앱의 메뉴 막대를 화면 언어로 맞춘다. 메뉴는 앱이 만들고(app/src-tauri/src/lib.rs 의 macos_menu) 글만 여기서 준다 */
import { isTauri } from "@tauri-apps/api/core";
import { chosenOfficialLanguage, onLanguage, t } from "./i18n";

const NAME = "Keyring Notes";
const KEYS = [
  "about",
  "services",
  "hide",
  "hideOthers",
  "quit",
  "file",
  "closeWindow",
  "edit",
  "undo",
  "redo",
  "cut",
  "copy",
  "paste",
  "selectAll",
  "view",
  "fullscreen",
  "window",
  "minimize",
  "zoom",
  "help",
] as const;

export const menuLabels = (): Record<string, string> => Object.fromEntries(KEYS.map((k) => [k, t(`appMenu.${k}`, { name: NAME })]));

export function watchMenuLanguage(mac = isTauri() && /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints === 0): void {
  if (!mac) return;
  const send = async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_menu_labels", { labels: menuLabels(), language: chosenOfficialLanguage() }).catch((e) => console.warn("menu language failed", e));
  };
  onLanguage(() => void send());
  void send();
}
