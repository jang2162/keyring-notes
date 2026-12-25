// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServerSettings } from "./Admin";
import { automation, type WebhookInfo } from "./api";
import { setLanguage } from "./i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  setLanguage("ko");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const open = (section: Parameters<typeof ServerSettings>[0]["section"]) => act(async () => root.render(<ServerSettings section={section} folders={[]} />));

it("웹훅의 사용 확인란은 이벤트 확인란과 다른 줄에 있다", async () => {
  const hook: WebhookInfo = { id: "h", name: "h", url: "https://hook.example.com", secret: "•", events: ["doc.changed"], topics: [], enabled: true };
  vi.spyOn(automation, "get").mockResolvedValue({ events: ["doc.changed", "raw.added"], webhooks: [hook], jobs: [], deliveries: [] });
  await open("server-automation");
  const line = (text: string) => [...host.querySelectorAll("label")].find((l) => l.textContent === text)!.closest(".event-checks");
  expect(line("사용")).not.toBeNull();
  expect(line("모든 변경")).toBe(line("새 자료"));
  expect(line("사용")).not.toBe(line("모든 변경"));
});
