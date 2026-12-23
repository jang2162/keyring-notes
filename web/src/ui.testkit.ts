import { toast } from "@develma/ui";

/** 화면 시험이 @develma/ui 의 창·토스트를 찾는 길. 부품의 클래스가 아니라 역할과 이름으로 찾는다 */

const labelOf = (e: Element) => document.getElementById(e.getAttribute("aria-labelledby") ?? "")?.textContent ?? "";

const toasts = () => [...document.querySelectorAll<HTMLElement>('[role="region"] [role="alertdialog"]')];

/** 떠 있는 토스트의 글. 먼저 뜬 것부터 */
export const toastTexts = (): string[] => toasts().map(labelOf);

/** 떠 있는 토스트 안의 단추 */
export const toastButton = (label: string) =>
  toasts()
    .flatMap((x) => [...x.querySelectorAll("button")])
    .find((b) => b.textContent === label || b.getAttribute("aria-label") === label);

export const clearToasts = () => toast.clear();

/** 떠 있는 확인·입력 창(dialog.tsx) */
export const askBox = () => document.querySelector(".ask-dialog")?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]') ?? null;

/** 그 창의 단추들. 확인은 늘 맨 오른쪽이다 */
export const askButtons = () => [...(askBox()?.querySelectorAll("button") ?? [])];
export const askOk = () => askButtons().at(-1) ?? null;

/** jsdom 은 inert 를 모른다. 창·메뉴가 떠 있는 동안 막힌 바깥이 포커스를 가져가지 못하게 브라우저처럼 맞춘다. 되돌리는 함수를 준다 */
export function blockFocusOutside(): () => void {
  const { focus } = HTMLElement.prototype;
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    if (!this.closest('[inert], [aria-hidden="true"]')) focus.call(this, options);
  };
  return () => void (HTMLElement.prototype.focus = focus);
}

/** 떠 있는 메뉴의 항목 */
export const menuEntry = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role^="menuitem"]')].find((b) => labelOf(b) === label || b.textContent === label);

/** 문서 위의 충돌 띠(DocPane.tsx). 저절로 읽히는 띠는 이것뿐이다 */
export const conflictBanner = (box: ParentNode) => box.querySelector('.doc-head ~ [role="alert"]');
