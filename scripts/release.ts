import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, parseEnv } from "node:util";

import { z } from "zod";

import { appleSigningIdentity, inheritedEnv } from "./env.ts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DESKTOP_DIR = path.join(ROOT_DIR, "apps/desktop");
const OUTPUT_DIR = path.join(DESKTOP_DIR, ".output/bin");
const KEYS_DIR = path.join(os.homedir(), ".appstoreconnect/private_keys");
const PRODUCT_NAME = "Dataembed";
const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const NOTARY_ENV = ["APPLE_API_KEY", "APPLE_API_ISSUER"];
const BUILDER_ENV = /^(?:CSC_|APPLE_)|^(?:GH_TOKEN|GITHUB_TOKEN)$/u;

const { values: flags } = parseArgs({ options: { check: { default: false, type: "boolean" } } });

const json = z.string().transform((text, context) => {
  try {
    const parsed: unknown = JSON.parse(text);

    return parsed;
  } catch {
    context.issues.push({ code: "custom", input: text, message: "isn't JSON" });

    return z.NEVER;
  }
});

const packageSchema = json.pipe(z.object({ version: z.string() }));
const releasesSchema = json.pipe(z.array(z.object({ tagName: z.string() })));
const submissionSchema = json.pipe(z.object({ id: z.string(), status: z.string() }));

const notaryEnvSchema = z.object({
  APPLE_API_ISSUER: z.guid({ error: "APPLE_API_ISSUER isn't an issuer ID." }),
  APPLE_API_KEY: z.string().regex(/^[\dA-Z]{10}$/u, "APPLE_API_KEY isn't a key ID."),
});

type Check<T> = { ok: true; value: T } | { ok: false; problem: string };

interface NotaryKey {
  issuer: string;
  keyId: string;
  keyPath: string;
}

interface Plan {
  head: string;
  identity: string;
  notary: NotaryKey;
  version: string;
}

interface Bundle {
  app: string;
  blockmap: string;
  dmg: string;
  feed: string;
  zip: string;
}

const pass = <T>(value: T) => ({ ok: true, value }) satisfies Check<T>;
const fail = (problem: string) => ({ ok: false, problem }) satisfies Check<never>;

const output = (command: string, args: string[]) => {
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "ignore"],
  });

  return result.status === 0 ? result.stdout.trim() : null;
};

const run = (title: string, command: string, args: string[], env = inheritedEnv()) => {
  console.log(`\n▸ ${title}`);

  const result = spawnSync(command, args, { cwd: ROOT_DIR, env, stdio: "inherit" });

  if (result.status !== 0) {
    throw new Error(`${title} failed (${String(result.status ?? result.signal ?? "no start")})`);
  }
};

const versionCheck = () => {
  const { version } = packageSchema.parse(
    fs.readFileSync(path.join(DESKTOP_DIR, "package.json"), "utf-8"),
  );

  return VERSION.test(version)
    ? pass(version)
    : fail(`apps/desktop/package.json's version "${version}" isn't major.minor.patch.`);
};

const releasedCheck = (version: string) => {
  const listed = output("gh", ["release", "list", "--limit", "1000", "--json", "tagName"]);

  if (listed === null) {
    return ["gh can't list kyh/dataembed's releases: `gh auth login`."];
  }

  const numeric = new Intl.Collator("en", { numeric: true });

  const newer = releasesSchema
    .parse(listed)
    .map(({ tagName }) => tagName.replace(/^v/u, ""))
    .filter((released) => numeric.compare(version, released) <= 0);

  return newer.length === 0
    ? []
    : [
        `${version} isn't newer than ${newer.join(", ")}: bump apps/desktop/package.json's version.`,
      ];
};

const tagCheck = (version: string) => {
  const tag = `refs/tags/v${version}`;
  const local = output("git", ["rev-parse", "--quiet", "--verify", tag]) !== null;

  const remote = spawnSync("git", ["ls-remote", "--exit-code", "--tags", "origin", tag], {
    cwd: ROOT_DIR,
    stdio: "ignore",
  });

  return [
    local ? `The tag v${version} exists here: bump the version.` : null,
    remote.status === 2 ? null : `The tag v${version} exists on origin, or origin didn't answer.`,
  ].filter((problem) => problem !== null);
};

