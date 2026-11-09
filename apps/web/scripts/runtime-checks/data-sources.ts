/**
 * Data sources: a workspace without any opening where it gets one, the sample and hiding its
 * tables, and connecting and editing a Postgres database, whose tables it reads.
 */
import assert from "node:assert/strict";

import type { Locator, Page } from "playwright";

import {
  createScratchDatabase,
  dropScratchDatabase,
  SCRATCH_SCHEMA,
  scratchConnection,
} from "../mcp-e2e/scratch-database";
import type { Person } from "../mcp-e2e/people";
import { rpcOk } from "../mcp-e2e/people";
import { membershipOf } from "../mcp-e2e/shapes";
import type { Check, Run } from "./harness";
import {
  absent,
  eventually,
  gone,
  join,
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

/** Each table became an object as it connected; its fields say where each is stored. */
const syncedTable = async (page: Page, slug: string) => {
  await page.goto(`/${slug}/settings/objects/accounts`);
  await settled(page);
  await shown(page.getByText("id · int4"));
};

/** A new workspace's home sends its owner to connect data; the sample's first table opens. */
const connectTheSample = async (page: Page, slug: string) => {
  // The redirect can come once the home has streamed, as a load of its own: settled again, so the
  // click lands on a hydrated button.
  await page.waitForURL(new RegExp(`/${slug}/connect$`, "u"));
  await settled(page);
  await shown(page.getByRole("heading", { name: "Where do your records live?" }));
  await page.getByRole("button", { exact: true, name: "Use the sample" }).click();
  await page.waitForURL(new RegExp(`/${slug}/objects/companies$`, "u"));
  await settled(page);
  await shown(page.getByRole("gridcell", { exact: true, name: "Globex" }));
};

/** What everyone in the workspace sees of a hidden table: not in the sidebar, home or ⌘K. */
const hiddenFrom = async (run: Run, person: Person, slug: string) => {
  const { close, page } = await open(run, person, `/${slug}`);
  assert.deepEqual(await sidebarObjects(page), ["Companies", "Deals"], "the sidebar drops it");
  assert.deepEqual(await homeObjects(page), ["Companies", "Deals"], "and so does home");
  await page.keyboard.press("Meta+K");
  const goTo = page
    .getByRole("dialog", { name: "Command menu" })
    .getByRole("group", { name: "Go to" });
  await shown(goTo.getByRole("option", { exact: true, name: "Companies" }));
  await absent(goTo.getByRole("option", { exact: true, name: "People" }));
  await close();
};

/**
 * Switching a table off leaves it out of the sidebar, home and ⌘K, for everyone; its records stay
 * open.
 */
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
    // The member makes this one: by now the owner has made the 10 samples an hour allows.
    const admin = run.member;
    const viewer = run.owner;
    const { workspace } = await rpcOk(admin, "workspace/create", { name: "Sources" }, membershipOf);
    const { slug } = workspace;
    const { page } = await open(run, admin, `/${slug}`);
    await connectTheSample(page, slug);
    await join(admin, viewer, slug);

    const list = `/${slug}/settings/data-sources`;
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
    await shown(detail(page, "Password").getByText("Set (encrypted)"));
    await shown(detail(page, "Encryption").getByText("Off", { exact: true }));
    const source = new URL(page.url()).pathname;
    run.visited.add(source);

    await editConnection(page);
    await reload(page);
    await syncedTable(page, slug);

    const member = await open(run, viewer, source);
    await shown(member.page.getByRole("heading", { name: `${SOURCE} two` }));
    await shown(member.page.getByText("Only workspace admins can edit"));
    for (const label of ["Password", "Encryption", "Host", "User"]) {
      await absent(detail(member.page, label));
    }
    await absent(member.page.getByRole("button", { exact: true, name: "Edit" }));
  },
  title: "Data sources",
};
