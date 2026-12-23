import { Alert, Badge, Button, Checkbox, Code, Field, Heading, NativeSelect, Text, TextInput } from "@develma/ui";
import {
  APP_VERSION,
  CONTRAST_MIN,
  contrastLabel,
  displayText,
  isOfficialRepo,
  KeyedError,
  OFFICIAL_REPO_URL,
  themeContrast,
  type PackageType,
  type RepoIndexResult,
} from "@keyring-notes/core";
import { useEffect, useRef, useState } from "react";
import { askInstallNotice, askUninstallPackage } from "./askFirst";
import { languages, marketLanguageConflicts, marketPackReport, t, useLang } from "./i18n";
import { localContext } from "./local/boot";
import { readDeviceMarketSettings, writeDeviceMarketSettings } from "./market/source";
import { market } from "./market/start";
import type { InstalledPackage } from "./market/state";
import { browseRows, focusMissing, MARKET_KINDS, repoAdd, repoMove, repoRemove, type BrowseRow } from "./market/view";
import { clearRemovedChoice } from "./prefs";
import { themePackages, useThemePackages } from "./theme/apply";
import { themeModes, type ThemePackage } from "./theme/resolve";
import { errorText } from "./toast";
import { marketplaceSettings, updateVaultSetting, useVaultSettings } from "./vaultSettings";

/**
 * 설정 → 마켓플레이스. docs/guides/marketplace.md 「화면」.
 * 종류는 MARKET_KINDS 로만 가른다(이 파일에 종류별 갈래를 두지 않는다).
 * 모든 조작은 단추·입력·확인란이다(끌기 없음 — 키보드·화면 읽기 프로그램).
 */

/** 블록의 「설치」 단추가 부르는 자리: openMarket(id) 가 이 값을 두고 마켓 묶음을 연다 — 둘러보기를 그 id 로 걸러 보인다 */
let focusId: string | null = null;
export function setMarketFocus(id: string | null) {
  focusId = id;
}

type Kind = "all" | PackageType;

function codeError(code: string, params: Record<string, string | number> = {}): string {
  return errorText(new KeyedError(code, params));
}

function useInstalled(): InstalledPackage[] {
  const [, bump] = useState(0);
  useEffect(() => market().onPackagesChange(() => bump((n) => n + 1)), []);
  return market().installedPackages();
}

/** 테마가 그리는 모드마다 대비 경고(낮거나 잴 수 없음) */
function contrastNotes(colors: ThemePackage["colors"] | undefined): string[] {
  if (!colors) return [];
  const p: ThemePackage = { id: "@x/x", version: "0.0.0", name: {}, colors };
  return themeModes(p).flatMap((mode) => {
    const r = themeContrast(colors, mode);
    if (r === null) return [`${t(`theme.${mode}`)}: ${t("theme.contrastUnknown")}`];
    return r < CONTRAST_MIN ? [`${t(`theme.${mode}`)}: ${t("theme.contrastLow", { ratio: contrastLabel(r) })}`] : [];
  });
}

/** 줄 아래에 붙는 상태 한 줄 */
function RowNote({ text, warn }: { text: string; warn?: boolean }) {
  return (
    <Text as="div" size="sm" color={warn ? "warn" : "muted"}>
      {text}
    </Text>
  );
}

