import { Alert, Button, Checkbox, Code, Field, Heading, Link, Text, TextInput } from "@develma/ui";
import { useEffect, useState, type FormEvent } from "react";
import type { SyncReport } from "@keyring-notes/core";
import { confirmDialog } from "./dialog";
import { ErrorAlert, Password } from "./forms";
import { useCloseGuard } from "./Modal";
import type { LocalContext } from "./local/boot";
import { defaultDeviceName, type SyncStatus } from "./local/syncController";
import { fmtDateTime, t } from "./i18n";
import { errorText } from "./toast";
import { isSynced, setLocalOverride, type SyncedKey } from "./prefs";
import { SOLO } from "./soloWindow";
import { requestPersist } from "./persist";

const msg = errorText;

export function useSyncStatus(ctx: LocalContext | null): SyncStatus | null {
  const [s, setS] = useState<SyncStatus | null>(() => ctx?.sync.get() ?? null);
  useEffect(() => (ctx ? ctx.sync.subscribe(setS) : undefined), [ctx]);
  return s;
}

function Report({ r, onOpen }: { r: SyncReport; onOpen: (p: string) => void }) {
  const link = (p: string) => (
    <Link
      href={`#/${encodeURIComponent(p)}`}
      onClick={(e) => {
        e.preventDefault();
        if (p.toLowerCase().endsWith(".md")) onOpen(p);
      }}
    >
      {p}
    </Link>
  );
  const merged = r.merged ?? [];
  const total = r.pulled.length + r.pushed.length + r.deletedLocal.length + r.deletedRemote.length + r.conflicts.length + merged.length;
  return (
    <div className="sync-report">
      <Text as="p" color="muted">
        {fmtDateTime(r.finishedAt)} ·{" "}
        {t("sync.report.counts", {
          pulled: r.pulled.length,
          pushed: r.pushed.length,
          deleted: r.deletedLocal.length + r.deletedRemote.length,
          merged: merged.length,
          conflicts: r.conflicts.length,
        })}
      </Text>
      {total === 0 && r.errors.length === 0 && (r.settingsConflicts ?? []).length === 0 && <Alert color="success">{t("sync.report.same")}</Alert>}
      {merged.length > 0 && (
        <Alert color="success">
          {t("sync.report.merged")}{" "}
          {merged.map((p, i) => (
            <span key={p}>
              {i > 0 && ", "}
              {link(p)}
            </span>
          ))}
        </Alert>
      )}
      <SettingsConflicts list={r.settingsConflicts ?? []} />
      {r.conflicts.length > 0 && (
        <Alert color="warn" title={t("sync.report.conflicts")}>
          <ul>
            {r.conflicts.map((c) => (
              <li key={c.copy}>
                {link(c.path)} → {link(c.copy)}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {r.errors.length > 0 && (
        <Alert color="danger">
          {r.errors.map((e) => (
            <div key={e.path}>
              {e.path}: {e.message}
            </div>
          ))}
        </Alert>
      )}
      {r.skipped.length > 0 && (
        <details>
          <summary className="meta">{t("sync.report.skipped", { count: r.skipped.length })}</summary>
          <ul>
            {r.skipped.map((s) => (
              <li key={s.path} className="meta">
                {s.path}: {t(`sync.skip.${s.reason}`)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * 공통 설정 파일에서 양쪽이 같은 키를 다르게 바꾼 것: 서버 값을 따랐다고 알리고,
 * 화면 설정(ui.*)이면 이 기기 값을 "이 기기에서만 다르게"로 남길지 묻는다.
 */
function SettingsConflicts({ list }: { list: { key: string[]; local: unknown; server: unknown }[] }) {
  const [kept, setKept] = useState<Set<string>>(new Set());
  if (list.length === 0) return null;
  const show = (v: unknown) => (v === undefined ? t("common.none") : typeof v === "string" ? v : JSON.stringify(v));
  return (
    <Alert color="info" title={t("sync.report.settings")}>
      <ul>
        {list.map((c) => {
          const id = c.key.join(".");
          const ui = c.key.length === 2 && c.key[0] === "ui" && isSynced(c.key[1] as SyncedKey) ? (c.key[1] as SyncedKey) : null;
          return (
            <li key={id}>
              <Code>{id}</Code>: {t("sync.report.settingValues", { server: show(c.server), local: show(c.local) })}{" "}
              {ui &&
                c.local !== undefined &&
                (kept.has(id) ? (
                  <Text color="muted">{t("sync.report.kept")}</Text>
                ) : (
                  <Button
                    color="neutral"
                    onClick={() => {
                      setLocalOverride(ui, true, c.local);
                      setKept((s) => new Set(s).add(id));
                    }}
                  >
                    {t("sync.report.keepDevice")}
                  </Button>
                ))}
            </li>
          );
        })}
      </ul>
    </Alert>
  );
}

/** 이 기기의 볼트와 (선택) 서버 동기화 설정(설정 모달의 "이 기기·동기화" 묶음). */
export function SyncSettings({ ctx, onOpen }: { ctx: LocalContext; onOpen: (p: string) => void }) {
  const status = useSyncStatus(ctx)!;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const s = status.settings;

  const connect = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = e.currentTarget.elements;
    const get = (n: string) => (f.namedItem(n) as HTMLInputElement).value;
    setBusy(true);
    setError(null);
    try {
      await ctx.sync.connect(get("server"), get("password"), get("device").trim() || defaultDeviceName());
    } catch (err) {
      setError(msg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sync-settings">
      <SyncGuard busy={busy} />
      <section>
        <Heading level={3} size="title">
          {t("sync.vaultTitle")}
        </Heading>
        <Text as="p" color="muted">
          {ctx.kind === "app" ? t("sync.vaultHintApp") : t("sync.vaultHintWeb")}
        </Text>
        {ctx.kind === "browser" && <PersistNote />}
        {ctx.vaultDir && (
          <p>
            <Code className="vault-dir">{ctx.vaultDir}</Code>{" "}
            {ctx.chooseFolder && (
              <Button color="neutral" onClick={() => ctx.chooseFolder!().catch((e) => setError(msg(e)))}>
                {t("sync.otherFolder")}
              </Button>
            )}
          </p>
        )}
      </section>

      <section>
        <Heading level={3} size="title">
          {t("sync.serverTitle")}
        </Heading>
        {error && <ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>}
        {!s ? (
          <form className="sync-form" onSubmit={connect}>
            <Text as="p" color="muted">
              {t("sync.serverHint")}
            </Text>
            <Field label={t("sync.serverUrl")}>
              <TextInput
                name="server"
                // 브라우저 로컬 볼트는 이 앱을 내준 서버가 곧 동기화 서버다
                defaultValue={ctx.kind === "browser" ? location.origin : undefined}
                placeholder="https://notes.example.com"
                required
                autoComplete="url"
                inputMode="url"
              />
            </Field>
            <Field label={t("sync.deviceName")}>
              <TextInput name="device" defaultValue={defaultDeviceName()} maxLength={40} />
            </Field>
            <Field label={t("sync.serverPassword")}>
              <Password name="password" required autoComplete="current-password" />
            </Field>
            <Button type="submit" loading={busy}>
              {busy ? t("sync.connecting") : t("sync.connect")}
            </Button>
          </form>
        ) : (
          <>
            <p>
              <strong>{s.server}</strong> · {s.device}
              <br />
              <Text color="muted">
                {status.running ? t("sync.running") : status.lastSync ? t("sync.last", { date: fmtDateTime(status.lastSync) }) : t("sync.never")}
              </Text>
            </p>
            {status.lastError && <ErrorAlert>{status.lastError}</ErrorAlert>}
            {SOLO ? (
              <Text as="p" color="muted">
                {t("sync.soloWindow")}
              </Text>
            ) : (
              <div className="sync-actions">
                <Button color="neutral" disabled={status.running} onClick={() => void ctx.sync.run()}>
                  {t("sync.now")}
                </Button>
                <Checkbox isSelected={s.auto} onChange={(v) => ctx.sync.setAuto(v)}>
                  {t("sync.auto")}
                </Checkbox>
                <Button
                  color="danger"
                  onClick={async () => (await confirmDialog(t("sync.disconnectAsk"), t("sync.disconnect"), { danger: true })) && ctx.sync.disconnect()}
                >
                  {t("sync.disconnect")}
                </Button>
              </div>
            )}
            {status.lastReport && <Report r={status.lastReport} onOpen={onOpen} />}
          </>
        )}
      </section>
    </div>
  );
}

/** 브라우저 로컬 볼트: 이 기기 저장소가 보존되는지. 모르면(API 없음) 아무것도 보이지 않는다 */
function PersistNote() {
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void requestPersist().then((v) => live && setKept(v));
    return () => {
      live = false;
    };
  }, []);
  if (kept === null) return null;
  return kept ? (
    <Text as="p" color="muted">
      {t("sync.persisted")}
    </Text>
  ) : (
    <Alert color="warn">{t("sync.notPersisted")}</Alert>
  );
}

/** 서버에 처음 연결하는 동안은 닫지 않는다 */
function SyncGuard({ busy }: { busy: boolean }) {
  useCloseGuard(busy ? { kind: "block", reason: t("sync.connectingGuard") } : null);
  return null;
}