const treeCheck = () => {
  const status = output("git", ["status", "--porcelain", "--untracked-files=all"]);
  const branch = output("git", ["branch", "--show-current"]) ?? "";
  const head = output("git", ["rev-parse", "HEAD"]) ?? "";

  const pushed = spawnSync("git", ["merge-base", "--is-ancestor", "HEAD", "@{upstream}"], {
    cwd: ROOT_DIR,
    stdio: "ignore",
  });

  const problems = [
    status === null || status !== ""
      ? "The tree has uncommitted or untracked files: a release builds what is committed."
      : null,
    branch === "main" ? null : `On ${branch || "a detached HEAD"}: a release builds main.`,
    pushed.status === 0 ? null : "HEAD isn't pushed to its upstream: push it first.",
  ].filter((problem) => problem !== null);

  return problems.length === 0 ? pass(head) : fail(problems.join("\n  ✗ "));
};

const identityCheck = () => {
  const named = appleSigningIdentity();

  if (named !== undefined) {
    return named.startsWith("Developer ID Application:")
      ? pass(named)
      : fail("APPLE_SIGNING_IDENTITY names no Developer ID Application identity.");
  }

  const listed = output("security", ["find-identity", "-v", "-p", "codesigning"]) ?? "";
  const matches = listed.matchAll(/"(?<identity>Developer ID Application: [^"]+)"/gu);

  const identities = [...new Set(Array.from(matches, (match) => match.groups?.identity))].filter(
    (identity) => identity !== undefined,
  );

  const [only, ...others] = identities;

  if (only === undefined) {
    return fail(
      "No Developer ID Application identity in the keychain: install its certificate, or set " +
        "APPLE_SIGNING_IDENTITY.",
    );
  }

  return others.length === 0
    ? pass(only)
    : fail(`${identities.length} Developer ID Application identities: set APPLE_SIGNING_IDENTITY.`);
};

const notaryCheck: () => Check<NotaryKey> = () => {
  const envFile = path.join(ROOT_DIR, ".env");

  if (!fs.existsSync(envFile)) {
    return fail(`No root .env: put ${NOTARY_ENV.join(" and ")} in it.`);
  }

  const env = parseEnv(fs.readFileSync(envFile, "utf-8"));

  const strays = Object.keys(env).filter(
    (key) => key.startsWith("APPLE_") && !NOTARY_ENV.includes(key),
  );

  const missing = NOTARY_ENV.filter((key) => env[key] === undefined);

  const parsed = notaryEnvSchema.safeParse(env);

  const inCheckout = (
    output("git", ["ls-files", "--others", "--ignored", "--exclude-standard"]) ?? ""
  )
    .split("\n")
    .filter((file) => file.endsWith(".p8"));

  const keyPath = parsed.success
    ? path.join(KEYS_DIR, `AuthKey_${parsed.data.APPLE_API_KEY}.p8`)
    : null;

  const problems = [
    ...missing.map((key) => `The root .env has no ${key}.`),
    ...(parsed.success || missing.length > 0
      ? []
      : parsed.error.issues.map(({ message }) => message)),
    strays.length === 0
      ? null
      : `The root .env holds ${strays.join(", ")}: the release notarizes with ${NOTARY_ENV.join(" and ")} alone.`,
    keyPath === null || fs.existsSync(keyPath)
      ? null
      : `No ${keyPath.replace(os.homedir(), "~")}: the API key's .p8 lives there.`,
    inCheckout.length === 0
      ? null
      : `${inCheckout.join(", ")} sit in the checkout, which agents read: move them to ` +
        `${KEYS_DIR.replace(os.homedir(), "~")}.`,
  ].filter((problem) => problem !== null);

  return parsed.success && keyPath !== null && problems.length === 0
    ? pass({ issuer: parsed.data.APPLE_API_ISSUER, keyId: parsed.data.APPLE_API_KEY, keyPath })
    : fail(problems.join("\n  ✗ "));
};

