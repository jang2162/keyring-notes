// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { keepCopy, rememberVersion } from "./appDataBackup";

const copies = () => Object.keys(localStorage).filter((k) => k.startsWith("keyring:backup:"));
beforeEach(() => localStorage.clear());

it("바꾸기 전 버전을 이름에 넣어 있는 값만 복사한다", () => {
  rememberVersion(localStorage, "0.15.1");
  localStorage.setItem("keyring:panes", "옛 배치");
  expect(keepCopy(localStorage, ["keyring:panes", "keyring:tabs"], 5)).toBe(true);
  expect(copies()).toEqual(["keyring:backup:5:0.15.1"]);
  expect(JSON.parse(localStorage.getItem(copies()[0])!)).toEqual({ "keyring:panes": "옛 배치" });
});

it("복사할 것이 없으면 만들지 않고, 버전을 모르면 unknown 이다", () => {
  expect(keepCopy(localStorage, ["keyring:panes"], 1)).toBe(true);
  expect(copies()).toEqual([]);
  localStorage.setItem("keyring:panes", "x");
  keepCopy(localStorage, ["keyring:panes"], 1);
  expect(copies()).toEqual(["keyring:backup:1:unknown"]);
});

it("최근 셋만 남긴다", () => {
  localStorage.setItem("keyring:panes", "x");
  for (const at of [9, 10, 11, 100]) keepCopy(localStorage, ["keyring:panes"], at);
  expect(copies().sort()).toEqual(["keyring:backup:100:unknown", "keyring:backup:10:unknown", "keyring:backup:11:unknown"]);
});

it("복사하지 못하면 false 다 — 부르는 쪽이 바꾸지 않는다", () => {
  localStorage.setItem("keyring:panes", "x");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  expect(keepCopy(localStorage, ["keyring:panes"])).toBe(false);
  full.mockRestore();
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
