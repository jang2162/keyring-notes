/** 인쇄할 종이(Print.tsx)가 다 그려졌는지 보고, 종이에서만 필요한 손질을 한다 */

/** 이 시간이 지나도 덜 그려졌으면 그대로 인쇄하고 알린다 */
export const PRINT_LIMIT_MS = 20_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** 기기 볼트의 그림은 바이트를 읽을 때까지 이렇게 시작하는 주소다(localApi.ts 의 rawUrl) — 빈 주소라 img.complete 는 참이다 */
const NOT_READ_YET = "data:,";

/** 아직 그리는 중인 자리. 임베드한 노트 안의 위젯은 그리지 않으므로 치지 않는다(enhance.ts 의 fillEmbed) */
export function unfinished(root: HTMLElement): HTMLElement | null {
  const widgets = root.querySelectorAll<HTMLElement>('.widget-slot:empty, .widget-loading, .kw-slot:not([aria-busy]), [aria-busy="true"]');
  for (const el of widgets) if (!el.closest(".note-embed")) return el;
  for (const img of root.querySelectorAll("img")) if (!img.complete || img.getAttribute("src")?.startsWith(NOT_READ_YET)) return img;
  return null;
}

/**
 * root 안이 다 그려질 때까지 기다린다. 시한을 넘기면 false.
 * pending: 아직 끝나지 않은 일의 수(enhance 의 track). reveal: 기다리는 자리를 창 안에 놓는다 — 브라우저는 창 밖의 iframe 을 그리지 않는다
 */
export async function waitDrawn(
  root: HTMLElement,
  o: { pending: () => number; reveal?: (el: HTMLElement) => void; alive?: () => boolean; limit?: number },
): Promise<boolean> {
  const until = Date.now() + (o.limit ?? PRINT_LIMIT_MS);
  // 한 일이 끝나며 다음 일을 만든다(임베드 안의 그림, React 의 다음 그리기) — 조용한 것이 이어져야 끝이다
  let quiet = 0;
  while (quiet < 3) {
    if (o.alive && !o.alive()) return false;
    if (Date.now() >= until) return false;
    // 접힌 채 시작하는 콜아웃. 닫힌 동안은 안의 것이 그려지지 않으므로 기다리기 전에 편다
    for (const d of root.querySelectorAll<HTMLDetailsElement>("details:not([open])")) d.open = true;
    const el = unfinished(root);
    if (el || o.pending() > 0) {
      quiet = 0;
      if (el) o.reveal?.(el);
    } else {
      quiet++;
      // 글꼴은 그 글자가 자리에 놓인 뒤에야 받기 시작한다
      await Promise.race([document.fonts?.ready, sleep(Math.max(0, until - Date.now()))]);
    }
    await sleep(40);
  }
  return true;
}

/** 종이에서 쓸모없는 앱 안 링크는 글자로 두고, 목차는 그 제목으로 가는 링크로 바꾼다(PDF 에서 눌린다) */
export function paperLinks(root: HTMLElement) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>("a")) {
    const line = a.classList.contains("toc-link") && !a.closest(".note-embed") ? a.dataset.headingLine : undefined;
    const heading = line && root.querySelector<HTMLElement>(`:is(h1, h2, h3, h4, h5, h6)[data-line="${CSS.escape(line)}"]`);
    if (heading) {
      heading.id = `print-h-${line}`;
      a.setAttribute("href", `#${heading.id}`);
    } else if (a.dataset.wikilink !== undefined || /^#(\/|$)/.test(a.getAttribute("href") ?? "")) a.removeAttribute("href");
  }
}

/** 이보다 긴 낱말(주소·경로)은 표를 종이보다 넓게 만든다 */
const LONG_WORD = /\S{20,}/;

/** 종이에는 가로 스크롤이 없다: 넓은 표는 칸 안에서 낱말을 끊고(긴 낱말이 든 칸부터), 넓은 수식은 글자를 줄인다 */
export function fitWidth(root: HTMLElement) {
  for (const table of root.querySelectorAll("table")) {
    const room = table.parentElement!.clientWidth;
    if (!room || table.offsetWidth <= room) continue;
    for (const cell of table.querySelectorAll("th, td")) if (LONG_WORD.test(cell.textContent ?? "")) cell.classList.add("print-break");
    if (table.offsetWidth > room) table.classList.add("print-break");
  }
  for (const el of root.querySelectorAll<HTMLElement>(".math-display")) {
    if (el.clientWidth && el.scrollWidth > el.clientWidth) el.style.fontSize = `${Math.floor((el.clientWidth / el.scrollWidth) * 98)}%`;
  }
}

/**
 * 제목이 바로 뒤의 나눌 수 없는 것(그림·다이어그램·위젯)과 떨어지지 않게 그 안의 맨 앞으로 옮긴다. WebKit 은 break-after: avoid 를 모른다.
 * 제목 쪽을 옮긴다 — iframe 을 옮기면 위젯이 처음부터 다시 열린다
 */
export function keepHeadings(root: HTMLElement) {
  const isHeading = (el: Element | null | undefined) => !!el && /^H[1-6]$/.test(el.tagName);
  for (const h of root.querySelectorAll<HTMLElement>(":scope > :is(h1, h2, h3, h4, h5, h6)")) {
    if (isHeading(h.previousElementSibling) || h.parentElement !== root) continue;
    const group: Element[] = [h];
    let next: Element | null = h.nextElementSibling;
    for (; isHeading(next); next = next!.nextElementSibling) group.push(next!);
    // 그림만 있는 문단은 p 없이 그림만 놓인다
    if (next?.matches("img")) {
      const box = document.createElement("div");
      next.replaceWith(box);
      box.append(next);
      next = box;
    } else if (!next?.matches(".mermaid-slot, .kw-slot, .widget-slot, p:has(> img:only-child)")) continue;
    next.classList.add("print-keep");
    next.prepend(...group);
  }
}

/**
 * 표의 줄이 쪽 사이에서 쪼개지지 않게 칸의 내용을 상자로 감싼다. WebKit 은 tr 의 break-inside: avoid 를 모르고 칸 안 블록의 것은 안다.
 * 한 줄의 상자 높이를 같게 한다 — 다르면 낮은 칸만 앞 쪽에 남는다
 */
export function keepRows(root: HTMLElement) {
  const rows = new Map<Element, HTMLElement[]>();
  for (const cell of root.querySelectorAll("th, td")) {
    if (cell.closest(".widget-slot, .kw-slot")) continue;
    const box = document.createElement("div");
    box.className = "print-cell";
    box.append(...cell.childNodes);
    cell.append(box);
    const row = cell.parentElement!;
    rows.set(row, [...(rows.get(row) ?? []), box]);
  }
  // 다 잰 뒤에 쓴다 — 번갈아 하면 줄마다 표를 다시 배치한다
  const heights = [...rows.values()].map((boxes) => Math.max(...boxes.map((b) => b.offsetHeight)));
  [...rows.values()].forEach((boxes, i) => heights[i] && boxes.forEach((b) => (b.style.minHeight = `${heights[i]}px`)));
}