const xcodeCheck = () =>
  ["notarytool", "stapler"].every((tool) => output("xcrun", ["--find", tool]) !== null)
    ? []
    : ["xcrun finds no notarytool or stapler: `xcode-select --install`."];

const preflight = () => {
  const version = versionCheck();
  const tree = treeCheck();
  const identity = identityCheck();
  const notary = notaryCheck();

  const problems = [
    ...[version, tree, identity, notary].flatMap((check) => (check.ok ? [] : [check.problem])),
    ...(version.ok ? [...releasedCheck(version.value), ...tagCheck(version.value)] : []),
    ...xcodeCheck(),
  ];

  return problems.length === 0 && version.ok && tree.ok && identity.ok && notary.ok
    ? pass({
        head: tree.value,
        identity: identity.value,
        notary: notary.value,
        version: version.value,
      } satisfies Plan)
    : fail(problems.map((problem) => `  ✗ ${problem}`).join("\n"));
};

const builderEnv = ({ identity, notary }: Plan) => ({
  ...Object.fromEntries(Object.entries(inheritedEnv()).filter(([key]) => !BUILDER_ENV.test(key))),
  APPLE_API_ISSUER: notary.issuer,
  APPLE_API_KEY: notary.keyPath,
  APPLE_API_KEY_ID: notary.keyId,
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  CSC_NAME: identity.replace(/^Developer ID Application: /u, ""),
});

const build = (plan: Plan) => {
  fs.rmSync(OUTPUT_DIR, { force: true, recursive: true });
  run("Bundle the shell", "pnpm", ["-F", "@repo/desktop", "build"]);
  run(
    `Pack ${PRODUCT_NAME} ${plan.version}, universal, signed and notarized`,
    "pnpm",
    [
      "-F",
      "@repo/desktop",
      "exec",
      "electron-builder",
      "--mac",
      "--universal",
      "--publish",
      "never",
    ],
    builderEnv(plan),
  );

  const named = `${PRODUCT_NAME}-${plan.version}-universal`;

  const bundle = {
    app: path.join(OUTPUT_DIR, "mac-universal", `${PRODUCT_NAME}.app`),
    blockmap: path.join(OUTPUT_DIR, `${named}.zip.blockmap`),
    dmg: path.join(OUTPUT_DIR, `${named}.dmg`),
    feed: path.join(OUTPUT_DIR, "latest-mac.yml"),
    zip: path.join(OUTPUT_DIR, `${named}.zip`),
  } satisfies Bundle;

  for (const file of Object.values(bundle)) {
    if (!fs.existsSync(file)) {
      throw new Error(`The build left no ${file}.`);
    }
  }

  return bundle;
};

const notarizeDmg = ({ dmg }: Bundle, { issuer, keyId, keyPath }: NotaryKey) => {
  const name = path.basename(dmg);
  console.log(`\n▸ Notarize ${name}`);

  const result = spawnSync(
    "xcrun",
    [
      "notarytool",
      "submit",
      dmg,
      "--wait",
      "--output-format",
      "json",
      "--key",
      keyPath,
      "--key-id",
      keyId,
      "--issuer",
      issuer,
    ],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "inherit"] },
  );

  const submission = submissionSchema.safeParse(result.stdout);

  if (!submission.success) {
    throw new Error(`notarytool failed on ${name} (${String(result.status ?? result.signal)})`);
  }

  const { id, status } = submission.data;

  if (status !== "Accepted") {
    throw new Error(
      `Apple answered ${status} for ${name}: \`xcrun notarytool log ${id}\` says why.`,
    );
  }

  run(`Staple ${name}`, "xcrun", ["stapler", "staple", dmg]);
};

const digestOf = (file: string) =>
  crypto.createHash("sha512").update(fs.readFileSync(file)).digest("base64");

