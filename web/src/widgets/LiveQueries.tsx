import { Button } from "@develma/ui";
import { readWidgetForm } from "@keyring-notes/core";
import { Code, SquarePen } from "lucide-react";
import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "../Glyph";
import { t } from "../i18n";
import { Widget } from "../Widget";
import type { QueryHost, QueryHosts } from "./liveQuery";

/** 늘 같은 객체여야 한다. 글자를 칠 때마다 보드를 다시 그리지 않게 */
export interface QueryActions {
  open: (path: string) => void;
  /** 위젯에서 노트를 바꿨다. 미리보기의 위젯과 같은 것을 준다 */
  changed: (path: string) => void;
  edit: (source: string, el: HTMLElement) => void;
}

/** 편집기가 준 자리마다 위젯을 그린다 */
export const LiveQueries = memo(function LiveQueries({ hosts, actions }: { hosts: QueryHosts; actions: QueryActions }) {
  const list = useSyncExternalStore(hosts.subscribe, hosts.get);
  return list.map((h) => createPortal(<LiveQuery host={h} hosts={hosts} actions={actions} />, h.el, keyOf(h.el)));
});

const keys = new WeakMap<HTMLElement, string>();
let last = 0;
/** 자리의 차례가 바뀌어도 같은 자리는 같은 것을 이어 그린다 */
function keyOf(el: HTMLElement): string {
  const had = keys.get(el);
  if (had) return had;
  const key = `q${++last}`;
  keys.set(el, key);
  return key;
}

const LiveQuery = memo(function LiveQuery({ host, hosts, actions }: { host: QueryHost; hosts: QueryHosts; actions: QueryActions }) {
  const box = useRef<HTMLDivElement>(null);
  const { el, source, measure } = host;
  useEffect(() => {
    const ro = new ResizeObserver(([entry]) => {
      const height = entry!.contentRect.height;
      // 읽는 중의 한 줄짜리 글로 줄었다가 다시 늘지 않게, 다 그린 뒤에만 잰다
      if (box.current?.querySelector(".widget-loading")) return;
      hosts.heights.set(source, height);
      el.style.minHeight = "";
      measure();
    });
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, [el, source, hosts, measure]);
  return (
    <div ref={box}>
      <div className="query-tools">
        {!host.readOnly && readWidgetForm(source) && (
          <Button size="sm" color="neutral" startIcon={<Glyph of={SquarePen} />} onClick={() => actions.edit(source, el)}>
            {t("live.queryEdit")}
          </Button>
        )}
        <Button size="sm" color="neutral" startIcon={<Glyph of={Code} />} onClick={host.raw}>
          {t("live.queryRaw")}
        </Button>
      </div>
      <Widget source={source} onOpen={actions.open} onChanged={actions.changed} />
    </div>
  );
});
