import assert from "node:assert/strict";

import { objectSettingsHref, settingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Locator, Page } from "playwright";

import type { Person } from "../mcp-e2e/people";
import { api, join } from "../mcp-e2e/people";
import {
  createScratchDatabase,
  dropScratchDatabase,
  SCRATCH_SCHEMA,
  scratchConnection,
} from "../mcp-e2e/scratch-database";
import { openCommandMenu } from "./command-menu";
import type { Check, Run } from "./harness";
import {
  absent,
  eventually,
  fieldRow,
  gone,
  open,
  reload,
  settled,
  shown,
  toast,
  visit,
} from "./harness";
import { homeObjects, sidebarObjects } from "./layouts";

const SOURCE = "Scratch";
const TLS_REFUSED = "TLS cannot be disabled for data sources in production.";

const inTheCloud = async (dialog: Locator) => {
  const where = dialog.getByRole("group", { name: "Where is the database?" });
  const computer = where.getByRole("radio", { name: /^On a computer/u });
  const cloud = where.getByRole("radio", { name: /^In the cloud/u });

  await eventually(async () => {
    assert.ok(await computer.isChecked(), "a local host is taken for a computer's");
  });

  await cloud.check();

  await eventually(async () => {
    assert.ok(await cloud.isChecked(), "the cloud stays chosen");
  });
};

const fillConnection = async (dialog: Locator) => {
  const connection = scratchConnection();
  await dialog.getByLabel("Name", { exact: true }).fill(SOURCE);
  await dialog.getByLabel("Host", { exact: true }).fill(connection.host);
  await dialog.getByLabel("Port", { exact: true }).fill(String(connection.port));
  await dialog.getByLabel("Database", { exact: true }).fill(connection.database);
  await dialog.getByLabel("User", { exact: true }).fill(connection.username);
  await dialog.getByLabel("Password", { exact: true }).fill(connection.password);
  await dialog.getByLabel("Schemas", { exact: true }).fill(SCRATCH_SCHEMA);
  await inTheCloud(dialog);
};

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
  await inTheCloud(again);
  await again.getByRole("button", { exact: true, name: "Test connection" }).click();
  await shown(again.getByText("Enter the password to test the changed details."));
  await again.getByRole("button", { exact: true, name: "Save" }).click();
  await shown(
    again.getByText("Enter the password to save the changed connection details or access."),
  );
  await page.keyboard.press("Escape");
  await gone(again);
};

const syncedTable = async (page: Page, slug: string) => {
  await page.goto(objectSettingsHref(slug, "accounts"));
  await settled(page);
  await shown(page.getByText("id · int4"));
};

const connectTheSample = async (page: Page, slug: string) => {
  await page.waitForURL(new RegExp(`${settingsHref(slug, "data-sources")}$`, "u"));
  await settled(page);
  await shown(page.getByRole("heading", { exact: true, name: "Data sources" }));
  await page.getByRole("button", { exact: true, name: "Use the sample" }).click();
  await page.waitForURL(new RegExp(`/${slug}/objects/companies$`, "u"));
  await settled(page);
  await shown(page.getByRole("gridcell", { exact: true, name: "Globex" }));
};

const hiddenFrom = async (run: Run, person: Person, slug: string) => {
  const { close, page } = await open(run, person, `/${slug}`);
  assert.deepEqual(await sidebarObjects(page), ["Companies", "Deals"], "the sidebar drops it");
  assert.deepEqual(await homeObjects(page), ["Companies", "Deals"], "and so does home");
  const menu = await openCommandMenu(page);
  const goTo = menu.getByRole("group", { name: "Go to" });
  await shown(goTo.getByRole("option", { exact: true, name: "Companies" }));
  await absent(goTo.getByRole("option", { exact: true, name: "People" }));
  await close();
};

const hideATable = async (run: Run, viewer: Person, page: Page, slug: string) => {
  const people = page.getByRole("switch", { exact: true, name: "Show People in the sidebar" });
  await people.click();
  await eventually(async () => {
    assert.deepEqual(await sidebarObjects(page), ["Companies", "Deals"], "the sidebar drops it");
  });
  await hiddenFrom(run, viewer, slug);
  const source = page.url();
  await page.goto(`/${slug}/objects/people`);
  await settled(page);
  await shown(page.getByRole("heading", { name: "People" }));
  await page.goto(source);
  await settled(page);
  await people.click();
  await eventually(async () => {
    assert.deepEqual(await sidebarObjects(page), ["Companies", "People", "Deals"], "back");
  });
};

export const dataSources: Check = {
  id: 12,
  run: async (run) => {
    const admin = run.member;
    const viewer = run.owner;
    const { workspace } = await api(admin).workspaces.create({ name: "Sources" });
    const { slug } = workspace;
    const { page } = await open(run, admin, `/${slug}`);
    await connectTheSample(page, slug);
    await join(admin, viewer, slug);

    const list = settingsHref(slug, "data-sources");
    await visit(run, page, list);
    const sample = page.getByRole("link").filter({ hasText: "Sales sample" });
    await shown(sample.getByText("Sample", { exact: true }));

    await sample.click();
    await page.waitForURL(new RegExp(`${list}/`, "u"));
    await settled(page);
    await shown(page.getByRole("heading", { name: "Sales sample" }));
    await absent(page.getByRole("button", { exact: true, name: "Edit" }));
    run.visited.add(new URL(page.url()).pathname);
    await hideATable(run, viewer, page, slug);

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
    await shown(fieldRow(page, "Password").getByText("Set (encrypted)"));
    await shown(fieldRow(page, "Encryption").getByText("Off", { exact: true }));
    const source = new URL(page.url()).pathname;
    run.visited.add(source);

    await editConnection(page);
    await reload(page);
    await syncedTable(page, slug);

    const member = await open(run, viewer, source);
    await shown(member.page.getByRole("heading", { name: `${SOURCE} two` }));
    await shown(member.page.getByText("Only workspace admins can edit"));

    for (const label of ["Password", "Encryption", "Host", "User"]) {
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
      await absent(fieldRow(member.page, label));
    }

    await absent(member.page.getByRole("button", { exact: true, name: "Edit" }));
  },
  title: "Data sources",
};