const refreshFeed = ({ dmg, feed }: Bundle) => {
  const name = path.basename(dmg);
  const lines = fs.readFileSync(feed, "utf-8").split("\n");
  const entry = lines.findIndex((line) => line.trim() === `- url: ${name}`);
  const next = lines.findIndex((line, index) => index > entry && line.trimStart().startsWith("- "));

  const end =
    next === -1 ? lines.findIndex((line, index) => index > entry && !line.startsWith(" ")) : next;

  if (entry === -1 || end === -1) {
    throw new Error(`latest-mac.yml names no ${name}.`);
  }

  const fields = { sha512: digestOf(dmg), size: String(fs.statSync(dmg).size) };
  const rewritten = new Set<string>();

  const refreshed = lines.map((line, index) => {
    const field = /^(?<indent>\s+)(?<key>sha512|size): /u.exec(line)?.groups;

    if (index <= entry || index >= end || field?.indent === undefined) {
      return line;
    }

    const key = field.key === "sha512" ? "sha512" : "size";

    rewritten.add(key);

    return `${field.indent}${key}: ${fields[key]}`;
  });

  if (rewritten.size !== 2) {
    throw new Error(`latest-mac.yml's entry for ${name} lacks its sha512 or size.`);
  }

  fs.writeFileSync(feed, refreshed.join("\n"));
};

const verifySigned = (what: string, file: string) => {
  run(`The ${what}'s signature holds`, "codesign", [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    file,
  ]);
  run(`The ${what}'s notarization ticket is stapled`, "xcrun", ["stapler", "validate", file]);
};

const verify = (bundle: Bundle) => {
  verifySigned("app", bundle.app);
  verifySigned("DMG", bundle.dmg);
  run("Gatekeeper runs the app", "spctl", ["--assess", "--type", "execute", "-v", bundle.app]);
  run("Gatekeeper opens the DMG", "spctl", [
    "--assess",
    "--type",
    "open",
    "--context",
    "context:primary-signature",
    "-v",
    bundle.dmg,
  ]);
  run(`${path.basename(bundle.zip)}, which installed copies update from, unzips`, "unzip", [
    "-tq",
    bundle.zip,
  ]);
};

const publish = (bundle: Bundle, { head, version }: Plan) => {
  const tag = `v${version}`;

  run(`Draft the ${tag} release`, "gh", [
    "release",
    "create",
    tag,
    "--draft",
    "--target",
    head,
    "--title",
    `${PRODUCT_NAME} ${tag}`,
    "--generate-notes",
  ]);

  try {
    run(`Upload ${PRODUCT_NAME} ${version}`, "gh", [
      "release",
      "upload",
      tag,
      bundle.dmg,
      bundle.zip,
      bundle.blockmap,
      bundle.feed,
    ]);
  } catch (error) {
    console.error(`\nThe upload failed: deleting the ${tag} draft.`);
    spawnSync("gh", ["release", "delete", tag, "--yes"], { cwd: ROOT_DIR, stdio: "inherit" });

    throw error;
  }

  run(`Publish ${tag} as the latest release`, "gh", [
    "release",
    "edit",
    tag,
    "--draft=false",
    "--latest",
  ]);

  console.log(
    `\n✓ Released: ${output("gh", ["release", "view", tag, "--json", "url", "-q", ".url"]) ?? tag}`,
  );
};

if (process.platform !== "darwin") {
  console.error("The Mac app is released from macOS.");
  process.exit(1);
}

const ready = preflight();

if (!ready.ok) {
  console.error(`Not ready to release:\n${ready.problem}`);
  process.exit(1);
}

const plan = ready.value;

console.log(
  `✓ Ready: ${PRODUCT_NAME} ${plan.version} from ${plan.head.slice(0, 8)}, signed by ` +
    `${plan.identity}, notarized with API key ${plan.notary.keyId}.`,
);

if (!flags.check) {
  const bundle = build(plan);
  notarizeDmg(bundle, plan.notary);
  refreshFeed(bundle);
  verify(bundle);
  publish(bundle, plan);
}
