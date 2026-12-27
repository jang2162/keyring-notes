import { parseFragment, serialize, type DefaultTreeAdapterTypes as T } from "parse5";

/**
 * 공유 화면에 내보낼 HTML 을 거른다. 노트에 적은 HTML 과 우리 규칙이 만든 HTML 이 같은 길을 지난다.
 * 허용한 것만 적는다 — 모르는 태그와 속성은 저절로 빠진다. 적지 않은 태그는 껍데기만 벗기고 글은 남긴다.
 */
const words = (s: string) => new Set(s.split(" "));
const TAGS = words(
  "a abbr b bdi bdo blockquote br caption cite code col colgroup dd del details dfn div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i ins kbd li mark ol p pre q rp rt ruby s samp section small span strong sub summary sup table tbody td tfoot th thead time tr u ul var wbr",
);
/** 안의 글까지 버리는 태그 */
const DROP = words(
  "script style iframe object embed svg math template noscript noembed noframes xmp plaintext textarea select option button form input title link meta base head frame frameset video audio source track canvas portal dialog",
);
const ATTRS = words("align alt colspan dir height lang open reversed rowspan scope span start title valign width");
/** 우리 규칙이 붙이는 이름만. 노트가 공유 화면의 다른 부분(목록, 버튼)을 흉내 내지 못한다 */
const CLASS = /^(?:callout(?:-[a-z]+)?|task-item|toc(?:-\d)?|link-name|plain-link|footnote[a-z-]*)$/;
/** 각주(markdown-it-footnote)와 anchorId 가 만든 것 */
const ID = /^(?:fn(?:ref)?[\w:-]*|k-[\w-]{10})$/;
/** 겹친 깊이. 깊이 겹친 태그는 읽는 것만으로 오래 걸린다(닫을 때마다 되짚는다) */
export const MAX_DEPTH = 500;
const VOID = words("br img hr wbr input col");

export interface Cleaner {
  /** 링크의 주소. null 이면 링크를 벗기고 글만 남긴다 */
  href: (href: string) => { href: string; external?: boolean } | null;
  image: (src: string) => { src: string } | "external" | null;
  /** 바깥 이미지를 바꾼 링크의 글 */
  external: (alt: string) => string;
  /** 내보내지 않는 이미지 자리의 글 */
  missing: (alt: string) => string;
  /** 우리 HTML 을 끼울 자리의 이름. 그릴 때마다 새로 뽑아 노트가 지어내지 못한다 */
  slot: string;
}

const element = (tag: string, attrs: Record<string, string>, text = ""): T.Element => {
  const e = parseFragment(`<${tag}></${tag}>`).childNodes[0] as T.Element;
  e.attrs = Object.entries(attrs).map(([name, value]) => ({ name, value }));
  e.childNodes = text ? [{ nodeName: "#text", value: text, parentNode: e }] : [];
  return e;
};
/** 새 창이 이 화면을 모르고, 주소도 넘기지 않는다 */
const OUTSIDE = { target: "_blank", rel: "noopener noreferrer nofollow" };

function tooDeep(html: string): boolean {
  const open: string[] = [];
  for (const m of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)/gi)) {
    const tag = m[2].toLowerCase();
    if (m[1]) {
      if (open.at(-1) === tag) open.pop();
    } else if (!VOID.has(tag) && open.push(tag) > MAX_DEPTH) return true;
  }
  return false;
}

/** 허용한 것만 남긴 HTML. 너무 깊으면 null */
export function cleanHtml(html: string, c: Cleaner): string | null {
  if (tooDeep(html)) return null;
  const root = parseFragment(html);
  const walk = (parent: T.ParentNode) => {
    const out: T.ChildNode[] = [];
    for (const n of parent.childNodes) {
      if (n.nodeName === "#text") out.push(n);
      if (!("tagName" in n)) continue;
      const attr = (name: string) => n.attrs.find((a) => a.name === name)?.value;
      if (n.tagName === "kn-slot") {
        const i = attr("data-i") ?? "";
        if (i.startsWith(`${c.slot}-`) && /^\d+$/.test(i.slice(c.slot.length + 1))) out.push({ nodeName: "#comment", data: i, parentNode: null });
        // 닫히지 않은 자리에 딸려 온 형제를 잃지 않는다
        walk(n);
        out.push(...n.childNodes);
        continue;
      }
      if (DROP.has(n.tagName)) continue;
      if (n.tagName === "img") {
        const src = attr("src") ?? "";
        const alt = attr("alt") ?? "";
        const to = c.image(src);
        if (to === "external") {
          out.push(element("a", { class: "external-image", href: src.startsWith("//") ? `https:${src}` : src, ...OUTSIDE }, c.external(alt)));
        } else if (to) {
          const width = attr("width");
          out.push(element("img", { src: to.src, alt, loading: "lazy", ...(width && /^\d{1,4}$/.test(width) ? { width } : {}) }));
        } else out.push(element("span", { class: "omitted" }, c.missing(alt)));
        continue;
      }
      walk(n);
      if (!TAGS.has(n.tagName)) {
        out.push(...n.childNodes);
        continue;
      }
      const kept = n.attrs.filter((a) => ATTRS.has(a.name));
      // 마크다운 표의 정렬은 style 로 온다
      const align = /^text-align:(left|center|right)$/.exec(attr("style") ?? "")?.[1];
      if (align && (n.tagName === "th" || n.tagName === "td")) kept.push({ name: "align", value: align });
      const names = (attr("class") ?? "").split(/\s+/).filter((x) => CLASS.test(x));
      const id = attr("id");
      if (n.tagName === "a") {
        const to = c.href(attr("href") ?? "#");
        if (to) {
          kept.push({ name: "href", value: to.href });
          if (to.external) for (const [name, value] of Object.entries(OUTSIDE)) kept.push({ name, value });
        } else {
          n.tagName = n.nodeName = "span";
          names.push("plain-link");
        }
      }
      if (names.length > 0) kept.push({ name: "class", value: names.join(" ") });
      if (id && ID.test(id)) kept.push({ name: "id", value: id });
      n.attrs = kept;
      if (n.tagName === "table") {
        // 넓은 표는 표만 옆으로 민다. 키보드로도 밀 수 있게 초점을 받는다
        const wrap = element("div", { class: "table-wrap", tabindex: "0" });
        wrap.childNodes = [n];
        n.parentNode = wrap;
        out.push(wrap);
      } else out.push(n);
    }
    parent.childNodes = out;
    for (const n of out) n.parentNode = parent;
  };
  walk(root);
  return serialize(root);
}
