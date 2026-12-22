import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { runInOrder } from "@repo/contract/run-in-order";

import type { Person } from "../../apps/web/scripts/smoke/people.ts";
import { firstWorkspace, signIn } from "../../apps/web/scripts/smoke/people.ts";
import { databaseUrl, runtimeOrigin } from "../env.ts";
import type { Flow, FlowName } from "./flows.ts";
import { FLOWS, SEEDED_EMAIL } from "./flows.ts";
import { surfaces } from "./surfaces.ts";

const EVIDENCE_DIR = path.resolve(import.meta.dirname, "../../.evidence");

const BASE_URL = runtimeOrigin().replace(/\/$/u, "");

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

const USAGE = `pnpm e2e --list            the feature map: every flow, its route and its files
pnpm e2e <flow> [flow...]  drive those flows: the web app, or the Mac app's shell
pnpm e2e --all             drive every flow

Evidence lands in .evidence/<flow>/: before.png, after.png, a11y.txt, result.json.
Needs the web app running (pnpm dev:web) on the seeded database (pnpm bootstrap).`;

const isFlowName = (name: string): name is FlowName => Object.hasOwn(FLOWS, name);

const printMap = () => {
  const rows = Object.entries(FLOWS).map(([name, flow]) =>
    [
      `${name}: ${flow.summary}`,
      `  on:    ${flow.surface}`,
      `  route: ${flow.route}`,
      ...flow.files.map((file) => `  file:  ${file}`),
    ].join("\n"),
  );

  process.stdout.write(`${rows.join("\n\n")}\n`);
};

interface Session {
  readonly person: Person;
  readonly slug: string;
}

const cookiesOf = ({ cookies }: Person) => {
  const { hostname } = new URL(BASE_URL);

  return [...cookies].map(([name, value]) => ({ domain: hostname, name, path: "/", value }));
};

const errorFrom = async (work: () => Promise<void>) => {
  try {
    await work();

    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const drive = async (
  name: FlowName,
  flow: Flow,
  { person, slug }: Session,
  opened: ReturnType<typeof surfaces>,
  clientIp: string,
) => {
  const dir = path.join(EVIDENCE_DIR, name);
  const consoleErrors: string[] = [];
  const undos: (() => Promise<void>)[] = [];
  const startedAt = performance.now();
  let seen: readonly string[] = [];
  let url: string | null = null;

  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });

  const error = await errorFrom(async () => {
    const { close, page } = await opened.open(flow.surface, {
      baseUrl: BASE_URL,
      clientIp,
      cookies: flow.signsInItself ? [] : cookiesOf(person),
      route: flow.route.replace(/<record id>$/u, "").replaceAll("<slug>", slug),
    });

    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text());
      }
    });
    page.on("pageerror", (thrown) => consoleErrors.push(thrown.message));

    try {
      await page.screenshot({ animations: "disabled", path: path.join(dir, "before.png") });

      const failure = await errorFrom(async () => {
        seen = await flow.run({
          baseUrl: BASE_URL,
          page,
          person,
          slug,
          stamp: Date.now().toString(36),
          tidy: (undo) => {
            undos.push(undo);
          },
        });
      });

      url = page.url();
      await page.screenshot({
        animations: "disabled",
        fullPage: true,
        path: path.join(dir, "after.png"),
      });
      await writeFile(path.join(dir, "a11y.txt"), await page.locator("body").ariaSnapshot());

      if (failure !== null) {
        throw new Error(failure);
      }
    } finally {
      await close();
    }
  });

  const leftBehind: string[] = [];

  await runInOrder(undos.toReversed(), async (undo) => {
    const problem = await errorFrom(undo);

    if (problem !== null) {
      leftBehind.push(problem);
    }
  });

  const result = {
    consoleErrors,
    durationMs: Math.round(performance.now() - startedAt),
    error,
    flow: name,
    passed: error === null && leftBehind.length === 0,
    seen,
    surface: flow.surface,
    untidied: leftBehind.length === 0 ? null : leftBehind.join("; "),
    url,
  };

  await writeFile(path.join(dir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);

  return result;
};

const refusalOfTarget = () => {
  if (!LOCAL_HOSTS.has(new URL(BASE_URL).hostname)) {
    return `${BASE_URL} is not this machine: flows write to the app they drive, so e2e drives only a local one`;
  }

  const database = databaseUrl();

  if (database === undefined || !LOCAL_HOSTS.has(new URL(database).hostname)) {
    return "POSTGRES_URL is not this machine's: flows write to the database, so e2e uses only a local one";
  }

  return null;
};

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { all: { type: "boolean" }, help: { type: "boolean" }, list: { type: "boolean" } },
  });

  if (values.list === true) {
    printMap();

    return 0;
  }

  const names = values.all === true ? Object.keys(FLOWS) : positionals;
  const unknown = names.filter((name) => !isFlowName(name));

  if (values.help === true || names.length === 0 || unknown.length > 0) {
    const problem = unknown.length > 0 ? `unknown flow: ${unknown.join(", ")}\n\n` : "";
    process.stderr.write(`${problem}${USAGE}\n`);

    return values.help === true ? 0 : 2;
  }

  const refusal = refusalOfTarget();

  if (refusal !== null) {
    process.stderr.write(`${refusal}\n`);

    return 2;
  }

  const person = await signIn(BASE_URL, SEEDED_EMAIL, "Dev User");
  const { slug } = await firstWorkspace(person);
  const opened = surfaces();
  let failed = 0;

  try {
    await runInOrder([...names.filter(isFlowName).entries()], async ([index, name]) => {
      const clientIp = `198.51.100.${(index % 254) + 1}`;
      const result = await drive(name, FLOWS[name], { person, slug }, opened, clientIp);

      const notes = [
        result.error,
        result.untidied === null ? null : `left its records behind: ${result.untidied}`,
        result.consoleErrors.length === 0
          ? null
          : `console errors: ${result.consoleErrors.length} (see result.json)`,
      ].filter((note) => note !== null);

      failed += result.passed ? 0 : 1;
      process.stdout.write(
        [
          `${result.passed ? "✓" : "✗"} ${name} (${result.durationMs} ms) → .evidence/${name}/`,
          ...notes.map((note) => `  ${note}`),
          "",
        ].join("\n"),
      );
    });
  } finally {
    await opened.close();
  }

  return failed === 0 ? 0 : 1;
};

process.exit(await main());
