import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { styleText } from "node:util";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DRY_RUN = process.argv.includes("--dry-run");

const exec = (cmd: string) => {
  if (DRY_RUN) {
    console.log(`  [dry-run] exec: ${cmd}`);

    return;
  }

  execSync(cmd, { cwd: ROOT_DIR, stdio: "inherit" });
};

const commandExists = (cmd: string) => {
  try {
    execSync(`command -v ${cmd}`, { cwd: ROOT_DIR, stdio: "ignore" });

    return true;
  } catch {
    return false;
  }
};

const createEnv = () => {
  const envPath = path.resolve(ROOT_DIR, ".env");

  if (fs.existsSync(envPath)) {
    console.log("  ✓ .env already exists, skipping");

    return;
  }

  const env = [
    `BETTER_AUTH_SECRET="${randomBytes(32).toString("base64")}"`,
    "",
    "# Optional keys (GitHub sign-in, email, AI): see .env.example",
    "",
  ].join("\n");

  if (DRY_RUN) {
    console.log("  [dry-run] write .env");

    return;
  }

  fs.writeFileSync(envPath, env);
  console.log("  ✓ .env created");
};

const startPostgres = () => {
  console.log("\nStarting local Supabase...");

  try {
    exec("pnpm db:start");
  } catch (error) {
    console.log(
      `\n  ${styleText("dim", "✗ Local Supabase didn't start.")} ` +
        "Its native runtime needs macOS 14+ on Apple silicon or Linux (glibc 2.35+). " +
        "Elsewhere, run your own Postgres (15+) and set POSTGRES_URL in .env.local, " +
        "then `pnpm db:push && pnpm db:seed`.",
    );
    throw error;
  }

  console.log("  ✓ Postgres ready");
};

const pushSchema = () => {
  console.log("\nPushing database schema...");
  exec("pnpm db:push");
  console.log("  ✓ Schema pushed");
};

const runSeed = () => {
  console.log("\nSeeding database...");

  try {
    exec("pnpm db:seed");
  } catch (error) {
    console.log(
      `\n  ${styleText("dim", "✗ Seeding failed.")} ` +
        "If the local database has a leftover or conflicting schema, " +
        "run `pnpm db:reset` to rebuild it, then re-run `pnpm bootstrap`.",
    );
    throw error;
  }

  console.log("  ✓ Seeded the dev user and their workspace");
};

const installRust = () => {
  console.log("\nRust (the Mac app, which `pnpm verify` and `pnpm build` compile)...");

  if (!commandExists("rustup")) {
    console.log(
      `  ${styleText("dim", "○ rustup not found")} ` +
        "(apps/desktop/rust-toolchain.toml pins the toolchain, and only rustup reads it)",
    );
    console.log("    Install: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh");

    return;
  }

  try {
    exec("pnpm -F @repo/desktop exec rustup toolchain install");
  } catch {
    console.log(
      `  ${styleText("dim", "✗ The pinned toolchain didn't install.")} ` +
        "Run `rustup toolchain install` in apps/desktop before `pnpm verify`.",
    );

    return;
  }

  console.log("  ✓ The pinned Rust toolchain is installed");

  if (process.platform === "linux") {
    console.log(
      "    On Linux the build also needs WebKitGTK: apt-get install libwebkit2gtk-4.1-dev",
    );
  }
};

const checkAgentTooling = () => {
  console.log("\nAgent tooling...");

  if (commandExists("agent-browser")) {
    console.log("  ✓ agent-browser found");

    return;
  }

  console.log(
    `  ${styleText("dim", "○ agent-browser not found")} (optional: drives the web app end-to-end)`,
  );
  console.log("    Install: npm i -g agent-browser && agent-browser install");
};

const main = () => {
  console.log("\n  Setting up dataembed\n");
  console.log("Configuring environment...");
  createEnv();
  startPostgres();
  pushSchema();
  runSeed();
  installRust();
  checkAgentTooling();

  console.log(`\n  ${styleText("green", "Setup complete!")}\n`);
  console.log(`  Start:  ${styleText("cyan", "pnpm dev:web")}   (→ http://localhost:3000)`);
  console.log(`  Mac:    ${styleText("cyan", "pnpm dev:desktop")} (the web app in the Mac app)`);
  console.log(
    `  Verify: ${styleText("cyan", "pnpm verify")}    (typecheck · lint · format · knip · test)`,
  );
  console.log(
    `  Login:  ${styleText("cyan", "dev@dataembed.local")} / ` +
      `${styleText("cyan", "password123")}  (seeded)`,
  );
  console.log(`  Agents: read ${styleText("cyan", "AGENTS.md")}\n`);
};

try {
  main();
} catch (error: unknown) {
  console.error(error);
  process.exit(1);
}
