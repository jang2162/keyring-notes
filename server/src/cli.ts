import { DEFAULT_ORG_ID } from "@sillplate/config";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { isLevel, LEVELS } from "./access.js";
import { ConfigStore } from "./config.js";
import { grantAppLogin, migrate, migrationStatus } from "./db.js";
import { loadDatabaseUrl, loadEnv, loadPaths } from "./env.js";
import { serverLanguage, serverText, setServerLanguage } from "./lang.js";
import { errorLine } from "./logText.js";
import { orgPaths } from "./orgPaths.js";
import { relocate } from "./relocate.js";

const paths = loadPaths(process.env);

/** 설정 파일의 자리. 데이터 폴더가 두 자리에 있으면 정할 수 없다. 그때도 도움말과 relocate 는 돌아야 한다 */
let configFile = "";
let configError: unknown = null;
try {
  configFile = orgPaths(DEFAULT_ORG_ID, paths).config;
} catch (e) {
  configError = e;
}
const config = new ConfigStore(configFile);

// 서버 언어: 설정 파일을 읽을 수 있으면 그 언어, 아니면 KEYRING_LANG → LANG
let configuredLanguage: string | null = null;
try {
  // 파일이 없을 때 get()은 기본 설정을 만들어 저장하므로, 있을 때만 읽는다
  if (existsSync(configFile)) configuredLanguage = config.get().language;
} catch {
  // 설정을 못 읽어도 도움말·오류는 보여 준다(명령을 실행할 때 다시 오류가 난다)
}
setServerLanguage(configuredLanguage);

const usage = () => serverText("cli.usage", { levels: LEVELS.join(" < "), config: configFile });

function askHidden(question: string): Promise<string> {
  if (process.env.KEYRING_PASSWORD) return Promise.resolve(process.env.KEYRING_PASSWORD);
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(question)) write.call(rl, s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

function printAgents() {
  const agents = config.get().agents;
  if (agents.length === 0) return console.log(serverText("cli.no_agents"));
  for (const a of agents) {
    const created = a.createdAt.slice(0, 10) || "-";
    console.log(
      a.issuedBy === undefined
        ? serverText("cli.agent_line", { name: a.name, created })
        : serverText("cli.agent_line_issued", { name: a.name, created, issuer: a.issuedBy }),
    );
    const rules = Object.entries(a.rules).sort(([x], [y]) => x.localeCompare(y, serverLanguage()));
    if (rules.length === 0) console.log(`    ${serverText("cli.no_rules")}`);
    for (const [p, l] of rules) console.log(`    ${l.padEnd(7)} ${p}`);
  }
}

async function main(args: string[]) {
  const [cmd, sub, ...rest] = args;
  if (cmd === "data" && sub === "relocate") {
    const unknown = rest.find((a) => a !== "--dry-run" && a !== "--undo");
    if (unknown) throw new Error(serverText("cli.unknown_option", { option: unknown }));
    const dryRun = rest.includes("--dry-run");
    const moves = await relocate(paths, { undo: rest.includes("--undo"), dryRun });
    if (moves.length === 0) return console.log(serverText("cli.relocate_nothing"));
    console.log(serverText(dryRun ? "cli.relocate_plan" : "cli.relocate_done"));
    for (const m of moves) console.log(`  ${m.from} → ${m.to}`);
    return;
  }
  if (cmd === "serve") return (await import("./serve.js")).main();
  if (cmd === "migrate" && sub === undefined) return migrate(loadDatabaseUrl(process.env), console.log);
  if (cmd === "migrate" && sub === "status") {
    const { mode, applied, pending, ahead } = await migrationStatus(loadDatabaseUrl(process.env));
    const names = (list: { name: string }[]) => list.map((m) => m.name).join(", ") || "-";
    console.log(serverText("cli.migrate_status", { mode: mode ?? "-", applied: names(applied), pending: names(pending) }));
    if (ahead.length > 0) console.log(serverText("cli.migrate_ahead", { names: names(ahead) }));
    return;
  }
  if (cmd === "grant-app-login" && sub) {
    await grantAppLogin(loadDatabaseUrl(process.env), sub, process.env.PGPASSWORD);
    console.log(serverText("cli.granted_login", { name: sub }));
    return;
  }
  if (cmd === "config" && sub === "check") {
    loadEnv(process.env, (message) => console.log(serverText("server.config.warning", { message })));
    console.log(serverText("cli.config_ok"));
    return;
  }
  if (configError) throw configError;
  if (cmd === "passwd") {
    const pw = await askHidden(serverText("cli.new_password"));
    if (!process.env.KEYRING_PASSWORD && (await askHidden(serverText("cli.password_again"))) !== pw) throw new Error(serverText("cli.password_mismatch"));
    config.setPassword(pw);
    console.log(serverText("cli.password_set"));
    return;
  }
  if (cmd !== "agent") {
    console.log(usage());
    process.exitCode = cmd ? 1 : 0;
    return;
  }
  switch (sub) {
    case "list":
      return printAgents();
    case "add":
    case "rotate": {
      const [name] = rest;
      if (!name) throw new Error(serverText("cli.name_required"));
      const exists = config.get().agents.some((a) => a.name === name);
      if (sub === "add" && exists) throw new Error(serverText("cli.agent_exists", { name }));
      if (sub === "rotate" && !exists) throw new Error(serverText("cli.agent_missing", { name }));
      const token = config.issueToken(name);
      console.log(`${serverText("cli.token", { name })}\n\n  ${token}\n`);
      if (sub === "add") console.log(serverText("cli.no_rules_hint", { name }));
      return;
    }
    case "remove": {
      const [name] = rest;
      if (!name) throw new Error(serverText("cli.name_required"));
      const children = config.removeAgent(name);
      console.log(serverText("cli.agent_removed", { name }));
      if (children.length > 0) console.log(serverText("cli.removed_children", { names: children.join(", ") }));
      return;
    }
    case "grant": {
      const [name, p, level] = rest;
      if (!name || !p || !isLevel(level)) throw new Error(serverText("cli.grant_usage", { levels: LEVELS.join("|") }));
      config.setRule(name, p, level);
      return printAgents();
    }
    case "revoke": {
      const [name, p] = rest;
      if (!name || !p) throw new Error(serverText("cli.revoke_usage"));
      config.setRule(name, p, null);
      return printAgents();
    }
    default:
      console.log(usage());
      process.exitCode = 1;
  }
}

// pnpm 은 `pnpm keyring -- agent list` 의 `--` 를 그대로 넘긴다(npm 은 뺀다). 두 꼴 모두 받는다
const args = process.argv.slice(2);
if (args[0] === "--") args.shift();
main(args).catch((e) => {
  console.error(serverText("cli.error", { message: errorLine(e) }));
  process.exitCode = 1;
});
