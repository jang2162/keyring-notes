// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServerSettings } from "./Admin";
import { admin, automation, type BackupSettings, type WebhookInfo } from "./api";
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

const settings: BackupSettings = { enabled: false, intervalHours: 24, keep: 7, includeConfig: false, remote: false, remoteKeep: 30 };

it("백업 목록을 받지 못하면 오류만 보이고 백업이 없다고 하지 않는다", async () => {
  vi.spyOn(admin, "backups").mockRejectedValue(new Error("연결 실패"));
  vi.spyOn(admin, "remoteBackups").mockRejectedValue(new Error("연결 실패"));
  await open("server-backups");
  expect(host.textContent).toContain("연결 실패");
  expect(host.textContent).not.toContain("백업이 없습니다");
  // S3 를 연결한 서버에 연결하라고 안내하지도 않는다
  expect(host.textContent).not.toContain("S3");
});

it("받은 백업 목록이 비었으면 없다고 하고, 다시 받지 못해도 받은 목록은 남긴다", async () => {
  const backups = vi.spyOn(admin, "backups").mockResolvedValueOnce({ backups: [], settings });
  vi.spyOn(admin, "remoteBackups").mockResolvedValue({ configured: false, backups: [] });
  await open("server-backups");
  expect(host.textContent).toContain("백업이 없습니다");
  backups.mockRejectedValue(new Error("연결 실패"));
  vi.spyOn(admin, "createBackup").mockResolvedValue({ name: "a.tar.gz" } as never);
  await act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === "지금 백업")!.click());
  expect(host.textContent).toContain("연결 실패");
  expect(host.querySelector("table, [role='grid']")).not.toBeNull();
});
