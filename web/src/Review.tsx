import { Alert, Badge, Button, Heading, Link, List, ListItem, RelativeTime, Segment, SegmentedControl, Text, Textarea } from "@develma/ui";
import { VAULT_LANGS, vaultText } from "@keyring-notes/core";
import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, review, type FilePreview, type Proposal, type ProposalSummary } from "./api";
import { useArmed } from "./armed";
import { DiffView } from "./DiffView";
import { confirmDialog, promptDialog } from "./dialog";
import { ErrorAlert, NoteAlert } from "./forms";
import { Glyph } from "./Glyph";
import { fmtBytes, fmtDateTime, t } from "./i18n";
import { IMAGE_RE } from "./imageRef";
import { Modal, useCloseGuard, useCompact } from "./Modal";
import { namesLabel, pathLabel } from "./pathLabel";
import { errorText } from "./toast";

export const filesName = (files: { path: string }[]) =>
  namesLabel(
    files.map((f) => f.path),
    (count) => t("review.more", { count }),
  );
const isNote = (path: string) => /\.md$/i.test(path);
const changeLabel = (path: string, change: "add" | "modify" | "delete") =>
  change === "add" ? t(isNote(path) ? "review.newNote" : "review.newFile") : t(`review.change.${change}`);
/** 제안이 무엇을 하는가: 파일이 하나면 한 일, 여럿이면 수 */
export const changeSummary = (files: ProposalSummary["files"]): string =>
  files.length === 1 ? changeLabel(files[0]!.path, files[0]!.change) : t("review.fileCount", { count: files.length });
const changeOf = (f: FilePreview) => (f.beforeHash === null ? "add" : f.afterHash === null ? "delete" : "modify");

/** 메시지를 적지 않은 제안에 서버가 붙인 「변경 N건」 */
const isDefaultMessage = (p: Proposal) => VAULT_LANGS.some((l) => vaultText(l).commit.proposal(p.preview.length) === p.message);

/** 승인하면 들어갈 내용을 볼 길이 없는 파일. 볼트에 이미 있는 파일을 옮기는 것이면 그 파일을 열어 볼 수 있다 */
const unseen = (files: FilePreview[]) => files.filter((f) => f.binary && f.afterHash !== null && !files.some((g) => g.beforeHash === f.afterHash));
/** 승인할 수 있는가: 지금 적용할 수 있고, 바뀌는 글을 모두 읽을 수 있다 */
const canApprove = (p: Proposal) => !p.blocked && !p.preview.some((f) => f.hidden);
const sized = (f: FilePreview, size: number | null | undefined) => `${f.path.split("/").pop()}${size == null ? "" : ` (${fmtBytes(size)})`}`;

/**
 * 변경 검토: 에이전트의 제안을 보고 승인하거나 거절한다. 제안을 고르면 달라진 것부터 보인다.
 * 승인은 변경이 다 보이는 자리에서만 한다. 받는 중이거나, 읽지 못했거나, 지금 적용할 수 없으면 승인할 수 없다.
 */
export function ReviewPanel({
  at,
  version,
  onClose,
  onChanged,
  onOpen,
}: {
  /** 먼저 보일 제안 */
  at: string | null;
  /** 볼트가 바뀔 때마다 는다. 보이는 변경을 다시 받아 본다 */
  version: number;
  onClose: () => void;
  onChanged: () => void;
  onOpen: (p: string) => void;
}) {
  const [tab, setTab] = useState<"pending" | "done" | "settings">("pending");
  const [list, setList] = useState<ProposalSummary[] | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await review.list());
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    }
  }, []);
  useEffect(() => void load(), [load, version]);

  const pending = list?.filter((p) => p.status === "pending") ?? [];
  const done = list?.filter((p) => p.status !== "pending") ?? [];

  return (
    <Modal
      title={t("tool.review")}
      onClose={onClose}
      head={
        <SegmentedControl aria-label={t("tool.review")} value={tab} onChange={(v) => (setTab(v as typeof tab), setNote(null))}>
          <Segment value="pending">{t("review.pending", { count: pending.length })}</Segment>
          <Segment value="done">{t("review.done")}</Segment>
          <Segment value="settings">{t("review.targets")}</Segment>
        </SegmentedControl>
      }
    >
      <div className="admin-body">
        {note && <NoteAlert note={note} onClose={() => setNote(null)} />}
        {tab === "settings" ? (
          <Targets onNote={setNote} />
        ) : (
          list && (
            <Proposals
              key={tab}
              list={tab === "pending" ? pending : done}
              at={tab === "pending" ? at : null}
              done={tab === "done"}
              version={version}
              onOpen={onOpen}
              onNote={setNote}
              onReload={load}
              onChanged={onChanged}
            />
          )
        )}
      </div>
    </Modal>
  );
}

