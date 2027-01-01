import { Button, Field, IconButton, NativeSelect, Segment, SegmentedControl, Switch, Text, TextInput } from "@develma/ui";
import { Plus, X } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { isReviewed, otherWriters } from "./agentAccess";
import { folderLabel, GRANTS, levelLabel } from "./agentLevels";
import { admin, review, type AgentInfo, type Level } from "./api";
import { ErrorAlert } from "./forms";
import { Glyph } from "./Glyph";
import { t } from "./i18n";
import { Modal, useCloseGuard, useCompact } from "./Modal";
import { errorText } from "./toast";
import { TokenFields } from "./Token";

interface Row {
  path: string;
  level: (typeof GRANTS)[number];
  /** 사람이 직접 켜거나 끈 것. 없으면 처음 값이다 */
  ask?: boolean;
}
interface Known {
  agents: AgentInfo[];
  reviewPaths: string[];
}
interface Approval {
  on: boolean;
  /** 이 폴더에 승인 없이 쓸 수 있는 다른 에이전트 */
  others: string[];
  /** 이미 승인 대상이다 */
  already: boolean;
  /** 승인 대상으로 고른 위 폴더 */
  within: string | null;
}

/**
 * 폴더마다의 「승인한 뒤에 반영」. 승인은 폴더에 걸리는 설정이라 그 폴더에 쓰는 모두에게 미친다. 그래서 아무도 쓰지 않는 폴더면 처음부터 켜고,
 * 이미 쓰는 에이전트가 있으면 꺼 둔다. 폴더마다 따로 정해, 한 폴더의 사정이 다른 폴더를 끄지 않는다. 읽기만 하거나 폴더를 안 골랐으면 null 이다
 */
function approvals(rows: Row[], known: Known): (Approval | null)[] {
  const own = rows.map((r) => {
    if (!r.path || r.level === "read") return null;
    const already = isReviewed(known.reviewPaths, r.path);
    const others = already ? [] : otherWriters(known.agents, r.path, known.reviewPaths);
    return { already, others, on: already || (r.ask ?? others.length === 0) };
  });
  return own.map((a, i) => {
    if (!a) return null;
    const at = a.already
      ? -1
      : own.findIndex((b, j) => j !== i && b?.on && !b.already && rows[j]!.path !== rows[i]!.path && isReviewed([rows[j]!.path], rows[i]!.path));
    return at < 0 ? { ...a, within: null } : { ...a, on: true, within: rows[at]!.path };
  });
}

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const quoted = (names: string[]) => names.map((n) => `‘${n}’`).join(", ");
const read = async (): Promise<Known> => {
  const [agents, { reviewPaths }] = await Promise.all([admin.agents(), review.settings()]);
  return { agents, reviewPaths };
};

/** 새 에이전트의 이름, 볼 수 있는 폴더, 권한, 승인을 한 번에 정한다. 토큰은 권한을 건 뒤에 보인다 */
export function NewAgent({ folders, onClose, onCreated }: { folders: string[]; onClose: () => void; onCreated: () => void }) {
  const [known, setKnown] = useState<Known | null>(null);
  const [name, setName] = useState("");
  const [rows, setRows] = useState<Row[]>([{ path: "", level: "read" }]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setKnown(await read());
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const bad = !name ? null : !NAME.test(name) ? t("admin.agents.nameInvalid") : known?.agents.some((a) => a.name === name) ? t("admin.agents.nameTaken") : null;
  const picked = rows.filter((r) => r.path);
  const asks = known ? approvals(rows, known) : rows.map(() => null);
  const change = (at: number, patch: Partial<Row>) => setRows((l) => l.map((r, i) => (i === at ? { ...r, ...patch } : r)));

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const now = await read();
      const again = approvals(rows, now);
      setKnown(now);
      // 켜고 끈 것이 그사이 달라졌으면 보인 것과 다르게 만들지 않는다
      if (again.some((a, i) => a?.on !== asks[i]?.on)) return setError(t("admin.agents.changed"));
      const targets = rows.flatMap((r, i) => (again[i]?.on && !again[i].already && !again[i].within ? [r.path] : []));
      setMade(await createAgent(name, Object.fromEntries(picked.map((r) => [r.path, r.level])), targets));
      onCreated();
    } catch (e) {
      setError(errorText(e));
      onCreated();
    } finally {
      setBusy(false);
    }
  };

  if (made)
    return (
      <Modal
        title={t("admin.agents.tokenTitle", { name: made.name })}
        size="md"
        onClose={onClose}
        footer={<Button onClick={onClose}>{t("admin.token.done")}</Button>}
      >
        <KeepToken name={made.name} />
        <TokenFields {...made} />
      </Modal>
    );
  return (
    <Modal
      title={t("admin.agents.new")}
      size="md"
      onClose={onClose}
      footer={
        <>
          <Button color="neutral" disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button loading={busy} disabled={busy || !known || !name || !!bad || picked.length === 0} onClick={() => void create()}>
            {t("common.create")}
          </Button>
        </>
      }
    >
      <KeepDraft on={!!name || picked.length > 0} />
      {error && (
        <ErrorAlert
          onClose={known ? () => setError(null) : undefined}
          action={
            !known && (
              <Button size="sm" color="neutral" onClick={() => void load()}>
                {t("common.retry")}
              </Button>
            )
          }
        >
          {error}
        </ErrorAlert>
      )}
      <Field label={t("admin.agents.name")} description={t("admin.agents.nameHint")} isInvalid={!!bad} errorMessage={bad}>
        <TextInput
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="meeting-bot"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-autofocus
        />
      </Field>
      <div className="agent-rows" role="group" aria-label={t("admin.agents.folders")}>
        <Text as="p" size="sm" className="agent-rows-name">
          {t("admin.agents.folders")}
        </Text>
        {rows.map((r, i) => (
          <FolderRow
            key={i}
            row={r}
            folders={folders}
            taken={rows.flatMap((x, j) => (j === i ? [] : [x.path]))}
            approval={asks[i] ?? null}
            onChange={(patch) => change(i, patch)}
            onRemove={rows.length > 1 ? () => setRows((l) => l.filter((_, j) => j !== i)) : undefined}
          />
        ))}
        <div>
          <Button color="neutral" size="sm" startIcon={<Glyph of={Plus} />} onClick={() => setRows((l) => [...l, { path: "", level: "read" }])}>
            {t("admin.agents.addFolder")}
          </Button>
        </div>
      </div>
      <Text as="p" size="sm" color="muted">
        {t("admin.agents.foldersHint")}
      </Text>
    </Modal>
  );
}

