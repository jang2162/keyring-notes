/** 미리보기(markdown.ts)의 ```keyring-widget 자리 */
export function keyringSlotHtml(index: number, line: number): string {
  return `<div class="kw-slot" data-kw="${index}" data-kw-line="${line}"></div>`;
}
