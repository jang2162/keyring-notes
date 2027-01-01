import { Alert, Button, Segment, SegmentedControl, Text } from "@develma/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { conflictParts, type Part, type Side } from "./conflictParts";
import { ErrorAlert } from "./forms";
import { t } from "./i18n";
import { Modal } from "./Modal";
import type { Compared } from "./noteSync";
import { errorText } from "./toast";
import { stemOf } from "./Tree";

type Pick = Extract<Part, { kind: "pick" }>;
/** 내용이 그대로인 곳은 다시 비교해도 고른 것을 이어 쓴다 */
const sameSpot = (a: Part, b: Part) => a.kind === "pick" && b.kind === "pick" && a.field === b.field && a.server === b.server && a.mine === b.mine;

/**
 * 충돌한 두 글을 곳마다 나란히 보고 남길 것을 고른다. 고르기만 하는 동안에는 아무것도 바뀌지 않고, 닫아도 내 글은 편집기에 그대로 있다.
 * isKept: 서버의 글이 버전 기록에 있는가. 있을 때만 남는다고 적는다
 */
export function ConflictDialog({
  path,
  local,
  load,
  isKept,
  onResolve,
  onCopy,
  onClose,
}: {
  path: string;
  local: boolean;
  load: () => Promise<Compared | null>;
  isKept: (server: string) => Promise<boolean>;
  onResolve: (text: string, seen: Compared) => Promise<"saved" | "changed">;
  onCopy: () => void;
  onClose: () => void;
}) {
  const [seen, setSeen] = useState<Compared | null>(null);
  const [picks, setPicks] = useState<Record<number, Side>>({});
  const [kept, setKept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);

  const view = useMemo(() => seen && conflictParts(seen.server, seen.mine, seen.base), [seen]);
  const start = useCallback(
    async (before?: { parts: Part[]; picks: Record<number, Side> }) => {
      try {
        const next = await load();
        if (!next) return onClose();
        const { parts } = conflictParts(next.server, next.mine, next.base);
        setPicks(
          Object.fromEntries(
            parts.flatMap((p, i) => {
              const was = before ? before.parts.findIndex((q) => sameSpot(p, q)) : -1;
              const side = (was >= 0 ? before!.picks[was] : undefined) ?? (p.kind === "pick" ? p.auto : undefined);
              return side ? [[i, side]] : [];
            }),
          ),
        );
        setSeen(next);
        setError(null);
        setKept(false);
        setKept(await isKept(next.server).catch(() => false));
      } catch (e) {
        setError(errorText(e));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path],
  );
  useEffect(() => void start(), [start]);

  const parts = view?.parts ?? [];
  const spots = parts.flatMap((p, i) => (p.kind === "pick" ? [i] : []));
  const shown = parts.flatMap((p, i) => (p.kind === "same" && p.field ? [] : [i]));
  const left = spots.filter((i) => !picks[i]).length;
  const server = t(local ? "conflict.disk" : "conflict.server");

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if ((await onResolve(view!.compose(picks), seen!)) === "saved") return onClose();
      setAgain(true);
      await start({ parts, picks });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t("conflict.title", { name: stemOf(path) })}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button color="neutral" disabled={busy} onClick={onCopy}>
            {t("doc.saveCopy")}
          </Button>
          <Button disabled={!seen || busy || left > 0} onClick={() => void save()}>
            {left > 0 ? t("conflict.left", { count: left }) : t("conflict.save")}
          </Button>
        </>
      }
    >
      {again && <Alert color="warn">{t("conflict.again")}</Alert>}
      {error && (
        <ErrorAlert
          action={
            !seen && (
              <Button size="sm" color="neutral" onClick={() => void start()}>
                {t("common.retry")}
              </Button>
            )
          }
        >
          {error}
        </ErrorAlert>
      )}
      {!seen && !error && <Text color="muted">{t("common.loading")}</Text>}
      {seen && (
        <Text as="p">
          {spots.length ? t("conflict.intro", { count: spots.length }) : t("conflict.none")}
          {parts.some((p) => p.kind === "pick" && p.auto) && ` ${t("conflict.introAuto")}`}
        </Text>
      )}
      <div className="conflict-parts">
        {shown.map((i) => {
          const p = parts[i]!;
          return p.kind === "same" ? (
            <Context key={i} text={p.text} head={i !== shown[0]} tail={i !== shown.at(-1)} />
          ) : (
            <Spot key={i} part={p} index={spots.indexOf(i) + 1} server={server} side={picks[i]} onPick={(side) => setPicks((s) => ({ ...s, [i]: side }))} />
          );
        })}
      </div>
      {seen && left === 0 && kept && <Alert color="info">{t(local ? "conflict.keptDisk" : "conflict.kept")}</Alert>}
    </Modal>
  );
}

function Spot({ part, index, server, side, onPick }: { part: Pick; index: number; server: string; side: Side | undefined; onPick: (side: Side) => void }) {
  const field = part.field === undefined ? null : part.field === "" ? t("conflict.fields") : t("conflict.field", { name: part.field });
  return (
    <section className="conflict-spot">
      {field && (
        <Text as="p" size="sm" color="muted">
          {field}
        </Text>
      )}
      <div className="conflict-two">
        <OneSide label={server} text={part.server} on={side === "server" || side === "both"} />
        <OneSide label={t("conflict.mine")} text={part.mine} on={side === "mine" || side === "both"} />
      </div>
      <SegmentedControl
        aria-label={part.field ? t("conflict.pickField", { name: part.field }) : t("conflict.pick", { index })}
        value={side ?? ""}
        onChange={(v) => onPick(v as Side)}
      >
        <Segment value="server">{server}</Segment>
        <Segment value="mine">{t("conflict.mine")}</Segment>
        {part.both && <Segment value="both">{t("conflict.both")}</Segment>}
      </SegmentedControl>
    </section>
  );
}

/** 한쪽의 글. 없는 것과 빈 줄은 눈에 보이지 않아 글로 적는다 */
function OneSide({ label, text, on }: { label: string; text: string; on: boolean }) {
  const blank = text !== "" && text.trim() === "";
  return (
    <div className={on ? "on" : undefined}>
      <Text size="sm" color="muted">
        {label}
      </Text>
      {text === "" || blank ? (
        <Text as="p" color="muted">
          {blank ? t("conflict.blank", { count: text.split("\n").length - (text.endsWith("\n") ? 1 : 0) }) : t("conflict.empty")}
        </Text>
      ) : (
        <pre dir="auto">{text.replace(/\r?\n$/, "")}</pre>
      )}
    </div>
  );
}

const AROUND = 2;
/** 다른 곳의 앞뒤 몇 줄. 어디인지 알 만큼만 보인다 */
function Context({ text, head, tail }: { text: string; head: boolean; tail: boolean }) {
  const lines = text.replace(/\r?\n$/, "").split("\n");
  const first = head ? lines.slice(0, AROUND) : [];
  const last = tail ? lines.slice(Math.max(first.length, lines.length - AROUND)) : [];
  const gone = lines.length - first.length - last.length;
  return (
    <div className="conflict-same">
      {first.length > 0 && <pre dir="auto">{first.join("\n")}</pre>}
      {gone > 0 && (
        <Text as="p" size="sm" color="muted">
          {t("review.unchanged", { count: gone })}
        </Text>
      )}
      {last.length > 0 && <pre dir="auto">{last.join("\n")}</pre>}
    </div>
  );
}
