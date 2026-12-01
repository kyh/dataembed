import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { list, put } from "@vercel/blob";
import { z } from "zod";

import { desktopRelease, desktopReleaseSchema } from "../apps/web/src/lib/desktop-release.ts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DESKTOP_DIR = path.join(ROOT_DIR, "apps/desktop");
const RELEASE_FILE = "apps/web/src/lib/desktop-release.json";
const OUTPUT_DIR = path.join(DESKTOP_DIR, ".output/bin");
const PRODUCT_NAME = "Dataembed";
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
    const parsed: unknown = JSON.parse(text);

    return parsed;
  } catch {
    context.issues.push({ code: "custom", input: text, message: "isn't JSON" });

    return z.NEVER;
  }
});

const packageSchema = json.pipe(z.object({ version: z.string() }));

const submissionSchema = json.pipe(z.object({ id: z.string(), status: z.string() }));

type Release = z.infer<typeof desktopReleaseSchema>;

type Check<T> = { ok: true; value: T } | { ok: false; problem: string };

type Notarization =
  | { kind: "apple-id"; appleId: string; password: string; teamId: string }
  | { kind: "api-key"; issuer: string; keyId: string; keyPath: string };

interface Plan {
  identity: string;
  notarization: Notarization;
  publish: { notes: string; token: string } | null;
  version: string;
}

interface Bundle {
  app: string;
  blockmap: string;
  dmg: string;
  zip: string;
}

const pass = <T>(value: T) => ({ ok: true, value }) satisfies Check<T>;
const fail = (problem: string) => ({ ok: false, problem }) satisfies Check<never>;

const env = (name: string) => {
  const value = process.env[name];

  return value === undefined || value === "" ? null : value;
};

const readText = (file: string) => fs.readFileSync(path.join(ROOT_DIR, file), "utf-8");

const output = (command: string, args: string[], cwd = ROOT_DIR) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "ignore"],
  });

  return result.status === 0 ? result.stdout : null;
};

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

const versionCheck = () => {
  const { version } = packageSchema.parse(readText("apps/desktop/package.json"));

  return VERSION.test(version)
    ? pass(version)
    : fail(`apps/desktop/package.json's version "${version}" isn't major.minor.patch.`);
};

const identityCheck = () => {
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

const notarizationCheck: () => Check<Notarization> = () => {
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

const publishCheck = async (version: Check<string>) => {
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

const gates = (version: Check<string>) => {
  const numeric = new Intl.Collator("en", { numeric: true });
  const status = output("git", ["status", "--porcelain"]);
  const branch = output("git", ["branch", "--show-current"])?.trim() ?? "";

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
    xcode
      ? null
      : "xcrun finds no notarytool or stapler: install Xcode's command line tools " +
        "(`xcode-select --install`).",
  ].filter((problem) => problem !== null);
};

const preflight = async () => {
  const version = versionCheck();
  const identity = identityCheck();
  const notarization = notarizationCheck();
  const publish = await publishCheck(version);

  const problems = [
    ...[version, identity, notarization, publish].flatMap((check) =>
      check.ok ? [] : [check.problem],
    ),
    ...gates(version),
  ];

  if (problems.length === 0 && version.ok && identity.ok && notarization.ok && publish.ok) {
    return {
      kind: "ready",
      plan: {
        identity: identity.value,
        notarization: notarization.value,
        publish: publish.value,
        version: version.value,
      },
    } satisfies { kind: "ready"; plan: Plan } | { kind: "refused"; problems: string[] };
  }

  return { kind: "refused", problems } satisfies
    | { kind: "ready"; plan: Plan }
    | { kind: "refused"; problems: string[] };
};

const builderEnv = ({ identity, notarization }: Plan) =>
  ({
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
    CSC_NAME: identity,
    ...(notarization.kind === "apple-id"
      ? {
          APPLE_APP_SPECIFIC_PASSWORD: notarization.password,
          APPLE_ID: notarization.appleId,
          APPLE_TEAM_ID: notarization.teamId,
        }
      : {
          APPLE_API_ISSUER: notarization.issuer,
          APPLE_API_KEY: notarization.keyPath,
          APPLE_API_KEY_ID: notarization.keyId,
        }),
  }) satisfies NodeJS.ProcessEnv;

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
    zip: path.join(OUTPUT_DIR, `${named}.zip`),
  };

  for (const file of Object.values(bundle)) {
    if (!fs.existsSync(file)) {
      throw new Error(`The build left no ${file}.`);
    }
  }

  return bundle;
};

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

  const zipped = spawnSync("unzip", ["-tq", bundle.zip], { stdio: "inherit" });

  if (zipped.status !== 0) {
    throw new Error(`${path.basename(bundle.zip)}, which installed copies update from, is broken.`);
  }
};

const digestOf = async (file: string) => {
  const hash = crypto.createHash("sha512");

  const chunks: AsyncIterable<Buffer> = fs.createReadStream(file);

  for await (const chunk of chunks) {
    hash.update(chunk);
  }

  return hash.digest("base64");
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
    await upload(bundle.blockmap, "application/octet-stream");

    const release: Release = {
      dmg: await upload(bundle.dmg, "application/x-apple-diskimage"),
      notes,
      pubDate: new Date().toISOString(),
      update: {
        sha512: await digestOf(bundle.zip),
        size: fs.statSync(bundle.zip).size,
        url: await upload(bundle.zip, "application/zip"),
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
      `\n✓ Wrote ${RELEASE_FILE}. ${PRODUCT_NAME} ${plan.version} ships when it is pushed:`,
      `  git add ${RELEASE_FILE} && git commit -m "Desktop: release ${plan.version}" && git push`,
    ].join("\n"),
  );
};

const describePublish = (bundle: Bundle, plan: Plan) => {
  console.log(
    [
      `\n✓ ${PRODUCT_NAME} ${plan.version} is built and verified. --publish would upload, ` +
        "public and never overwriting:",
      `  ${blobPath(plan, bundle.dmg)} (${sizeOf(bundle.dmg)})`,
      `  ${blobPath(plan, bundle.zip)} (${sizeOf(bundle.zip)}), and its blockmap`,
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

delete process.env.BLOB_READ_WRITE_TOKEN;

const notarizedWith =
  plan.notarization.kind === "api-key" ? "an App Store Connect API key" : "an Apple ID";

console.log(
  `✓ Ready: ${PRODUCT_NAME} ${plan.version}, signed by ${plan.identity}, notarized with ` +
    `${notarizedWith}.`,
);

if (!flags.check) {
  const bundle = build(plan);
  notarizeDmg(bundle, plan.notarization);
  verify(bundle);

  if (plan.publish === null) {
    describePublish(bundle, plan);
  } else {
    await publish(bundle, plan, plan.publish);
  }
}
