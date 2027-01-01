import { expect, it } from "vitest";
import { defaultGroup, fieldsIn, laneOrder } from "./queryFields";

const row = (values: Record<string, unknown>) => ({ path: "가.md", title: "가", hash: "h", values });

it("그 폴더의 노트에 적힌 속성만, 많이 쓰는 것부터 준다. 앱이 적는 속성은 뺀다", () => {
  const rows = [
    row({ 담당: "하늘", status: "진행", 비고: null, edited: "2026", icon: "🚀" }),
    row({ 담당: "바다", status: "", 비고: undefined }),
    row({ 담당: "하늘", status: "완료" }),
  ];
  expect(fieldsIn(rows)).toEqual([
    { key: "담당", values: ["하늘", "바다"], notes: 3 },
    { key: "status", values: ["진행", "완료"], notes: 2 },
  ]);
});

it("칸은 상태를 뜻하는 이름의 속성으로, 없으면 값이 적은 것으로 나눈다", () => {
  const f = (key: string, n: number, notes = 10) => ({ key, values: Array.from({ length: n }, (_, i) => `${i}`), notes });
  expect(defaultGroup([f("담당", 2), f("상태", 5)], 10)).toBe("상태");
  expect(defaultGroup([f("마감", 9), f("분류", 3), f("하나뿐", 1)], 10)).toBe("분류");
  expect(defaultGroup([f("가끔", 2, 1), f("분류", 4)], 10)).toBe("분류");
  expect(defaultGroup([f("하나뿐", 1)], 10)).toBe("하나뿐");
  expect(defaultGroup([], 0)).toBe("");
});

it("칸의 차례는 할 일, 진행, 완료를 뜻하는 말을 따르고, 나머지는 나온 차례다", () => {
  expect(laneOrder(["완료", "진행 중", "할 일"])).toEqual(["할 일", "진행 중", "완료"]);
  expect(laneOrder(["Done", "In Progress", "Blocked", "Todo"])).toEqual(["Todo", "In Progress", "Blocked", "Done"]);
  expect(laneOrder(["둘", "하나"])).toEqual(["둘", "하나"]);
});
