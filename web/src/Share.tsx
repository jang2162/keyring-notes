import { Alert, Button, Checkbox, CopyField, Field, Heading, NativeSelect, PasswordInput, SettingsGroup, SettingsRow, Switch, Text } from "@develma/ui";
import { useEffect, useId, useMemo, useState } from "react";
import { ApiError, shares as api, type ShareInfo, type ShareNote, type SharePreview } from "./api";
import { useApprovalCode } from "./approval";
import { spaced } from "./ApprovePage";
import { shareErrorText, type AppShares } from "./local/appShares";
import { confirmDialog } from "./dialog";
import { ErrorAlert } from "./forms";
import { fmtBytes, fmtDate, t } from "./i18n";
import { Modal } from "./Modal";
import { dropShares, loadShares, shareOrigin, urlOf } from "./shareList";
import { errorText, toast } from "./toast";

const DAYS = [1, 7, 30] as const;
const makePassword = () => {
  // 헷갈리는 글자(0·O, 1·l)는 뺀다
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  const pick = crypto.getRandomValues(new Uint8Array(16));
  return [...pick]
    .map((n) => abc[n % abc.length])
    .join("")
    .replace(/(.{4})(?=.)/g, "$1-");
};
/** 이 컴퓨터나 사설망에서만 열리는 주소 */
const privateHost = (h: string) =>
  /(^|\.)localhost$|^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|\.(local|internal|ts\.net)$/.test(h);

/** 중지하고, 실패했으면 까닭을 돌려준다. 서버에 이미 없는 공유는 닫힌 것이다 */
async function stopShare(s: ShareInfo): Promise<string | null> {
  try {
    await api.stop(s.id);
  } catch (e) {
    if (!(e instanceof ApiError && e.key === "share_missing")) return errorText(e);
  }
  dropShares((x) => x.id === s.id);
  void loadShares().catch(() => undefined);
  return null;
}