function Proposals({
  list,
  at,
  done,
  version,
  onOpen,
  onNote,
  onReload,
  onChanged,
}: {
  list: ProposalSummary[];
  at: string | null;
  done: boolean;
  version: number;
  onOpen: (p: string) => void;
  onNote: (note: { ok: boolean; text: string } | null) => void;
  onReload: () => Promise<void>;
  onChanged: () => void;
}) {
  const compact = useCompact();
  const [id, setId] = useState(at);
  useEffect(() => void (at && setId(at)), [at]);
  const shown = list.find((p) => p.id === id) ?? (compact ? null : (list[0] ?? null));

  const [open, setOpen] = useState<{ id: string; proposal?: Proposal; error?: string } | null>(null);
  const turn = useRef(0);
  const fetchOpen = useCallback(async (which: string) => {
    const mine = ++turn.current;
    const got = await review.get(which).then(
      (proposal) => ({ id: which, proposal }),
      (e) => ({ id: which, error: errorText(e) }),
    );
    if (mine === turn.current) setOpen(got);
  }, []);
  useEffect(() => void (shown && fetchOpen(shown.id)), [shown?.id, version, fetchOpen]);
  const current = shown && open?.id === shown.id ? open : null;

  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const decide = async (approve: boolean) => {
    const p = current?.proposal;
    if (!shown || busy || (approve && !p)) return;
    const name = filesName(shown.files);
    let reason: string | null = "";
    if (approve) {
      const files = unseen(p!.preview);
      const ask = t("review.unseenAsk", { count: files.length, files: files.map((f) => sized(f, f.size?.after)).join("\n") });
      if (files.length && !(await confirmDialog(ask, t("review.approve"), { careful: true }))) return;
    } else {
      reason = await promptDialog(t("review.rejectReason"), "", t("review.reject"), { danger: true });
      if (reason === null) return;
    }
    const at = list.indexOf(shown);
    const next = list[at + 1] ?? list[at - 1] ?? null;
    setBusy(true);
    try {
      if (approve) await review.approve(shown.id, p!.seen);
      else await review.reject(shown.id, reason);
      onNote({ ok: true, text: t(approve ? "review.approved" : "review.rejected", { name }) });
      setId(next?.id ?? null);
      await onReload();
      onChanged();
      // 마지막 것을 처리하면 누르던 버튼이 사라진다
      if (document.activeElement === document.body) root.current?.focus();
    } catch (e) {
      const changed = e instanceof ApiError && e.key === "proposal_changed";
      onNote({ ok: false, text: approve && !changed ? t("review.approveFailed", { message: errorText(e) }) : errorText(e) });
      await Promise.all([fetchOpen(shown.id), onReload()]);
    } finally {
      setBusy(false);
    }
  };

  const ready = !done && !busy && current?.proposal && canApprove(current.proposal) ? `${shown!.id}\n${JSON.stringify(current.proposal.seen ?? null)}` : null;
  const arm = useArmed(ready, () => void decide(true));

  if (list.length === 0) return <Text color="muted">{done ? t("review.noDone") : t("review.noPending")}</Text>;
  const side = (
    <List className="review-list" aria-label={t("review.proposals")} size="sm" wrap>
      {list.map((p) => (
        <ListItem
          key={p.id}
          isCurrent={p.id === shown?.id ? "true" : undefined}
          onClick={() => (onNote(null), setId(p.id))}
          title={
            <>
              {filesName(p.files)}{" "}
              {p.stale && (
                <Badge className="name-badge" color="warn">
                  {t("review.stale")}
                </Badge>
              )}
            </>
          }
        >
          {done && `${t(p.status === "approved" ? "review.statusApproved" : "review.statusRejected")} · `}
          {changeSummary(p.files)} · {p.agent} · <RelativeTime value={p.createdAt} />
        </ListItem>
      ))}
    </List>
  );
  const detail = shown && (
    <div className="review-detail">
      <div className="review-head">
        {compact && (
          <Button color="neutral" buttonStyle="plain" onClick={() => setId(null)}>
            <Glyph of={ArrowLeft} /> {t("review.list")}
          </Button>
        )}
        <div className="review-who">
          <Heading level={3} size="title">
            {filesName(shown.files)}
          </Heading>
          <Text color="muted">
            {shown.agent} · {fmtDateTime(shown.createdAt)}
            {done &&
              ` · ${t(shown.status === "approved" ? "review.statusApproved" : "review.statusRejected")}: ${shown.decidedBy} ${fmtDateTime(shown.decidedAt!)}`}
            {shown.reason && ` · ${t("review.reason", { reason: shown.reason })}`}
          </Text>
        </div>
        {!done && !current?.error && (
          <div className="review-actions">
            <Button color="neutral" disabled={busy} onClick={() => void decide(false)}>
              {t("review.reject")}
            </Button>
            {(!current?.proposal || canApprove(current.proposal)) && (
              <span className="review-approve" {...arm.guard}>
                <Button color="neutral" aria-disabled={!arm.armed || undefined} onClick={arm.onClick}>
                  {t("review.approve")}
                </Button>
              </span>
            )}
          </div>
        )}
      </div>
      <div className="review-body">
        {!current && (
          <Text as="p" color="muted">
            {t("common.loading")}
          </Text>
        )}
        {current?.error && (
          <ErrorAlert
            action={
              <Button size="sm" color="neutral" onClick={() => void fetchOpen(shown.id)}>
                {t("common.retry")}
              </Button>
            }
          >
            {current.error}
          </ErrorAlert>
        )}
        {current?.proposal && <Changes proposal={current.proposal} onOpen={onOpen} />}
      </div>
    </div>
  );
  return (
    <div ref={root} tabIndex={-1} className={compact ? undefined : "review-split"}>
      {(!compact || !shown) && side}
      {detail}
    </div>
  );
}

