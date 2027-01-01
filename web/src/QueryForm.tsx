import { Button, Checkbox, Field, NativeSelect, Segment, SegmentedControl, Text } from "@develma/ui";
import { readWidgetForm, WIDGET_FORM_TYPES, withWidgetLimit, writeWidgetForm, type WidgetForm, type WidgetFormType } from "@keyring-notes/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, type ListWidgetResult } from "./api";
import { ErrorAlert } from "./forms";
import { t } from "./i18n";
import { Modal } from "./Modal";
import { pathLabel } from "./pathLabel";
import { errorText } from "./toast";
import { groupKey, Widget } from "./Widget";
import { askable, defaultGroup, fieldsIn, laneOrder, type QueryField } from "./widgets/queryFields";

/** 속성과 칸을 찾으려고 읽을 노트 수 */
const SAMPLE = 500;
const SHOWN = 3;

interface Found {
  /** 무엇을 읽은 것인가 */
  from: string | null;
  notes: number;
  fields: QueryField[];
}

/** 그 폴더의 노트에 적힌 속성을 찾는다. 노트를 하나씩 읽지 않고, 이름을 먼저 받아 한 번에 묻는다 */
async function find(from: string | null, source: string | null): Promise<Found> {
  const show = (await api.properties()).map((p) => p.key).filter(askable);
  // 지금 글의 조건은 지키고, 개수만 정한 만큼 읽는다
  const r = (await api.widget(withWidgetLimit(writeWidgetForm(source, { type: "table", show, from }), SAMPLE))) as ListWidgetResult;
  return { from, notes: r.total, fields: fieldsIn(r.rows, (v) => (v == null || v === "" ? "" : groupKey(v))) };
}

/**
 * 칸반, 표, 카드, 목록, 할 일을 골라서 만들고 고치는 창. source: 고치는 중이면 지금 블록의 글.
 * 고르지 않은 것(조건, 정렬, 개수)은 글에 있던 그대로 둔다(packages/core 의 widgetForm.ts)
 */
