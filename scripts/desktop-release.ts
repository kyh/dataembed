/**
 * `pnpm desktop:release [--check] [--publish --notes="…"]`: a release of the Mac app, which only
 * the owner runs. It preflights, builds the universal app signed with Developer ID and notarized,
 * notarizes its DMG, verifies both and says what `--publish` would do. `--check` stops after the
 * preflight. `--publish` then uploads the DMG and the updater archive to Vercel Blob at
 * `desktop/<version>/<file>`, never overwriting, and writes apps/web/src/lib/desktop-release.json:
 * the release ships when that is committed and pushed. It never commits, pushes or prints a secret.
 *
 * Env: APPLE_SIGNING_IDENTITY (default: the keychain's one Developer ID Application identity);
 * APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_PATH, or APPLE_ID, APPLE_PASSWORD and
 * APPLE_TEAM_ID, to notarize; TAURI_SIGNING_PRIVATE_KEY (and _PASSWORD) to sign the update;
 * BLOB_READ_WRITE_TOKEN with `--publish`.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { list, put } from "@vercel/blob";
import { z } from "zod";

import { desktopRelease, desktopReleaseSchema } from "../apps/web/src/lib/desktop-release";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DESKTOP_DIR = path.join(ROOT_DIR, "apps/desktop");
const RELEASE_FILE = "apps/web/src/lib/desktop-release.json";
// Every shipped build asks this for updates, forever.
const FEED_URL = "https://www.dataembed.com/desktop/latest.json";
const TARGET = "universal-apple-darwin";
const ARCHES = ["aarch64-apple-darwin", "x86_64-apple-darwin"];
const VERSION = /^\d+\.\d+\.\d+$/u;

const { values: flags } = parseArgs({
  options: {
    check: { default: false, type: "boolean" },
    notes: { type: "string" },
    publish: { default: false, type: "boolean" },
  },
});

const json = z.string().transform((text, context) => {
  try {
    return JSON.parse(text);
  } catch {
    context.issues.push({ code: "custom", input: text, message: "isn't JSON" });
    return z.NEVER;
  }
});
const packageSchema = json.pipe(z.object({ version: z.string() }));
const tauriConfigSchema = json.pipe(
  z.object({
    plugins: z
      .object({
        updater: z
          .object({
            endpoints: z.array(z.string()),
            pubkey: z.string(),
            requireSignedVersion: z.boolean(),
          })
          .partial(),
      })
      .partial()
      .optional(),
    productName: z.string(),
  }),
);
const submissionSchema = json.pipe(z.object({ id: z.string(), status: z.string() }));
const cargoMetadataSchema = json.pipe(z.object({ target_directory: z.string() }));

type Release = z.infer<typeof desktopReleaseSchema>;
type Check<T> = { ok: true; value: T } | { ok: false; problem: string };
type Notarization =
  | { kind: "apple-id"; appleId: string; password: string; teamId: string }
  | { kind: "api-key"; issuer: string; keyId: string; keyPath: string };

interface Plan {
  identity: string;
  notarization: Notarization;
  productName: string;
  publish: { notes: string; token: string } | null;
  pubkey: string;
  version: string;
}

interface Bundle {
  app: string;
  archive: string;
  dmg: string;
}

const pass = <T>(value: T): Check<T> => ({ ok: true, value });
const fail = (problem: string): Check<never> => ({ ok: false, problem });

const env = (name: string) => {
  const value = process.env[name];
  return value === undefined || value === "" ? null : value;
};

const readText = (file: string) => fs.readFileSync(path.join(ROOT_DIR, file), "utf-8");

/** A command's stdout, or null when it fails or can't start. */
const output = (command: string, args: string[], cwd = ROOT_DIR) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return result.status === 0 ? result.stdout : null;
};

/** Runs a step in view. A failure names the step, never its arguments: some carry credentials. */
const run = (title: string, command: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}) => {
  console.log(`\n▸ ${title}`);
  const result = spawnSync(command, args, {
    cwd: ROOT_DIR,
    env: { ...process.env, ...extraEnv },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`${title} failed (${String(result.status ?? result.signal ?? "no start")})`);
  }
};

const versionCheck = (): Check<string> => {
  const { version } = packageSchema.parse(readText("apps/desktop/package.json"));
  return VERSION.test(version)
    ? pass(version)
    : fail(`apps/desktop/package.json's version "${version}" isn't major.minor.patch.`);
};