function FolderRow({
  row,
  folders,
  taken,
  approval,
  onChange,
  onRemove,
}: {
  row: Row;
  folders: string[];
  taken: string[];
  approval: Approval | null;
  onChange: (patch: Partial<Row>) => void;
  onRemove?: () => void;
}) {
  const compact = useCompact();
  const why = useId();
  const setLevel = (level: string | number) => onChange({ level: level as Row["level"] });
  return (
    <div className="agent-row">
      <div className="agent-row-top">
        {/* 폴더를 바꾸면 사정이 다르다. 켜고 끈 것을 처음 값으로 되돌린다 */}
        <NativeSelect aria-label={t("admin.agents.folder")} value={row.path} onChange={(e) => onChange({ path: e.target.value, ask: undefined })}>
          <option value="">{t("admin.agents.pickFolder")}</option>
          {["/", ...folders].map((f) => (
            <option key={f} value={f} disabled={taken.includes(f)}>
              {folderLabel(f)}
            </option>
          ))}
        </NativeSelect>
        {onRemove && <IconButton label={t("admin.agents.removeFolder")} icon={<Glyph of={X} />} onClick={onRemove} />}
      </div>
      {compact ? (
        <NativeSelect aria-label={t("admin.agents.permission")} value={row.level} onChange={(e) => setLevel(e.target.value)}>
          {GRANTS.map((l) => (
            <option key={l} value={l}>
              {levelLabel(l)}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <SegmentedControl aria-label={t("admin.agents.permission")} value={row.level} onChange={setLevel}>
          {GRANTS.map((l) => (
            <Segment key={l} value={l}>
              {levelLabel(l)}
            </Segment>
          ))}
        </SegmentedControl>
      )}
      <Text as="p" size="sm" color="muted">
        {t(`admin.agents.can.${row.level}`)}
      </Text>
      {approval && (
        <>
          <Switch isSelected={approval.on} isDisabled={approval.already || !!approval.within} onChange={(ask) => onChange({ ask })} aria-describedby={why}>
            {t("admin.agents.ask")}
          </Switch>
          <Text as="p" size="sm" color="muted" id={why}>
            {approval.already
              ? t("admin.agents.askAlready")
              : approval.within
                ? t("admin.agents.askWithin", { path: folderLabel(approval.within) })
                : approval.others.length > 0 && t(approval.on ? "admin.agents.askOn" : "admin.agents.askOff", { names: quoted(approval.others) })}
          </Text>
        </>
      )}
    </div>
  );
}

/** 창 안에서만 알 수 있어 따로 둔다. 모르고 닫지 않게 한다 */
function KeepToken({ name }: { name: string }) {
  useCloseGuard({ kind: "confirm", reason: t("admin.agents.tokenGuard", { name }) });
  return null;
}
function KeepDraft({ on }: { on: boolean }) {
  useCloseGuard(on ? { kind: "confirm", reason: t("admin.agents.newUnsaved") } : null);
  return null;
}

/**
 * 에이전트를 만들고 승인 대상과 규칙을 건다. 규칙이 없는 에이전트는 아무것도 못 하므로 규칙을 맨 뒤에 건다: 먼저 걸면 그사이 승인 없이 쓸 수 있다.
 * 가운데에서 실패하면 만든 것을 되돌리고 던진다. 되돌리지 못한 것은 오류에 적는다
 */
async function createAgent(name: string, rules: Record<string, Level>, targets: string[]): Promise<{ name: string; token: string }> {
  const made = await admin.createAgent(name);
  let added: string[] = [];
  try {
    if (targets.length > 0) {
      const { reviewPaths } = await review.settings();
      added = targets.filter((p) => !reviewPaths.includes(p));
      await review.saveSettings([...reviewPaths, ...added]);
    }
    await admin.setRules(name, rules);
    return made;
  } catch (e) {
    const left: string[] = [];
    await admin.removeAgent(name).catch(() => left.push(t("admin.agents.leftAgent", { name })));
    if (added.length > 0)
      await review
        .settings()
        .then(({ reviewPaths }) => review.saveSettings(reviewPaths.filter((p) => !added.includes(p))))
        .catch(() => left.push(t("admin.agents.leftTargets", { list: added.map(folderLabel).join(", ") })));
    throw left.length ? new Error([...left, errorText(e)].join(" ")) : e;
  }
}