export function MarketSettings() {
  const lang = useLang();
  useVaultSettings();
  const installed = useInstalled();
  useThemePackages();
  const settings = marketplaceSettings();
  const repos = settings?.repos ?? [];
  const lock = settings?.packages ?? {};
  const available = market().marketAvailability() === "ok";
  const [indexes, setIndexes] = useState<RepoIndexResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [kind, setKind] = useState<Kind>("all");
  const [only, setOnly] = useState<string | null>(focusId);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [rowNote, setRowNote] = useState<Record<string, { text: string; error: boolean }[]>>({});
  const [live, setLive] = useState("");
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [device, setDevice] = useState(readDeviceMarketSettings);
  const buttons = useRef(new Map<string, HTMLButtonElement | HTMLInputElement | null>());
  const pendingFocus = useRef<string | null>(null);

  const refresh = async () => {
    setLoading(true);
    try {
      setIndexes(await market().repoIndexes({ fresh: true }));
    } finally {
      setLoading(false);
    }
  };
  // 묶음을 열 때 한 번(그리고 저장소 목록이 바뀔 때) 새로 받는다
  const reposKey = repos.join("\n");
  useEffect(() => {
    focusId = null;
    void refresh();
  }, [reposKey]);
  useEffect(() => {
    if (!pendingFocus.current) return;
    const el = buttons.current.get(pendingFocus.current);
    pendingFocus.current = null;
    el?.focus();
  });

  const rows = indexes ? browseRows(indexes, lock, APP_VERSION, lang) : [];
  const rowOf = (id: string) => rows.find((r) => r.id === id) ?? null;
  const nameOf = (p: InstalledPackage) => (p.manifest ? displayText(p.manifest.name, lang) : null) ?? p.id;
  const say = (text: string) => setLive(text);
  const note = (id: string, notes: { text: string; error: boolean }[]) => setRowNote((m) => ({ ...m, [id]: notes }));
  const run = async (id: string, label: string, fn: () => Promise<void>) => {
    setBusy((b) => ({ ...b, [id]: label }));
    try {
      await fn();
    } catch (e) {
      note(id, [{ text: errorText(e), error: true }]);
      say(errorText(e));
    } finally {
      setBusy((b) => {
        const n = { ...b };
        delete n[id];
        return n;
      });
    }
  };

  const install = async (row: BrowseRow, version?: string) => {
    // 설치(업데이트가 아님)는 그 종류의 알림을 먼저 — 취소면 아무것도 하지 않고 초점은 그 설치 단추에
    const notice = MARKET_KINDS[row.type].installNotice;
    if (!version && notice && !(await askInstallNotice(notice))) {
      buttons.current.get(`install:${row.id}`)?.focus();
      return;
    }
    await run(row.id, t("market.installing"), async () => {
      const p = await market().installPackage(row.id, version ? { version, repo: row.repo } : { repo: row.repo });
      const name = row.info.name ?? row.id;
      const notes = contrastNotes(p.manifest?.colors).map((text) => ({ text, error: false }));
      note(row.id, [{ text: t("market.done.installed", { name, version: p.version }), error: false }, ...notes]);
      say([t("market.done.installed", { name, version: p.version }), ...notes.map((n) => n.text)].join(" "));
    });
  };

  const uninstall = async (p: InstalledPackage) => {
    const name = nameOf(p);
    if (!(await askUninstallPackage(name))) return;
    // 언어 패키지가 주던 언어 id(이 기기 언어팩이 가린 경우 포함) — 지운 뒤 다른 층이 주지 않으면 고르기 값을 되돌린다
    const langId = languages().find((l) => l.pkgId === p.id || l.shadows === p.id)?.id ?? null;
    await run(p.id, t("market.uninstall"), async () => {
      await market().uninstallPackage(p.id);
      if (p.type === "theme") clearRemovedChoice("theme", p.id);
      if (langId && !languages().some((l) => l.id === langId)) clearRemovedChoice("language", langId);
      say(t("market.done.uninstalled", { name }));
    });
  };

  const saveRepos = async (next: string[]) => {
    await updateVaultSetting(
      ["marketplace", "repos"],
      next.map((url) => ({ url })),
    );
  };
  const addRepo = () => {
    const r = repoAdd(repos, input);
    if ("error" in r) return setInputError(codeError(r.error, { url: input.trim() }));
    setInputError(null);
    setInput("");
    void saveRepos(r.repos).catch((e: unknown) => setInputError(errorText(e)));
  };
  const move = (i: number, delta: -1 | 1) => {
    const next = repoMove(repos, i, delta);
    const to = i + delta;
    // 초점은 옮긴 줄의 같은 단추에 — 끝에 닿아 꺼지면 반대 단추로
    const edge = (delta < 0 && to === 0) || (delta > 0 && to === repos.length - 1);
    pendingFocus.current = `repo:${repos[i]}:${edge ? (delta < 0 ? "down" : "up") : delta < 0 ? "up" : "down"}`;
    void saveRepos(next);
  };
  const remove = (i: number) => {
    const nextUrl = repos[i + 1] ?? repos[i - 1];
    pendingFocus.current = nextUrl && repos.length > 1 ? `repo:${nextUrl}:remove` : "repo-input";
    void saveRepos(repoRemove(repos, i));
  };
  const setDeviceOpt = (k: "allowHttp" | "allowPrivate", v: boolean) => {
    const next = { ...device, [k]: v };
    setDevice(next);
    writeDeviceMarketSettings(next);
    void market().reconcile();
  };

  const errorOfRepo = (url: string) => indexes?.find((r) => r.repo === url)?.error ?? null;
  const shownRows = rows.filter((r) => (kind === "all" || r.type === kind) && (!only || r.id === only));
  const missing = focusMissing(rows, only, !!indexes);
  // 걸러 보는 id 가 어느 저장소에도 없으면 저장소 주소 입력으로 — 그 위젯을 내는 저장소를 더하게
  useEffect(() => {
    if (missing) buttons.current.get("repo-input")?.focus();
  }, [missing]);
  // 깐 것 중 알림이 있는 종류의 짧은 알림(종류마다 한 줄)
  const shortNotices = [...new Set(installed.flatMap((p) => (p.type && MARKET_KINDS[p.type].installNoticeShort) || []))];
  const kinds: Kind[] = ["all", "theme", "language", "widget"];
  const isApp = localContext?.kind === "app";

  return (
    <div className="market">
      <div className="sr-only" aria-live="polite">
        {live}
      </div>
      {!available && (
        <Alert color="info" live="polite" className="market-unavailable">
          {t("market.unavailable")}
        </Alert>
      )}

      <section className="market-section" aria-labelledby="market-installed">
        <Heading level={3} size="title" id="market-installed">
          {t("market.installedHeading")}
        </Heading>
        {installed.length === 0 && (
          <Text as="p" color="muted">
            {t("market.none")}
          </Text>
        )}
        {shortNotices.map((k) => (
          <Text as="p" color="muted" key={k}>
            {t(k)}
          </Text>
        ))}
        {installed.map((p) => {
          const name = nameOf(p);
          const row = rowOf(p.id);
          const verified = themePackages().find((x) => x.id === p.id);
          const notes: { text: string; warn?: boolean }[] = [];
          if (p.status === "error" && p.error) notes.push({ text: codeError(p.error.code, p.error.params), warn: true });
          else notes.push({ text: t(`market.status.${p.status}`), warn: p.status !== "ready" });
          for (const text of contrastNotes(verified?.colors)) notes.push({ text, warn: true });
          const report = marketPackReport(p.id);
          if (report)
            notes.push({
              text: t("market.langReport", {
                missing: report.missing.length,
                dropped: report.unknown.length + report.placeholderMismatch.length + report.notString.length,
              }),
            });
          for (const c of marketLanguageConflicts())
            if (c.ignored.includes(p.id)) notes.push({ text: t("market.langConflict", { lang: c.lang, used: c.used }), warn: true });
          for (const n of rowNote[p.id] ?? []) notes.push({ text: n.text, warn: n.error });
          return (
            <div key={p.id} className="market-row">
              <div className="market-text">
                <div className="market-name">
                  <strong>{name}</strong> <Code size="sm">{p.id}</Code> <Text color="muted">{p.version}</Text>
                  {p.type && <Badge variant="outline">{t(MARKET_KINDS[p.type].label)}</Badge>}
                  {row?.update && <Badge color="primary">{t("market.updateAvailable")}</Badge>}
                </div>
                <Text as="div" size="sm" color="muted" className="market-repo">
                  {p.repo}
                </Text>
                {notes.map((n) => (
                  <RowNote key={n.text} {...n} />
                ))}
              </div>
              <div className="market-actions">
                {row?.update && (
                  <Button
                    color="neutral"
                    disabled={!available || !!busy[p.id]}
                    aria-label={`${t("market.update", { version: row.update })} — ${name}`}
                    onClick={() => void install(row, row.update!)}
                  >
                    {busy[p.id] ?? t("market.update", { version: row.update })}
                  </Button>
                )}
                <Button color="danger" disabled={!!busy[p.id]} aria-label={`${t("market.uninstall")} — ${name}`} onClick={() => void uninstall(p)}>
                  {t("market.uninstall")}
                </Button>
              </div>
            </div>
          );
        })}
      </section>

      <section className="market-section" aria-labelledby="market-browse">
        <Heading level={3} size="title" id="market-browse">
          {t("market.browse")}
        </Heading>
        <div className="market-toolbar">
          <NativeSelect aria-label={t("market.kind.label")} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {k === "all" ? t("market.kind.all") : t(MARKET_KINDS[k].label)}
              </option>
            ))}
          </NativeSelect>
          {only && (
            <Button color="neutral" onClick={() => setOnly(null)}>
              {t("market.showAll")}
            </Button>
          )}
          <Button color="neutral" disabled={loading} onClick={() => void refresh()}>
            {loading ? t("market.loading") : t("market.refresh")}
          </Button>
        </div>
        {missing ? (
          <Alert color="warn" live="polite">
            {t("market.notInRepos", { id: only! })}
          </Alert>
        ) : (
          indexes &&
          shownRows.length === 0 && (
            <Text as="p" color="muted">
              {t("market.noneFound")}
            </Text>
          )
        )}
        {shownRows.map((r) => {
          const name = r.info.name ?? r.id;
          const kindInfo = MARKET_KINDS[r.type];
          return (
            <div key={r.id} className="market-row">
              <div className="market-text">
                <div className="market-name">
                  <strong>{name}</strong> <Code size="sm">{r.id}</Code> {r.version && <Text color="muted">{r.version}</Text>}
                  <Badge variant="outline">{t(kindInfo.label)}</Badge>
                </div>
                {r.info.description && <div className="market-desc">{r.info.description}</div>}
                <Text as="div" size="sm" color="muted">
                  {(r.info.author || r.info.license) && <>{t("market.by", { author: r.info.author ?? "-", license: r.info.license ?? "-" })} · </>}
                  <span className="market-repo">{r.repoName}</span>
                </Text>
                {r.alsoIn.length > 0 && <RowNote text={t("market.alsoIn", { repos: r.alsoIn.join(", ") })} />}
                {r.incompatible && <RowNote warn text={t("market.incompatible", { range: r.incompatible.range })} />}
                {!r.installed && (rowNote[r.id] ?? []).map((n) => <RowNote key={n.text} text={n.text} warn={n.error} />)}
              </div>
              <div className="market-actions">
                {r.installed ? (
                  <Button color="neutral" disabled>
                    {t("market.installed")}
                  </Button>
                ) : (
                  <Button
                    color="neutral"
                    ref={(el) => void buttons.current.set(`install:${r.id}`, el)}
                    disabled={!available || !kindInfo.installable || !r.version || !!busy[r.id]}
                    aria-label={`${t("market.install")} — ${name} (${r.repoName})`}
                    onClick={() => void install(r)}
                  >
                    {busy[r.id] ?? t("market.install")}
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section className="market-section" aria-labelledby="market-repos">
        <Heading level={3} size="title" id="market-repos">
          {t("market.repos")}
        </Heading>
        {repos.map((url, i) => {
          const err = errorOfRepo(url);
          return (
            <div key={url} className="market-row">
              <div className="market-text">
                <div className="market-url">
                  {url}
                  {isOfficialRepo(url) && <Badge>{t("market.repoOfficial")}</Badge>}
                </div>
                {err && <RowNote warn text={t("market.repoError", { error: codeError(err.code, err.params) })} />}
              </div>
              <div className="market-actions">
                <Button
                  color="neutral"
                  ref={(el) => void buttons.current.set(`repo:${url}:up`, el)}
                  disabled={i === 0}
                  aria-label={`${t("market.repoUp")} — ${url}`}
                  onClick={() => move(i, -1)}
                >
                  {t("market.repoUp")}
                </Button>
                <Button
                  color="neutral"
                  ref={(el) => void buttons.current.set(`repo:${url}:down`, el)}
                  disabled={i === repos.length - 1}
                  aria-label={`${t("market.repoDown")} — ${url}`}
                  onClick={() => move(i, 1)}
                >
                  {t("market.repoDown")}
                </Button>
                <Button
                  color="danger"
                  ref={(el) => void buttons.current.set(`repo:${url}:remove`, el)}
                  aria-label={`${t("market.repoRemove")} — ${url}`}
                  onClick={() => remove(i)}
                >
                  {t("market.repoRemove")}
                </Button>
              </div>
            </div>
          );
        })}
        <form
          className="market-add"
          onSubmit={(e) => {
            e.preventDefault();
            addRepo();
          }}
        >
          <Field className="market-add-url" isInvalid={!!inputError} errorMessage={inputError && <span role="alert">{inputError}</span>}>
            <TextInput
              ref={(el) => void buttons.current.set("repo-input", el)}
              aria-label={t("market.repoAdd")}
              placeholder="https://…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
          </Field>
          <Button color="neutral" type="submit">
            {t("market.repoAddRun")}
          </Button>
        </form>
        {!repos.some((r) => r === OFFICIAL_REPO_URL) && (
          <Button color="neutral" onClick={() => void saveRepos([OFFICIAL_REPO_URL, ...repos])}>
            {t("market.repoReaddOfficial")}
          </Button>
        )}
      </section>

      {isApp && (
        <section className="market-section" aria-labelledby="market-device">
          <Heading level={3} size="title" id="market-device">
            {t("market.device")}
          </Heading>
          <Checkbox className="market-check" isSelected={device.allowHttp} onChange={(v) => setDeviceOpt("allowHttp", v)}>
            {t("market.deviceAllowHttp")}
          </Checkbox>
          <Checkbox className="market-check" isSelected={device.allowPrivate} onChange={(v) => setDeviceOpt("allowPrivate", v)}>
            {t("market.deviceAllowPrivate")}
          </Checkbox>
        </section>
      )}
    </div>
  );
}