const updaterCheck = (config: z.infer<typeof tauriConfigSchema>): Check<string> => {
  const updater = config.plugins?.updater;
  if (updater?.pubkey === undefined || updater.pubkey === "") {
    return fail(
      "The updater isn't configured: run `pnpm -F @repo/desktop tauri signer generate -w " +
        "~/.tauri/dataembed.key`, then add plugins.updater { pubkey, endpoints: " +
        `["${FEED_URL}"], requireSignedVersion: true } to apps/desktop/src-tauri/tauri.conf.json.`,
    );
  }
  // Every installed copy calls these for as long as it runs: one feed, ours, and no downgrade to an
  // older signed archive under an inflated version.
  if (updater.endpoints?.length !== 1 || updater.endpoints[0] !== FEED_URL) {
    return fail(`plugins.updater.endpoints in tauri.conf.json must be exactly ["${FEED_URL}"].`);
  }
  return updater.requireSignedVersion === true
    ? pass(updater.pubkey)
    : fail("plugins.updater.requireSignedVersion in tauri.conf.json must be true.");
};

const identityCheck = (): Check<string> => {
  const named = env("APPLE_SIGNING_IDENTITY");
  if (named !== null) {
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

/** In Tauri's order: an Apple ID first, then an App Store Connect API key. */
const notarizationCheck = (): Check<Notarization> => {
  const appleId = env("APPLE_ID");
  const password = env("APPLE_PASSWORD");
  const teamId = env("APPLE_TEAM_ID");
  if (appleId !== null && password !== null) {
    return teamId === null
      ? fail("APPLE_ID and APPLE_PASSWORD are set without APPLE_TEAM_ID.")
      : pass({ appleId, kind: "apple-id", password, teamId });
  }
  const keyId = env("APPLE_API_KEY");
  const issuer = env("APPLE_API_ISSUER");
  const keyPath = env("APPLE_API_KEY_PATH");
  if (keyId !== null && issuer !== null && keyPath !== null) {
    return fs.existsSync(keyPath)
      ? pass({ issuer, keyId, keyPath, kind: "api-key" })
      : fail("APPLE_API_KEY_PATH names no file.");
  }
  return fail(
    "Nothing to notarize with: set APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_PATH (an " +
      "App Store Connect API key), or APPLE_ID, APPLE_PASSWORD (an app-specific password) and " +
      "APPLE_TEAM_ID.",
  );
};

const publishCheck = async (version: Check<string>): Promise<Check<Plan["publish"]>> => {
  if (!flags.publish) {
    return pass(null);
  }
  const notes = flags.notes?.trim() ?? "";
  const token = env("BLOB_READ_WRITE_TOKEN");
  if (notes === "" || token === null) {
    return fail(
      "--publish needs --notes=\"…\" (what's new, carried in the feed; the app doesn't show it " +
        "yet) and " +
        "BLOB_READ_WRITE_TOKEN (the store the downloads live on).",
    );
  }
  if (!version.ok) {
    return pass({ notes, token });
  }
  const prefix = `desktop/${version.value}/`;
  try {
    const { blobs } = await list({ limit: 1, prefix, token });
    return blobs.length === 0
      ? pass({ notes, token })
      : fail(`Blob already holds ${prefix}, which is never overwritten: bump the version.`);
  } catch (error) {
    return fail(`Blob refused to list ${prefix}: ${error instanceof Error ? error.message : ""}`);
  }
};

/** What refuses a release without giving the plan anything: each a problem, or null. */
const gates = (version: Check<string>) => {
  const numeric = new Intl.Collator("en", { numeric: true });
  const status = output("git", ["status", "--porcelain"]);
  const branch = output("git", ["branch", "--show-current"])?.trim() ?? "";
  const targets = output("rustup", ["target", "list", "--installed"], DESKTOP_DIR);
  const missing = ARCHES.filter((arch) => !(targets ?? "").split("\n").includes(arch));
  const xcode = ["notarytool", "stapler"].every(
    (tool) => output("xcrun", ["--find", tool]) !== null,
  );
  return [
    version.ok &&
    desktopRelease !== null &&
    numeric.compare(version.value, desktopRelease.version) <= 0
      ? `${version.value} isn't newer than ${desktopRelease.version}, released: bump ` +
        "apps/desktop/package.json's version."
      : null,
    status === null || status.trim() !== ""
      ? "The tree has uncommitted changes: a release builds what is committed."
      : null,
    branch === "main" ? null : `On ${branch || "a detached HEAD"}: a release builds main.`,
    targets === null
      ? "rustup can't list the pinned toolchain's targets: install rustup (https://rustup.rs), " +
        "then run `rustup toolchain install` in apps/desktop."
      : null,
    targets !== null && missing.length > 0
      ? `The pinned toolchain lacks ${missing.join(" and ")}: run ` +
        `\`rustup target add ${missing.join(" ")}\` in apps/desktop.`
      : null,
    xcode
      ? null
      : "xcrun finds no notarytool or stapler: install Xcode's command line tools " +
        "(`xcode-select --install`).",
    env("TAURI_SIGNING_PRIVATE_KEY") === null
      ? "Set TAURI_SIGNING_PRIVATE_KEY to the updater's private key (its path or contents), and " +
        "TAURI_SIGNING_PRIVATE_KEY_PASSWORD to its password."
      : null,
  ].filter((problem) => problem !== null);
};

const preflight = async (): Promise<
  { kind: "ready"; plan: Plan } | { kind: "refused"; problems: string[] }
> => {
  const config = tauriConfigSchema.parse(readText("apps/desktop/src-tauri/tauri.conf.json"));
  const version = versionCheck();
  const updater = updaterCheck(config);
  const identity = identityCheck();
  const notarization = notarizationCheck();
  const publish = await publishCheck(version);
  const problems = [
    ...[version, updater, identity, notarization, publish].flatMap((check) =>
      check.ok ? [] : [check.problem],
    ),
    ...gates(version),
  ];
  if (
    problems.length === 0 &&
    version.ok &&
    updater.ok &&
    identity.ok &&
    notarization.ok &&
    publish.ok
  ) {
    return {
      kind: "ready",
      plan: {
        identity: identity.value,
        notarization: notarization.value,
        productName: config.productName,
        pubkey: updater.value,
        publish: publish.value,
        version: version.value,
      },
    };
  }
  return { kind: "refused", problems };
};

const build = (plan: Plan): Bundle => {
  // Updater artifacts only here: set in tauri.conf.json, every `tauri build` that bundles would
  // need the private key.
  const config = JSON.stringify({ bundle: { createUpdaterArtifacts: true } });
  run(
    `Build ${plan.productName} ${plan.version} for ${TARGET}, signed and notarized`,
    "pnpm",
    [
      "-F",
      "@repo/desktop",
      "exec",
      "tauri",
      "build",
      "--target",
      TARGET,
      "--bundles",
      "app,dmg",
      "--config",
      config,
    ],
    { APPLE_SIGNING_IDENTITY: plan.identity },
  );
  const metadata = output(
    "cargo",
    ["metadata", "--format-version", "1", "--no-deps"],
    path.join(DESKTOP_DIR, "src-tauri"),
  );
  if (metadata === null) {
    throw new Error("cargo metadata failed: it says where the build went.");
  }
  const dir = path.join(
    cargoMetadataSchema.parse(metadata).target_directory,
    TARGET,
    "release/bundle",
  );
  const app = path.join(dir, "macos", `${plan.productName}.app`);
  const bundle = {
    app,
    archive: `${app}.tar.gz`,
    dmg: path.join(dir, "dmg", `${plan.productName}_${plan.version}_universal.dmg`),
  };
  for (const file of [bundle.app, bundle.archive, `${bundle.archive}.sig`, bundle.dmg]) {
    if (!fs.existsSync(file)) {
      throw new Error(`The build left no ${file}.`);
    }
  }
  return bundle;
};

/** Tauri notarizes and staples the app, but only signs the DMG around it. */
const notarizeDmg = ({ dmg }: Bundle, notarization: Notarization) => {
  const name = path.basename(dmg);
  console.log(`\n▸ Notarize ${name}`);
  const auth =
    notarization.kind === "apple-id"
      ? [
          "--apple-id",
          notarization.appleId,
          "--password",
          notarization.password,
          "--team-id",
          notarization.teamId,
        ]
      : [
          "--key",
          notarization.keyPath,
          "--key-id",
          notarization.keyId,
          "--issuer",
          notarization.issuer,
        ];
  const result = spawnSync(
    "xcrun",
    ["notarytool", "submit", dmg, "--wait", "--output-format", "json", ...auth],
    { encoding: "utf-8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const submission = submissionSchema.safeParse(result.stdout ?? "");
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

/** minisign's key or signature as Tauri stores it: base64 text whose second line is the payload. */
const minisignPayload = (wrapped: string) => {
  const [, line] = Buffer.from(wrapped, "base64").toString("utf-8").split("\n");
  return line === undefined ? Buffer.alloc(0) : Buffer.from(line, "base64");
};

/** The check the app makes before it installs an update, which Tauri's build only warns about. */
const updateVerifies = async ({ archive }: Bundle, pubkey: string) => {
  // The key: "Ed", key id (8), Ed25519 key (32). The signature: algorithm, key id, signature (64).
  const key = minisignPayload(pubkey);
  const signature = minisignPayload(fs.readFileSync(`${archive}.sig`, "utf-8").trim());
  if (
    key.length !== 42 ||
    signature.length !== 74 ||
    !key.subarray(2, 10).equals(signature.subarray(2, 10))
  ) {
    return false;
  }
  const data = await fs.promises.readFile(archive);
  // "ED" signs the file's BLAKE2b-512 digest, "Ed" the file itself.
  const signed =
    signature.subarray(0, 2).toString() === "ED"
      ? crypto.createHash("blake2b512").update(data).digest()
      : data;
  const publicKey = crypto.createPublicKey({
    format: "jwk",
    key: { crv: "Ed25519", kty: "OKP", x: key.subarray(10).toString("base64url") },
  });
  return crypto.verify(null, signed, publicKey, signature.subarray(10));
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

const verify = async (bundle: Bundle, plan: Plan) => {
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
  if (!(await updateVerifies(bundle, plan.pubkey))) {
    throw new Error(
      "The update's signature doesn't verify with plugins.updater.pubkey: " +
        "TAURI_SIGNING_PRIVATE_KEY is another key.",
    );
  }
  console.log("\n✓ The update's signature verifies with plugins.updater.pubkey");
};

const megabytes = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
  style: "unit",
  unit: "megabyte",
});
const sizeOf = (file: string) => megabytes.format(fs.statSync(file).size / 1_000_000);
const blobPath = (plan: Plan, file: string) => `desktop/${plan.version}/${path.basename(file)}`;

const publish = async (
  bundle: Bundle,
  plan: Plan,
  { notes, token }: NonNullable<Plan["publish"]>,
) => {
  console.log("\n▸ Upload to Vercel Blob");
  const uploaded: string[] = [];
  const upload = async (file: string, contentType: string) => {
    const { url } = await put(blobPath(plan, file), await fs.openAsBlob(file), {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType,
      token,
    });
    uploaded.push(url);
    console.log(`  ✓ ${url}`);
    return url;
  };
  try {
    const release: Release = {
      dmg: await upload(bundle.dmg, "application/x-apple-diskimage"),
      notes,
      pubDate: new Date().toISOString(),
      updater: {
        signature: fs.readFileSync(`${bundle.archive}.sig`, "utf-8").trim(),
        url: await upload(bundle.archive, "application/gzip"),
      },
      version: plan.version,
    };
    fs.writeFileSync(
      path.join(ROOT_DIR, RELEASE_FILE),
      `${JSON.stringify(desktopReleaseSchema.parse(release), null, 2)}\n`,
    );
  } catch (error) {
    if (uploaded.length > 0) {
      console.error(
        `\nUploaded before the failure, and never overwritten: ${uploaded.join(", ")}. ` +
          "Bump the version to try again.",
      );
    }
    throw error;
  }
  console.log(
    [
      `\n✓ Wrote ${RELEASE_FILE}. ${plan.productName} ${plan.version} ships when it is pushed:`,
      `  git add ${RELEASE_FILE} && git commit -m "Desktop: release ${plan.version}" && git push`,
    ].join("\n"),
  );
};

const describePublish = (bundle: Bundle, plan: Plan) => {
  console.log(
    [
      `\n✓ ${plan.productName} ${plan.version} is built and verified. --publish would upload, ` +
        "public and never overwriting:",
      `  ${blobPath(plan, bundle.dmg)} (${sizeOf(bundle.dmg)})`,
      `  ${blobPath(plan, bundle.archive)} (${sizeOf(bundle.archive)})`,
      `then write ${RELEASE_FILE} for you to commit and push.`,
    ].join("\n"),
  );
};

if (process.platform !== "darwin") {
  console.error("The Mac app is released from macOS.");
  process.exit(1);
}

const ready = await preflight();
if (ready.kind === "refused") {
  console.error(
    ["Not ready to release:", ...ready.problems.map((problem) => `  ✗ ${problem}`)].join("\n"),
  );
  process.exit(1);
}
const { plan } = ready;
// The build runs hundreds of crates' build scripts: none of them gets the store's write token,
// which `put` receives from the plan.
delete process.env.BLOB_READ_WRITE_TOKEN;
const notarizedWith =
  plan.notarization.kind === "api-key" ? "an App Store Connect API key" : "an Apple ID";
console.log(
  `✓ Ready: ${plan.productName} ${plan.version}, signed by ${plan.identity}, notarized with ` +
    `${notarizedWith}.`,
);
if (!flags.check) {
  const bundle = build(plan);
  notarizeDmg(bundle, plan.notarization);
  await verify(bundle, plan);
  if (plan.publish === null) {
    describePublish(bundle, plan);
  } else {
    await publish(bundle, plan, plan.publish);
  }
}
