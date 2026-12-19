import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { vaultFolderName } from "./devApp";

const read = (file: string) => readFileSync(new URL(`../../app/${file}`, import.meta.url), "utf8");

describe("개발 실행은 배포 앱과 자리가 갈린다", () => {
  it("app:dev 가 배포 앱과 다른 식별자의 설정을 얹는다", () => {
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    expect(scripts.dev).toContain("--config src-tauri/tauri.dev.conf.json");
    const id = (file: string) => (JSON.parse(read(file)) as { identifier: string }).identifier;
    expect(id("src-tauri/tauri.dev.conf.json")).toBe(`${id("src-tauri/tauri.conf.json")}.dev`);
  });

  it("처음 여는 볼트 폴더가 사람의 볼트가 아니다", () => {
    expect(vaultFolderName(false)).toBe("Keyring Notes");
    expect(vaultFolderName(true)).not.toBe(vaultFolderName(false));
  });
});
