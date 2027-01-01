import { Document, parseDocument } from "yaml";
import { parseWidget } from "./widget.js";

/** 고르는 창에서 만들고 고칠 수 있는 종류 */
export const WIDGET_FORM_TYPES = ["kanban", "table", "cards", "query", "tasks"] as const;
export type WidgetFormType = (typeof WIDGET_FORM_TYPES)[number];

export interface WidgetForm {
  type: WidgetFormType;
  /** 노트를 모을 폴더. 폴더 하나로 적을 수 없는 것(태그, 여러 곳, 볼트 전체)이면 null 이고, null 이면 글의 것을 그대로 둔다 */
  from: string | null;
  group?: string;
  lanes?: string[];
  show?: string[];
}

const trimSlashes = (s: string) => s.replace(/^\/+|\/+$/g, "");
/** `#` 로 시작하는 것은 태그로 읽힌다(widget.ts 의 inFrom). 그런 이름의 폴더는 앞에 / 를 둔다 */
const fromText = (folder: string) => (folder.startsWith("#") ? `/${folder}` : folder);
const print = (doc: Document) => doc.toString({ lineWidth: 0, flowCollectionPadding: false }).trimEnd();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** 블록의 글을 고르는 창의 값으로 읽는다. 오류가 있거나 고르는 창에 없는 종류면 null */
export function readWidgetForm(source: string): WidgetForm | null {
  try {
    const spec = parseWidget(source);
    const raw = parseDocument(source).toJS() as Record<string, unknown>;
    const type = WIDGET_FORM_TYPES.find((t) => t === spec.type);
    if (!type) return null;
    const one = spec.from.length === 1 ? spec.from[0]! : null;
    return {
      type,
      from: one !== null && !one.startsWith("#") && trimSlashes(one) ? trimSlashes(one) : null,
      ...(raw.group !== undefined ? { group: spec.group } : {}),
      ...(spec.lanes ? { lanes: spec.lanes } : {}),
      ...(spec.show.length ? { show: spec.show } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * 고른 값을 블록의 글로 쓴다. source: 고치는 중이면 지금 글. 바뀐 것만 고쳐 쓰고, 고르는 창에 없는 조건·정렬·주석은 그대로 둔다.
 * 이름에 쉼표·대괄호·따옴표·콜론이 있어도 읽은 값이 같게 YAML 이 따옴표를 붙인다
 */
export function writeWidgetForm(source: string | null, form: WidgetForm): string {
  const was = source === null ? null : readWidgetForm(source);
  if (source !== null && was && same([was.type, was.from, was.group, was.lanes, was.show], [form.type, form.from, form.group, form.lanes, form.show]))
    return source;
  const doc = source === null || !was ? new Document({}) : parseDocument(source);
  const set = (key: string, value: unknown, before: unknown) => {
    if (same(value, before)) return;
    if (value === undefined || value === null) doc.delete(key);
    else doc.set(key, Array.isArray(value) ? doc.createNode(value, { flow: true }) : value);
  };
  set("type", form.type, was?.type);
  if (form.from !== null) set("from", fromText(form.from), was?.from == null ? undefined : fromText(was.from));
  set("group", form.group, was?.group);
  set("lanes", form.lanes?.length ? form.lanes : undefined, was?.lanes);
  set("show", form.show?.length ? form.show : undefined, was?.show);
  return print(doc);
}

/** 보일 개수만 바꾼 글 */
export function withWidgetLimit(source: string, limit: number): string {
  const doc = parseDocument(source);
  doc.set("limit", limit);
  return print(doc);
}
