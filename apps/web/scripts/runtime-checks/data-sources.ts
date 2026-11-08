/** Data sources: the built-in one, and connecting, editing and importing from a Postgres database. */
import assert from "node:assert/strict";

import type { Locator, Page } from "playwright";

import {
  createScratchDatabase,
  dropScratchDatabase,
  SCRATCH_SCHEMA,
  scratchConnection,
} from "../mcp-e2e/scratch-database";
import type { Check } from "./harness";
import { absent, gone, open, ownWorkspace, reload, settled, shown, toast, visit } from "./harness";

const SOURCE = "Scratch";
const TLS_REFUSED = "TLS cannot be disabled for data sources in production.";

const detail = (page: Page, label: string) =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

/** Fills the connect form for the scratch database, with encryption off. */
const fillConnection = async (dialog: Locator) => {
  const connection = scratchConnection();
  await dialog.getByLabel("Name", { exact: true }).fill(SOURCE);
  await dialog.getByLabel("Host", { exact: true }).fill(connection.host);
  await dialog.getByLabel("Port", { exact: true }).fill(String(connection.port));
  await dialog.getByLabel("Database", { exact: true }).fill(connection.database);
  await dialog.getByLabel("User", { exact: true }).fill(connection.username);
  await dialog.getByLabel("Password", { exact: true }).fill(connection.password);
  await dialog.getByLabel("Schemas", { exact: true }).fill(SCRATCH_SCHEMA);
};

/** Editing the source: a name needs no password, a host does. */
const editConnection = async (page: Page) => {
  const edit = page.getByRole("button", { exact: true, name: "Edit" });
  await edit.click();
  const dialog = page.getByRole("dialog", { name: `Edit ${SOURCE}` });
  await dialog.getByLabel("Name", { exact: true }).fill(`${SOURCE} two`);
  await dialog.getByRole("button", { exact: true, name: "Save" }).click();
  await shown(toast(page, "Connection saved"));
  await gone(dialog);
  await shown(page.getByRole("heading", { name: `${SOURCE} two` }));

  await edit.click();
  const again = page.getByRole("dialog", { name: `Edit ${SOURCE} two` });
  await again.getByLabel("Host", { exact: true }).fill("localhost");
  await again.getByRole("button", { exact: true, name: "Test connection" }).click();
  await shown(again.getByText("Enter the password to test the changed details."));
  await again.getByRole("button", { exact: true, name: "Save" }).click();
  await shown(
    again.getByText("Enter the password to save the changed connection details or access."),
  );
  await page.keyboard.press("Escape");
  await gone(again);
};

/** The table picker names source types; what it imports says where each field is stored. */
const importTable = async (page: Page, slug: string) => {
  await page.getByRole("button", { name: /^accounts/u }).click();
  await shown(page.getByRole("cell", { exact: true, name: "int4" }));
  await page.getByRole("checkbox", { name: "Import accounts" }).click();
  await page.getByRole("button", { name: /^Import 1 table/u }).click();
  await shown(toast(page, "Imported 1 table"));
  await settled(page);
  await page.goto(`/${slug}/settings/objects/accounts`);
  await settled(page);
  await shown(page.getByText("id · int4"));
};

export const dataSources: Check = {
  id: 12,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Sources");
    const list = `/${slug}/settings/data-sources`;
    const { page } = await open(run, run.owner, list);
    const builtIn = page.getByRole("link").filter({ hasText: "Workspace database" });
    await shown(builtIn.getByText("Built-in"));

    await builtIn.click();
    await page.waitForURL(new RegExp(`${list}/`, "u"));
    await settled(page);
    await shown(page.getByRole("heading", { name: "Workspace database" }));
    for (const name of ["Edit", "Sync", "Disconnect"]) {
      await absent(page.getByRole("button", { exact: true, name }));
    }
    await absent(page.getByRole("button", { name: /^Import/u }));
    run.visited.add(new URL(page.url()).pathname);

    await visit(run, page, list);
    await page.getByRole("button", { exact: true, name: "Connect PostgreSQL" }).click();
    const dialog = page.getByRole("dialog", { name: "Connect PostgreSQL" });
    const encryption = dialog.getByRole("group", { name: "Encryption (TLS)" });
    assert.equal(await encryption.getByRole("radio").count(), 2, "two encryption choices");
    const verify = encryption.getByRole("radio", { name: /^Verify \(recommended\)/u });
    const off = encryption.getByRole("radio", { name: /^Off/u });
    assert.ok(await verify.isChecked(), "Verify is the default");
    const ca = dialog.getByLabel("CA certificate (optional)");
    await shown(ca);
    await off.check();
    await gone(ca);
    await verify.check();
    await shown(ca);
    await off.check();

    await fillConnection(dialog);
    await dialog.getByRole("button", { exact: true, name: "Test connection" }).click();
    if (run.mode === "production") {
      await shown(dialog.getByText(TLS_REFUSED));
      return;
    }
    await shown(dialog.getByText(/^PostgreSQL 1\d\.\d/u));

    await createScratchDatabase();
    run.atEnd.push(dropScratchDatabase);
    await dialog.getByRole("button", { exact: true, name: "Connect" }).click();
    await page.waitForURL(new RegExp(`${list}/.`, "u"));
    await settled(page);
    await shown(toast(page, `${SOURCE} connected`));
    await shown(detail(page, "Password").getByText("Set (encrypted)"));
    await shown(detail(page, "Encryption").getByText("Off", { exact: true }));
    const source = new URL(page.url()).pathname;
    run.visited.add(source);

    await editConnection(page);
    await reload(page);
    await importTable(page, slug);

    const member = await open(run, run.member, source);
    await shown(member.page.getByRole("heading", { name: `${SOURCE} two` }));
    await shown(member.page.getByText("Only workspace admins can edit"));
    for (const label of ["Password", "Encryption", "Host", "User"]) {
      await absent(detail(member.page, label));
    }
    await absent(member.page.getByRole("button", { exact: true, name: "Edit" }));
  },
  title: "Data sources",
};
