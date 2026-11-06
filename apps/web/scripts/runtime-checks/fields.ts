/** The field editor: what each kind of field shows and edits, in the grid and on the record page. */
import assert from "node:assert/strict";

import type { Locator, Page } from "playwright";
import { z } from "zod";

import type { Person } from "../mcp-e2e/people";
import { rpcOk } from "../mcp-e2e/people";
import type { Check } from "./harness";
import {
  DESKTOP,
  gone,
  gridRowId,
  open,
  ownWorkspace,
  reload,
  settled,
  shown,
  toast,
  visit,
} from "./harness";

const EVERY_COLUMN = { height: 800, width: 3200 };

const objectOf = z.object({
  attributes: z.array(z.object({ id: z.string(), label: z.string() })),
  object: z.object({ id: z.string() }),
});

export const objectBySlug = (person: Person, slug: string, object: string) =>
  rpcOk(person, "objects/get", { object }, objectOf, slug);

/** Starts a new field of `type` on the object settings page, named `name`. */
const startField = async (page: Page, type: string, name: string) => {
  await page.getByRole("button", { exact: true, name: "Add field" }).click();
  await page.getByRole("button", { name: new RegExp(`^${type} `, "u") }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
};

const createField = async (page: Page, name: string) => {
  await page.getByRole("button", { exact: true, name: "Create field" }).click();
  await shown(page.getByRole("button", { exact: true, name: `Delete ${name}` }));
};

const fieldRow = (page: Page, label: string): Locator =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

/** Adds an AI field on the object settings page. */
export const addAiField = async (page: Page, name: string) => {
  await startField(page, "AI", name);
  await page.getByLabel("Prompt", { exact: true }).fill("What does {{name}} sell?");
  await createField(page, name);
};

/** Sets an AI field's value by hand on the record page: its Cell, plus "Edit value". */
export const setAiValue = async (page: Page, label: string, value: string) => {
  const field = fieldRow(page, label);
  await shown(field);
  await field.getByRole("button", { exact: true, name: "Edit value" }).click();
  await page.getByRole("textbox").last().fill(value);
  await page.getByRole("button", { exact: true, name: "Save" }).click();
  await shown(field.getByText(value));
};

export const fieldEditor: Check = {
  id: 7,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Fields");
    const settings = `/${slug}/settings/objects/companies`;
    const { close, page } = await open(run, run.owner, settings);

    await startField(page, "Currency", "Revenue");
    await page.getByLabel("Currency", { exact: true }).fill("EUR");
    await createField(page, "Revenue");

    await startField(page, "Select", "Tier");
    await page.getByRole("button", { name: "Add option" }).click();
    await page.getByPlaceholder("Option name").last().fill("Gold");
    await page.getByRole("button", { name: "Add option" }).click();
    await page.getByPlaceholder("Option name").last().fill("Silver");
    await createField(page, "Tier");

    await addAiField(page, "Summary");

    await startField(page, "Reference", "Parent");
    await page.getByRole("combobox", { name: "Links to" }).click();
    await page.getByRole("option", { name: "Companies" }).click();
    await createField(page, "Parent");

    const company = await objectBySlug(run.owner, slug, "companies");
    await rpcOk(
      run.owner,
      "attributes/create",
      { config: {}, label: "Notes", object: company.object.id, type: "json" },
      z.object({}),
      slug,
    );
    const { attributes } = await objectBySlug(run.owner, slug, "companies");
    const idOf = (label: string) => {
      const attribute = attributes.find((candidate) => candidate.label === label);
      assert.ok(attribute, `${label} exists`);
      return attribute.id;
    };

    // The grid renders only the columns near the viewport.
    await page.setViewportSize(EVERY_COLUMN);
    await visit(run, page, `/${slug}/objects/companies`);
    const globex = await gridRowId(page, "Globex");
    const cellOf = (label: string) =>
      page.locator(`[role="gridcell"][data-row-id="${globex}"][data-column-id="${idOf(label)}"]`);
    const revenue = cellOf("Revenue");
    await revenue.click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("1200");
    await page.keyboard.press("Enter");
    await shown(revenue.getByText("€"));

    const tier = cellOf("Tier");
    await tier.click();
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: "Gold" }).click();
    await shown(tier.getByText("Gold"));

    const notes = cellOf("Notes");
    await notes.click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("{not json");
    await page.keyboard.press("Control+Enter");
    await shown(toast(page, "Notes takes JSON"));

    const parent = cellOf("Parent");
    await parent.click();
    await page.keyboard.press("Enter");
    const picker = page.getByPlaceholder("Search companies…");
    await shown(picker);
    await page.keyboard.press("Escape");
    await gone(picker);

    await settled(page);
    await reload(page);
    await shown(revenue.getByText("€"));
    await shown(tier.getByText("Gold"));

    await page.setViewportSize(DESKTOP);
    await visit(run, page, `/${slug}/objects/companies/${globex}`);
    await setAiValue(page, "Summary", "Everything");

    const reference = fieldRow(page, "Parent");
    await reference.getByRole("button", { exact: true, name: "Link a company" }).click();
    await page.getByPlaceholder("Search companies…").fill("Acme");
    await page.getByRole("option", { name: "Acme" }).click();
    await shown(reference.getByRole("link", { name: "Acme" }));
    await reference.getByRole("button", { exact: true, name: "Change" }).click();
    await page.getByRole("option", { name: "Clear" }).click();
    await shown(reference.getByRole("button", { exact: true, name: "Link a company" }));
    await close();
  },
  title: "Field editor",
};