/** app: 데스크톱 앱이면 준다. 먼저 동기화하고, 여는 일은 브라우저에서 허락을 받는다 */
export function ShareDialog({ path, title, app = null, onClose }: { path: string; title: string; app?: AppShares | null; onClose: () => void }) {
  const code = useApprovalCode(app?.approval ?? null);
  const [info, setInfo] = useState<SharePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 앱의 앞 요청이 남아 있다 */
  const [blocked, setBlocked] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [withKids, setWithKids] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [access, setAccess] = useState<"link" | "password">("link");
  const [password, setPassword] = useState("");
  /** 방금 정한 비밀번호. 서버에는 해시만 남아 이 창을 닫으면 다시 볼 수 없다 */
  const [justSet, setJustSet] = useState<string | null>(null);
  const [days, setDays] = useState<string>("none");
  const passwordHint = useId();
  const share = info?.share ?? null;

  const show = (s: ShareInfo | null) => {
    if (!s) return;
    setPinned(s.pinned);
    setWithKids(s.notes.length > 1);
    setPicked(new Set(s.notes.filter((n) => n !== path)));
    setAccess(s.access);
    setDays(s.expiresAt && !s.expired ? "keep" : "none");
  };
  const load = async () => {
    const p = await api.preview(path);
    setInfo(p);
    show(p.share);
  };
  useEffect(() => {
    (app?.upToDate(path) ?? Promise.resolve()).then(load).catch((e) => setError(errorText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const kids = info?.notes.slice(1) ?? [];
  const out = useMemo(() => (info ? info.notes.filter((n, i) => i === 0 || (withKids && picked.has(n.path))) : []), [info, withKids, picked]);
  const files = useMemo(() => [...new Map(out.flatMap((n) => n.files.map((f) => [f.path, f] as const))).values()], [out]);
  // 묶음에 넣지 않은 하위 노트로 가는 링크도 글로 보인다
  const chosen = new Set(out.map((n) => n.path));
  const hidden = (k: "hiddenLinks" | "hiddenEmbeds" | "external") => [...new Set(out.flatMap((n) => n[k]))];
  const widgets = out.reduce((n, x) => n + x.widgets, 0);

  const located = files.filter((f) => f.location).length;
  const adds = !!share?.pinned && pinned && [...chosen].some((p) => !share.notes.includes(p));

  const dirty =
    !share ||
    pinned !== share.pinned ||
    access !== share.access ||
    (access === "password" && password !== "") ||
    days !== (share.expiresAt ? "keep" : "none") ||
    chosen.size !== share.notes.length ||
    share.notes.some((n) => !chosen.has(n));
  const missing = access === "password" && !(share?.access === "password" && password === "") && password.length < 8;

  /** 바꾼 뒤 창과 목록을 새로 받는다. 받지 못해도 바꾼 것은 된 것이라, 서버가 돌려준 공유를 먼저 보이고 따로 알린다 */
  const run = async (work: () => Promise<ShareInfo>, done?: string) => {
    setBusy(true);
    setError(null);
    setBlocked(false);
    try {
      const saved = await (app
        ? // 바깥에 보이는 것은 서버의 글이다
          app.allowed(async () => {
            await app.upToDate(path);
            await app.matches([...out.map((n) => n.path), ...files.map((f) => f.path)]);
          }, work)
        : work());
      setInfo((i) => i && { ...i, share: saved });
      show(saved);
      const failed = (await Promise.allSettled([load(), loadShares()])).find((x) => x.status === "rejected");
      if (failed) setError(t("share.savedNotLoaded", { message: errorText(failed.reason) }));
      else if (done) toast(done);
    } catch (e) {
      setError(shareErrorText(e));
      setBlocked(e instanceof ApiError && e.key === "approval_waiting");
      // 앞서 보낸 것의 답만 받지 못했거나 다른 창에서 공유했다. 있는 공유를 보인다
      if (e instanceof ApiError && e.key === "share_exists") await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };
  const input = () => ({
    path,
    notes: [...chosen].filter((p) => p !== path),
    pinned,
    access,
    ...(password ? { password } : {}),
    ...(days === "keep" ? {} : { days: days === "none" ? null : Number(days) }),
  });
  const save = () =>
    run(async () => {
      const saved = share ? await api.save(share.id, input()) : await api.create(input());
      if (access === "password" && password) setJustSet(password);
      setPassword("");
      return saved;
    });
  const stop = async () => {
    if (!share || !(await confirmDialog(`${t("share.stopAsk")}\n${t("share.stopAskHint")}`, t("share.stop"), { danger: true }))) return;
    setBusy(true);
    setError(null);
    const failed = await stopShare(share);
    setBusy(false);
    // 실패하면 링크가 열려 있을 수 있다. 창을 닫지 않는다
    if (failed) setError(failed);
    else onClose();
  };
  const address = share && urlOf(share);
  const host = new URL(info?.base || shareOrigin()).hostname;

  const close = () => {
    void app?.approval.cancel();
    onClose();
  };
  /** 브라우저에서 허용하기를 기다리는 중. 같은 창에서 내용만 바꿔, 돌아오면 입력하던 것이 그대로다 */
  const waiting = app && code !== null ? { app, code } : null;

  return (
    <Modal
      title={t("share.title", { name: title })}
      onClose={close}
      size="md"
      className="share-dialog"
      footer={
        waiting ? (
          <>
            <Button color="neutral" onClick={() => void waiting.app.approval.cancel()}>
              {t("common.cancel")}
            </Button>
            <Button color="neutral" onClick={() => void waiting.app.approval.reopen()}>
              {t("approve.reopen")}
            </Button>
          </>
        ) : (
          info && (
            <>
              {share && (
                <Button color="danger" className="share-stop" onClick={() => void stop()} disabled={busy}>
                  {t("share.stop")}
                </Button>
              )}
              <Button color="neutral" onClick={close}>
                {t("common.close")}
              </Button>
              {(!share || dirty) && (
                <Button onClick={() => void save()} disabled={busy || missing}>
                  {share ? t("common.save") : t("share.start")}
                </Button>
              )}
            </>
          )
        )
      }
    >
      {waiting && <WaitForBrowser code={waiting.code} />}
      {error && !waiting && (
        <ErrorAlert onClose={() => setError(null)}>
          {error}
          {blocked && app && (
            <div className="share-blocked">
              <Button size="sm" color="neutral" onClick={() => void app.approval.reopen()}>
                {t("approve.openBrowser")}
              </Button>
            </div>
          )}
        </ErrorAlert>
      )}
      {!info && !error && (
        <Text as="p" color="muted">
          {t(app ? "share.syncing" : "common.loading")}
        </Text>
      )}
      {info && !waiting && (
        <>
          {share && address && (
            <Field label={t("share.address")}>
              <CopyField value={address} copyLabel={t("share.copyAddress")} copiedLabel={t("common.copied")} failedLabel={t("common.copyFailed")} />
            </Field>
          )}
          {share && justSet && access === "password" && (
            <Field label={t("share.password")} description={t("share.passwordOnce")}>
              <CopyField value={justSet} copyLabel={t("share.copyPassword")} copiedLabel={t("common.copied")} failedLabel={t("common.copyFailed")} />
            </Field>
          )}
          {share && !share.address && <Alert color="warn">{t("share.addressLost")}</Alert>}
          {share?.expired && <Alert color="warn">{t("share.expiredHint")}</Alert>}
          {share?.paused && (
            <Alert color="warn" action={<Button size="sm" color="neutral" label={t("share.resume")} onClick={() => void save()} />}>
              {t(share.paused === "agent" ? "share.pausedAgent" : "share.pausedRestored")}
            </Alert>
          )}
          {share?.differs && !dirty && (
            <Alert
              color="info"
              action={
                <Button size="sm" color="neutral" label={t("share.repin")} onClick={() => void run(() => api.pin(share.id, input()), t("share.repinned"))} />
              }
            >
              {t("share.differs", { date: fmtDate(share.pinnedAt!) })}
            </Alert>
          )}
          {share && share.added.length > 0 && !dirty && <Alert color="info">{t("share.added", { count: share.added.length })}</Alert>}

          {located > 0 && <Alert color="warn">{t("share.location", { count: located })}</Alert>}

          <SettingsGroup>
            <SettingsRow label={t("share.pinned")} description={pinned ? t("share.pinnedOn") : t("share.pinnedOff")}>
              <Switch isSelected={pinned} onChange={setPinned} />
            </SettingsRow>
            {kids.length > 0 && (
              <SettingsRow label={t("share.children")} description={t("share.childrenHint")}>
                <Switch
                  isSelected={withKids}
                  onChange={(on) => {
                    setWithKids(on);
                    if (on && picked.size === 0) setPicked(new Set(kids.map((k) => k.path)));
                  }}
                />
              </SettingsRow>
            )}
            <SettingsRow label={t("share.who")}>
              <NativeSelect value={access} onChange={(e) => setAccess(e.target.value as "link" | "password")}>
                <option value="link">{t("share.whoLink")}</option>
                <option value="password">{t("share.whoPassword")}</option>
              </NativeSelect>
            </SettingsRow>
            {access === "password" && (
              <SettingsRow
                label={t("share.password")}
                description={<span id={passwordHint}>{share?.access === "password" ? t("share.passwordKeep") : t("share.passwordHint")}</span>}
              >
                <div className="share-password">
                  <PasswordInput
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    placeholder={share?.access === "password" ? t("share.passwordSet") : undefined}
                    showLabel={t("common.showPassword")}
                    hideLabel={t("common.hidePassword")}
                  />
                  <Button color="neutral" onClick={() => setPassword(makePassword())}>
                    {t("share.passwordMake")}
                  </Button>
                </div>
              </SettingsRow>
            )}
            <SettingsRow label={t("share.until")}>
              <NativeSelect value={days} onChange={(e) => setDays(e.target.value)}>
                {share?.expiresAt && !share.expired && <option value="keep">{t("share.untilDate", { date: fmtDate(share.expiresAt) })}</option>}
                <option value="none">{t("share.untilNone")}</option>
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t("share.untilDays", { count: d })}
                  </option>
                ))}
              </NativeSelect>
            </SettingsRow>
          </SettingsGroup>

          <section className="share-out" aria-labelledby="share-out">
            <h3 id="share-out">
              {t(share?.differs && !dirty ? "share.outRepin" : "share.out")}{" "}
              <Text as="span" color="muted" size="sm">
                {t("share.outNotes", { count: out.length })}
                {files.length > 0 && `, ${t("share.outFiles", { count: files.length })}`}
                {files.length > 0 && `, ${fmtBytes(files.reduce((n, f) => n + f.size, 0))}`}
              </Text>
            </h3>
            <ul className="share-notes">
              {info.notes.slice(0, withKids ? undefined : 1).map((n, i) => (
                <OutNote
                  key={n.path}
                  note={n}
                  isRoot={i === 0}
                  checked={chosen.has(n.path)}
                  fresh={!!share?.added.includes(n.path)}
                  onChange={(on) => setPicked((s) => new Set(on ? [...s, n.path] : [...s].filter((p) => p !== n.path)))}
                />
              ))}
            </ul>
            {adds && <p className="share-left">{t("share.addRepins")}</p>}
            <Left
              title={t("share.leftLinks")}
              items={hidden("hiddenLinks").concat(
                info.notes.filter((n) => !chosen.has(n.path) && out.some((o) => o.links.includes(n.path))).map((n) => n.title),
              )}
            />
            <Left title={t("share.leftEmbeds")} items={hidden("hiddenEmbeds")} />
            <Left title={t("share.leftExternal")} items={hidden("external")} />
            {widgets > 0 && <p className="share-left">{t("share.leftWidgets", { count: widgets })}</p>}
            <p className="share-left">{t("share.leftAlways")}</p>
          </section>

          {!pinned && info.devices > 0 && <Alert color="info">{t("share.appRename")}</Alert>}
          {!pinned && info.agents > 0 && <Alert color="info">{t("share.agents", { count: info.agents })}</Alert>}
          {privateHost(host) && <Alert color="warn">{t("share.privateHost", { host })}</Alert>}
        </>
      )}
    </Modal>
  );
}

function WaitForBrowser({ code }: { code: string }) {
  return (
    <div className="approve-wait" role="status">
      <Heading level={3} size="title">
        {t("approve.waiting")}
      </Heading>
      <Text as="p">{t("approve.waitingHint")}</Text>
      <p className="approve-code">{spaced(code)}</p>
      <Text as="p" color="muted" size="sm">
        {t("approve.keeps")}
      </Text>
    </div>
  );
}

function OutNote({
  note,
  isRoot,
  checked,
  fresh,
  onChange,
}: {
  note: ShareNote;
  isRoot: boolean;
  checked: boolean;
  fresh: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <li style={{ paddingInlineStart: note.depth * 20 }}>
      {isRoot ? (
        <span className="share-root">{note.title}</span>
      ) : (
        <Checkbox isSelected={checked} onChange={onChange}>
          {note.title}
        </Checkbox>
      )}
      {fresh && !checked && (
        <Text size="sm" color="muted">
          {" "}
          {t("share.fresh")}
        </Text>
      )}
      {checked && note.broken && (
        <Text size="sm" color="warn">
          {" "}
          {t("share.broken")}
        </Text>
      )}
      {checked && note.files.length > 0 && (
        <ul className="share-files">
          {note.files.map((f) => (
            <li key={f.path}>
              {f.path.split("/").pop()} <span>{[fmtBytes(f.size), f.location && t("share.locationMark")].filter(Boolean).join(", ")}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const Left = ({ title, items }: { title: string; items: string[] }) =>
  items.length === 0 ? null : <p className="share-left">{`${title}: ${[...new Set(items)].join(", ")}`}</p>;

/** 설정의 「공유한 노트」 */
export function SharesView({ onOpen }: { onOpen?: (path: string) => void }) {
  const [list, setList] = useState<ShareInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 중지하지 못한 까닭이 먼저다. 뒤이어 받지 못한 오류로 덮지 않는다
  const load = () => loadShares().then(setList, (e) => setError((was) => was ?? errorText(e)));
  useEffect(() => void load(), []);
  const stop = async (s: ShareInfo) => {
    if (!(await confirmDialog(`${t("share.stopAsk")}\n${t("share.stopAskHint")}`, t("share.stop"), { danger: true }))) return;
    setError(await stopShare(s));
    await load();
  };
  const stopAll = async () => {
    if (!(await confirmDialog(`${t("share.stopAllAsk", { count: list!.length })}\n${t("share.stopAskHint")}`, t("share.stopAll"), { danger: true }))) return;
    setError(null);
    await api.stopAll().then(
      () => dropShares(() => true),
      (e) => setError(errorText(e)),
    );
    await load();
  };
  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(
      () => toast(t("common.copied")),
      () => toast(t("common.copyFailed"), { kind: "error" }),
    );
  const problem = error && <ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>;
  if (!list) return problem || <Text color="muted">{t("common.loading")}</Text>;
  if (list.length === 0) return problem || <Text color="muted">{t("share.none")}</Text>;
  const state = (s: ShareInfo) =>
    s.expired
      ? t("share.expired")
      : s.paused
        ? t("share.pausedShort")
        : s.expiresAt
          ? t("share.untilDate", { date: fmtDate(s.expiresAt) })
          : t("share.untilNone");
  return (
    <div className="shares-view">
      {problem}
      <ul className="shares-list">
        {list.map((s) => (
          <li key={s.id}>
            <div>
              <button type="button" className="share-open" disabled={!s.exists} onClick={() => onOpen?.(s.path)}>
                {s.title}
              </button>
              <Text as="p" size="sm" color="muted">
                {[
                  t("share.outNotes", { count: s.notes.length }),
                  s.pinned ? t("share.pinnedShort", { date: fmtDate(s.pinnedAt!) }) : t("share.liveShort"),
                  s.access === "password" ? t("share.password") : t("share.whoLink"),
                  state(s),
                ].join(" · ")}
              </Text>
              {!s.exists && (
                <Text as="p" size="sm" color="muted">
                  {t("share.noteGone")}
                </Text>
              )}
              {s.differs && (
                <Text as="p" size="sm" color="muted">
                  {t("share.differsShort")}
                </Text>
              )}
              {s.added.length > 0 && (
                <Text as="p" size="sm" color="muted">
                  {t("share.addedShort", { count: s.added.length })}
                </Text>
              )}
            </div>
            <div className="shares-actions">
              {s.address && !s.expired && (
                <Button size="sm" color="neutral" onClick={() => void copy(urlOf(s)!)}>
                  {t("share.copyAddress")}
                </Button>
              )}
              <Button size="sm" color="danger" onClick={() => void stop(s)}>
                {t("share.stop")}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {list.length > 1 && (
        <Button color="danger" onClick={() => void stopAll()}>
          {t("share.stopAll")}
        </Button>
      )}
    </div>
  );
}