/** 제안이 바꾸는 것 */
function Changes({ proposal, onOpen }: { proposal: Proposal; onOpen: (p: string) => void }) {
  const { blocked, preview, message } = proposal;
  return (
    <>
      {!isDefaultMessage(proposal) && <Text as="p">{message}</Text>}
      {blocked && (
        <Alert color="warn">
          {t("review.blocked", { message: errorText(new ApiError(409, "conflict", blocked.code, undefined, blocked.code, blocked.params)) })}
        </Alert>
      )}
      {preview.map((f) => (
        <section key={f.path} className="diff-file" aria-label={pathLabel(f.path)}>
          <div className="diff-head">
            {f.beforeHash === null ? (
              pathLabel(f.path)
            ) : (
              <Link
                href={`#/${encodeURIComponent(f.path)}`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpen(f.path);
                }}
              >
                {pathLabel(f.path)}
              </Link>
            )}{" "}
            <Text color="muted">{changeLabel(f.path, changeOf(f))}</Text>
          </div>
          {f.hidden ? (
            <Text as="p" color="muted">
              {t("review.hidden")}
            </Text>
          ) : f.binary ? (
            <Attachment file={f} />
          ) : (
            <DiffView before={f.before} after={f.after} />
          )}
        </section>
      ))}
    </>
  );
}

/** 글로 견줄 수 없는 파일. 볼트에 지금 있는 것은 볼 수 있다. 제안이 담은 새 내용은 승인하기 전에는 볼 길이 없다 */
function Attachment({ file: f }: { file: FilePreview }) {
  const sizes = [f.size?.before, f.size?.after].filter((n) => n != null).map((n) => fmtBytes(n!));
  const gone = f.afterHash === null;
  return (
    <div className="review-file">
      {sizes.length > 0 && <Text color="muted">{sizes.join(" → ")}</Text>}
      {!gone && <Text color="muted">{t("review.binary")}</Text>}
      {f.beforeHash !== null && (
        <>
          <Link href={api.rawUrl(f.path)} download={f.path.split("/").pop()}>
            {t("review.currentFile")}
          </Link>
          {IMAGE_RE.test(f.path) && <img src={api.rawUrl(f.path)} alt={t("review.currentFile")} loading="lazy" />}
        </>
      )}
    </div>
  );
}

/** 검토 대상 폴더 */
function Targets({ onNote }: { onNote: (note: { ok: boolean; text: string }) => void }) {
  const [paths, setPaths] = useState("");
  const [saved, setSaved] = useState("");
  const dirty = paths.trim() !== saved.trim();
  useCloseGuard(dirty ? { kind: "confirm", reason: t("review.targetsUnsaved") } : null);
  const take = (list: string[]) => {
    setPaths(list.join("\n"));
    setSaved(list.join("\n"));
  };
  useEffect(
    () =>
      void review.settings().then(
        (s) => take(s.reviewPaths),
        () => undefined,
      ),
    [],
  );
  const save = async () => {
    try {
      const { reviewPaths } = await review.saveSettings(
        paths
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      take(reviewPaths);
      onNote({ ok: true, text: reviewPaths.length ? t("review.targetsSaved", { list: reviewPaths.join(", ") }) : t("review.targetsNone") });
    } catch (e) {
      onNote({ ok: false, text: errorText(e) });
    }
  };
  return (
    <div>
      <Text as="p" color="muted">
        {t("review.targetsHint")}
      </Text>
      <Textarea
        className="paths-input"
        rows={6}
        value={paths}
        onChange={(e) => setPaths(e.target.value)}
        aria-label={t("review.targets")}
        placeholder={t("review.targetsPlaceholder")}
      />
      <div className="agent-actions">
        <Button onClick={() => void save()}>{t("common.save")}</Button>
      </div>
    </div>
  );
}