export function QueryForm({
  kind,
  source,
  folders,
  here,
  onClose,
  onDone,
}: {
  kind: WidgetFormType;
  source: string | null;
  folders: string[];
  /** 새로 만들 때 처음에 고를 폴더 */
  here: string;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const [was] = useState<WidgetForm | null>(() => (source === null ? null : readWidgetForm(source)));
  const [type, setType] = useState<WidgetFormType>(was?.type ?? kind);
  const [from, setFrom] = useState<string | null>(was ? was.from : here);
  const [group, setGroup] = useState<string | null>(was?.group ?? null);
  const [show, setShow] = useState<string[] | null>(was ? (was.show ?? []) : null);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 부품은 넘친 단추를 숨긴다. 휴대폰에서 말이 길어 다 들어가지 않으면 고르는 칸으로 보인다
  const kinds = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const row = kinds.current?.firstElementChild;
    if (row && row.scrollWidth > row.clientWidth + 1) setFits(false);
  }, []);

  useEffect(() => {
    let on = true;
    setError(null);
    find(from, source).then(
      (f) => on && setFound(f),
      (e) => on && setError(errorText(e)),
    );
    return () => void (on = false);
  }, [from, source]);

  const ready = found?.from === from ? found : null;
  const fields = ready?.fields ?? [];
  const by = group ?? was?.group ?? (ready ? defaultGroup(fields, ready.notes) : "");
  const groups = [...new Set([...(by ? [by] : []), ...fields.map((f) => f.key)])];
  const lanes = useMemo(() => {
    const seen = laneOrder(fields.find((f) => f.key === by)?.values ?? []);
    // 고치는 중이면 사람이 정한 칸과 차례를 지키고, 새로 생긴 값만 뒤에 붙인다
    const kept = was?.lanes && by === (was.group ?? "status") && from === was.from ? was.lanes : [];
    return [...kept, ...seen.filter((v) => !kept.includes(v))];
  }, [fields, by, was, from]);
  const offered = [...new Set([...(was?.show ?? []), ...fields.map((f) => f.key)])].filter((k) => type !== "kanban" || k !== by);
  const picked = (
    show ??
    fields
      .filter((f) => f.key !== by || type !== "kanban")
      .slice(0, SHOWN)
      .map((f) => f.key)
  ).filter((k) => offered.includes(k));
  const withShow = type === "kanban" || type === "table" || type === "cards";

  const form: WidgetForm = {
    type,
    from,
    ...(type === "kanban" ? { group: by || undefined, lanes } : type === was?.type ? { group: was.group, lanes: was.lanes } : {}),
    // 표는 보일 것을 정하지 않으면 이름과 수정일이다. 이름을 늘 앞에 둔다
    show: withShow
      ? type === "table" && picked.length > 0 && !picked.includes("title") && !was
        ? ["title", ...picked]
        : picked
      : type === was?.type
        ? was.show
        : undefined,
  };
  const text = writeWidgetForm(source, form);
  const can = !!ready && (type !== "kanban" || !!by);
  const toggle = (key: string, on: boolean) => setShow(offered.filter((k) => (k === key ? on : picked.includes(k))));

  return (
    <Modal
      title={t(source === null ? "queryForm.insertTitle" : "queryForm.editTitle")}
      onClose={onClose}
      head={
        fits && (
          <div ref={kinds} style={{ display: "contents" }}>
            <SegmentedControl aria-label={t("queryForm.kind")} value={type} onChange={(v) => setType(v as WidgetFormType)}>
              {WIDGET_FORM_TYPES.map((k) => (
                <Segment key={k} value={k}>
                  {t(`insert.${k}`)}
                </Segment>
              ))}
            </SegmentedControl>
          </div>
        )
      }
    >
      <div className="query-form">
        <div className="query-side">
          {!fits && (
            <Field label={t("queryForm.kind")}>
              <NativeSelect value={type} onChange={(e) => setType(e.target.value as WidgetFormType)}>
                {WIDGET_FORM_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {t(`insert.${k}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={t("queryForm.folder")} description={ready ? t("queryForm.notes", { count: ready.notes }) : undefined}>
            <NativeSelect value={from ?? ""} onChange={(e) => (setFrom(e.target.value || null), setGroup(null), setShow(null))}>
              {was && was.from === null && <option value="">{t("queryForm.asIs")}</option>}
              {[...new Set([...(from ? [from] : []), ...folders])].map((f) => (
                <option key={f} value={f}>
                  {pathLabel(f)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          {type === "kanban" && ready && groups.length === 0 && (
            <Text as="p" color="muted">
              {t("queryForm.noFields")}
            </Text>
          )}
          {type === "kanban" && groups.length > 0 && (
            <Field label={t("queryForm.group")} description={lanes.length ? t("queryForm.lanes", { list: lanes.join(", ") }) : undefined}>
              <NativeSelect value={by} onChange={(e) => setGroup(e.target.value)}>
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {withShow && offered.length > 0 && (
            <div role="group" aria-label={t("queryForm.show")} className="query-show">
              <Text size="sm">{t("queryForm.show")}</Text>
              {offered.map((k) => (
                <Checkbox key={k} isSelected={picked.includes(k)} onChange={(on) => toggle(k, on)}>
                  {k}
                </Checkbox>
              ))}
            </div>
          )}
          <Button disabled={!can} onClick={() => onDone(text)}>
            {t(source === null ? "queryForm.insert" : "queryForm.update")}
          </Button>
        </div>
        {/* 보기만 한다. 여기서 카드를 옮기면 노트가 바뀐다 */}
        <div className="query-preview markdown-body" inert aria-label={t("queryForm.preview")}>
          {can && <Widget source={text} onOpen={() => undefined} onChanged={() => undefined} />}
        </div>
      </div>
    </Modal>
  );
}
