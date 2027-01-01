import { expect, it } from "vitest";
import { setLanguage } from "./i18n";
import { uiLabels } from "./uiLabels";

it("부품이 적는 지난 때가 화면의 언어로 나온다", () => {
  const at = new Date(2026, 11, 31, 21, 5);
  const said = () => {
    const l = uiLabels();
    return [l.justNow, l.minutesAgo!(3), l.hoursAgo!(5), l.daysAgo!(2), l.timeOfDay!(at), l.monthDay!(at)];
  };
  setLanguage("ko");
  expect(said()).toEqual(["방금", "3분 전", "5시간 전", "2일 전", "오후 9:05", "12월 31일"]);
  setLanguage("en");
  expect(said()).toEqual(["just now", "3 min. ago", "5 hr. ago", "2 days ago", "9:05 PM", "December 31"]);
});
