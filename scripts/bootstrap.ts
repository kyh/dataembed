/**
 * `pnpm bootstrap`: a fresh clone to a running local setup. Writes .env when there is none,
 * starts local Supabase (which writes POSTGRES_URL into .env.local), pushes the schema, seeds the
 * dev user and installs the Mac app's Rust toolchain. Safe to re-run: each step leaves what is
 * already there.
 */
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const DRY_RUN = process.argv.includes("--dry-run");

const DIM = "\u001B[2m";
const CYAN = "\u001B[36m";
const GREEN = "\u001B[32m";
const RESET = "\u001B[0m";

const exec = (cmd: string) => {
  if (DRY_RUN) {
    console.log(`  [dry-run] exec: ${cmd}`);
    return;
  }
  execSync(cmd, { cwd: ROOT_DIR, stdio: "inherit" });
};

const commandExists = (cmd: string): boolean => {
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
      `\n  ${DIM}✗ Local Supabase didn't start.${RESET} Its native runtime needs macOS 14+ on ` +
        "Apple silicon or Linux (glibc 2.35+). Elsewhere, run your own Postgres (15+) and set " +
        "POSTGRES_URL in .env.local, then `pnpm db:push && pnpm db:seed`.",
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
      `\n  ${DIM}✗ Seeding failed.${RESET} If the local database has a leftover or conflicting ` +
        "schema, run `pnpm db:reset` to rebuild it, then re-run `pnpm bootstrap`.",
    );
    throw error;
  }
  console.log("  ✓ Seeded the dev user and their workspace");
};

// Not fatal: the web app runs without Rust; only `pnpm verify` and `pnpm build` need it.
const installRust = () => {
  console.log("\nRust (the Mac app, which `pnpm verify` and `pnpm build` compile)...");
  if (!commandExists("rustup")) {
    console.log(
      `  ${DIM}○ rustup not found${RESET} (apps/desktop/rust-toolchain.toml pins the toolchain, ` +
        "and only rustup reads it)",
    );
    console.log("    Install: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh");
    return;
  }
  try {
    exec("pnpm -F @repo/desktop exec rustup toolchain install");
  } catch {
    console.log(
      `  ${DIM}✗ The pinned toolchain didn't install.${RESET} Run \`rustup toolchain install\` ` +
        "in apps/desktop before `pnpm verify`.",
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
    `  ${DIM}○ agent-browser not found${RESET} (optional: drives the web app end-to-end)`,
  );
  console.log("    Install: npm i -g agent-browser && agent-browser install");
};

const main = () => {
  console.log("\n  Setting up dataembed\n");
  console.log("Configuring environment...");
  // .env first: `pnpm db:start` then writes POSTGRES_URL into .env.local, which wins over it.
  createEnv();
  startPostgres();
  pushSchema();
  runSeed();
  installRust();
  checkAgentTooling();

  console.log(`\n  ${GREEN}Setup complete!${RESET}\n`);
  console.log(`  Start:  ${CYAN}pnpm dev:web${RESET}   (→ http://localhost:3000)`);
  console.log(`  Mac:    ${CYAN}pnpm dev:desktop${RESET} (the web app in the Mac app)`);
  console.log(`  Verify: ${CYAN}pnpm verify${RESET}    (typecheck · lint · format · knip · test)`);
  console.log(
    `  Login:  ${CYAN}dev@dataembed.local${RESET} / ${CYAN}password123${RESET}  (seeded)`,
  );
  console.log(`  Agents: read ${CYAN}AGENTS.md${RESET}\n`);
};

try {
  main();
} catch (error: unknown) {
  console.error(error);
  process.exit(1);
}
