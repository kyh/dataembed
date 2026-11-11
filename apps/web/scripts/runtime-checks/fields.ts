// Includes values only a real browser reaches: a part-typed input, a stale menu, a time zone.
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { JsonObject } from "@repo/contract/crm/value-schema";
import { objectSettingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Locator, Page } from "playwright";
import { z } from "zod";

import type { Person } from "../mcp-e2e/people";
import { rpcOk } from "../mcp-e2e/people";
import {
  createScratchDatabase,
  dropScratchDatabase,
  SCRATCH_SCHEMA,
  scratchConnection,
} from "../mcp-e2e/scratch-database";
import type { Check, Run } from "./harness";
import {
  changeSample,
  DESKTOP,
  eventually,
  gone,
  gridRowId,
  open,
  ownWorkspace,
  reload,
  shown,
  toast,
  visit,
} from "./harness";

const CLIPBOARD = ["clipboard-read", "clipboard-write"];
const EVERY_COLUMN = { height: 800, width: 3200 };
/** What leaving a field gets to save before a check reads what is stored. */
const LEFT_MS = 400;

const objectOf = z.object({
  attributes: z.array(z.object({ id: z.string(), label: z.string(), slug: z.string() })),
  object: z.object({ id: z.string() }),
});

const recordValuesOf = z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) });
const rowsOf = z.object({ rows: z.array(recordValuesOf) });
const recordOf = z.object({ record: recordValuesOf });

const objectBySlug = (person: Person, slug: string, object: string) =>
  rpcOk(person, "objects/get", { object }, objectOf, slug);

const fieldRow = (page: Page, label: string): Locator =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

/** Why a record field holds what it can't save, under it. */
const refusal = (page: Page, label: string, reason: string) =>
  fieldRow(page, label).getByRole("alert").getByText(reason, { exact: true });

const revert = (page: Page, label: string) =>
  fieldRow(page, label).getByRole("button", { exact: true, name: "Revert" });

const isFocused = (input: Locator) =>
  input.evaluate((element) => element === document.activeElement);

const leaveInput = async (page: Page) => {
  await page.getByRole("heading").first().click();
  await setTimeout(LEFT_MS, 0);
};

const addFieldFromGrid = async (page: Page) => {
  await page.getByRole("button", { exact: true, name: "Add field" }).click();
  const sheet = page.getByRole("dialog", { name: "New field" });
  await sheet.getByLabel("Name", { exact: true }).fill("Employee count");
  await eventually(async () => {
    const column = await sheet.getByLabel("Column", { exact: true }).inputValue();
    assert.equal(column, "employee_count", "the column is named from the field");
  });
  await sheet.getByRole("combobox", { name: "Type" }).click();
  await page.getByRole("option", { exact: true, name: "Number" }).click();
  await shown(sheet.getByText(/ADD COLUMN "employee_count" \w+/u));
  await sheet.getByRole("button", { exact: true, name: "Add column" }).click();
  await shown(toast(page, "Employee count added to Companies"));
  await gone(sheet);
  await shown(page.getByRole("columnheader", { name: /^Employee count/u }));
  await reload(page);
  await shown(page.getByRole("columnheader", { name: /^Employee count/u }));
};

export const fieldEditor: Check = {
  id: 7,
  run: async (run) => {
    const workspace = await ownWorkspace(run, "Fields");
    const { slug } = workspace;
    await changeSample(
      run.owner,
      workspace,
      "ALTER TABLE companies ADD COLUMN revenue numeric, ADD COLUMN tier text CHECK (tier IN ('Gold', 'Silver')), ADD COLUMN parent uuid REFERENCES companies (id), ADD COLUMN notes jsonb",
    );
    const settings = objectSettingsHref(slug, "companies");
    const { close, page } = await open(run, run.owner, settings);

    await page.getByRole("button", { exact: true, name: "Edit Revenue" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit Revenue" });
    await sheet.getByLabel("Currency", { exact: true }).fill("EUR");
    await sheet.getByRole("button", { exact: true, name: "Save" }).click();
    await gone(sheet);
    await shown(toast(page, "Revenue saved").getByRole("button", { exact: true, name: "Undo" }));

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
    await page.keyboard.type("12x");
    await page.keyboard.press("Enter");
    await shown(
      toast(page, "Revenue: enter an amount like 12000 or 99.95, without a currency sign"),
    );
    await revenue.locator("input").fill("1200");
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

    await reload(page);
    await shown(revenue.getByText("€"));
    await shown(tier.getByText("Gold"));
    await addFieldFromGrid(page);

    await page.setViewportSize(DESKTOP);
    await visit(run, page, `/${slug}/objects/companies/${globex}`);

    const storedRevenue = async () => {
      const { record } = await rpcOk(
        run.owner,
        "records/get",
        { object: "companies", recordId: globex },
        recordOf,
        slug,
      );
      return record.values[idOf("Revenue")];
    };
    const savedRevenue = await storedRevenue();
    const revenueInput = page.getByLabel("Revenue", { exact: true });
    await revenueInput.fill("12 apples");
    await leaveInput(page);
    assert.equal(await revenueInput.getAttribute("aria-invalid"), "true");
    await shown(
      refusal(
        page,
        "Revenue",
        "Revenue: enter an amount like 12000 or 99.95, without a currency sign",
      ),
    );
    assert.deepEqual(
      await storedRevenue(),
      savedRevenue,
      "text that isn't an amount saves nothing",
    );
    await revert(page, "Revenue").click();
    assert.equal(await revenueInput.inputValue(), "1200", "Revert shows the amount to edit");
    await leaveInput(page);
    assert.equal(await revenueInput.inputValue(), "€1,200.00", "and formats it once left");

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

const fieldWorkspace = async (run: Run, name: string) => {
  const person = run.member;
  const workspace = await ownWorkspace(run, name, person);
  const { slug } = workspace;
  const call = <T>(procedure: string, input: JsonObject, output: z.ZodType<T>) =>
    rpcOk(person, procedure, input, output, slug);
  const sample = (sql: string) => changeSample(person, workspace, sql);
  /** Adds a column (`definition`, as ADD COLUMN takes it) to a table; returns its field's id. */
  const addField = async (table: string, definition: string) => {
    await sample(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
    const [column = ""] = definition.split(" ");
    const { attributes } = await call("objects/get", { object: table }, objectOf);
    const field = attributes.find((attribute) => attribute.slug === column);
    assert.ok(field, `${table}.${column} is a field`);
    return field.id;
  };
  const rowsIn = async (object: string) => {
    const { rows } = await call("records/list", { object }, rowsOf);
    return rows;
  };
  return { addField, call, person, rowsIn, sample, slug };
};

/** Whether an input holds what it can't read as a value: its own value then reads as empty. */
const isPartTyped = (input: Locator) =>
  input.evaluate((element) => element instanceof HTMLInputElement && element.validity.badInput);

const option = (value: string) => ({ color: "blue", label: value.toUpperCase(), value });

const UNFINISHED_DATE = "Close date: finish the date or clear it";

export const partTypedDate: Check = {
  id: 20,
  run: async (run) => {
    const { addField, call, person, rowsIn, slug } = await fieldWorkspace(run, "Dates");
    const closeDate = await addField("companies", "close_date date");
    const metAt = await addField("companies", "met_at timestamptz");
    const [company] = await rowsIn("companies");
    assert.ok(company, "the sample's companies");
    const recordId = company.id;
    await call(
      "records/update",
      {
        object: "companies",
        recordId,
        values: { [closeDate]: "2025-01-31", [metAt]: "2025-01-31T09:30:00.000Z" },
      },
      z.unknown(),
    );
    const stored = async (attribute: string) => {
      const { record } = await call("records/get", { object: "companies", recordId }, recordOf);
      return record.values[attribute] ?? null;
    };
    const { page } = await open(run, person, `/${slug}/objects/companies/${recordId}`);

    const date = page.getByLabel("Close date", { exact: true });
    await date.focus();
    await page.keyboard.press("Backspace");
    assert.equal(await isPartTyped(date), true, "one Backspace leaves a part-typed date");
    assert.equal(await date.inputValue(), "", "which reads as empty");
    await leaveInput(page);
    assert.equal(await isPartTyped(date), true, "leaving it keeps what was typed");
    assert.equal(await date.getAttribute("aria-invalid"), "true");
    await shown(refusal(page, "Close date", UNFINISHED_DATE));
    assert.equal(await stored(closeDate), "2025-01-31", "and the saved date");
    await revert(page, "Close date").click();
    assert.equal(await date.inputValue(), "2025-01-31", "Revert shows the date again");
    assert.equal(await isPartTyped(date), false);
    await reload(page);
    assert.equal(await date.inputValue(), "2025-01-31", "the date survives a reload");

    await date.focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await setTimeout(LEFT_MS, 0);
    assert.equal(await isFocused(date), true, "Enter on a part-typed date stays in it");
    await shown(refusal(page, "Close date", UNFINISHED_DATE));
    assert.equal(await stored(closeDate), "2025-01-31", "and keeps the saved date");
    await page.keyboard.press("Escape");
    assert.equal(await date.inputValue(), "2025-01-31", "Escape shows the date again");
    assert.equal(await isFocused(date), true, "and stays in the field");
    await page.keyboard.press("Escape");
    assert.equal(await isFocused(date), false, "a second Escape leaves it");

    const stamp = page.getByLabel("Met at", { exact: true });
    const savedStamp = await stored(metAt);
    const shownStamp = await stamp.inputValue();
    await stamp.focus();
    await page.keyboard.press("Backspace");
    assert.equal(await isPartTyped(stamp), true, "a timestamp is left part-typed too");
    await leaveInput(page);
    await shown(refusal(page, "Met at", "Met at: finish the date or clear it"));
    assert.equal(await stored(metAt), savedStamp, "leaving it keeps the saved time");
    await revert(page, "Met at").click();
    assert.equal(await stamp.inputValue(), shownStamp, "Revert shows it again");

    await date.focus();
    await page.keyboard.press("Backspace");
    await leaveInput(page);
    await shown(refusal(page, "Close date", UNFINISHED_DATE));
    await date.focus();
    for (const key of ["Backspace", "Tab", "Backspace", "Tab", "Backspace"]) {
      await page.keyboard.press(key);
    }
    assert.equal(await isPartTyped(date), false, "every part cleared isn't part-typed");
    await leaveInput(page);
    await eventually(async () => {
      assert.equal(await stored(closeDate), null, "a full clear clears, flagged or not");
    });

    await date.focus();
    await page.keyboard.press("1");
    assert.equal(await isPartTyped(date), true, "a part-typed date on an empty field");
    await leaveInput(page);
    assert.equal(await stored(closeDate), null, "saves nothing");
    assert.equal(await isPartTyped(date), true, "and keeps what was typed");
    await shown(refusal(page, "Close date", UNFINISHED_DATE));
    await revert(page, "Close date").click();
    assert.equal(await isPartTyped(date), false, "Revert empties it");

    await date.focus();
    await page.keyboard.type("03152026");
    await leaveInput(page);
    await eventually(async () => {
      assert.equal(await stored(closeDate), "2026-03-15", "a date typed in full saves");
    });
  },
  title: "A date left part-typed",
};

export const multiSelectWithRemovedOption: Check = {
  id: 21,
  run: async (run) => {
    const { addField, call, person, rowsIn, sample, slug } = await fieldWorkspace(
      run,
      "Multi-select",
    );
    const tags = await addField("companies", "tags text[]");
    await call(
      "attributes/update",
      { attribute: tags, config: { options: ["a", "b"].map(option) }, object: "companies" },
      z.unknown(),
    );
    const [first, second, third] = await rowsIn("companies");
    assert.ok(first && second && third, "the sample's first three companies");
    // Rows written in the database itself hold a value the options lack.
    await sample(
      `UPDATE companies SET tags = CASE WHEN id = '${third.id}' THEN '{c}'::text[] ELSE '{a,c}'::text[] END WHERE id IN ('${first.id}', '${second.id}', '${third.id}')`,
    );
    const stored = async (recordId: string) => {
      const { record } = await call("records/get", { object: "companies", recordId }, recordOf);
      return record.values[tags];
    };

    const { page } = await open(run, person, `/${slug}/objects/companies/${first.id}`);
    const openTags = () => fieldRow(page, "Tags").getByRole("button").first().click();
    const pick = (name: string) =>
      page.getByRole("menuitemcheckbox", { exact: true, name }).click();
    await openTags();
    await eventually(async () => {
      assert.deepEqual(
        await page.getByRole("menuitemcheckbox").allTextContents(),
        ["A", "B", "c"],
        "the menu lists the removed value",
      );
    });
    await pick("B");
    await page.keyboard.press("Escape");
    await eventually(async () => {
      assert.deepEqual(await stored(first.id), ["a", "b"], "ticking b drops what no longer fits");
    });

    await visit(run, page, `/${slug}/objects/companies/${second.id}`);
    await openTags();
    await pick("c");
    await page.keyboard.press("Escape");
    await eventually(async () => {
      assert.deepEqual(await stored(second.id), ["a"], "the removed value can be unticked");
    });

    await visit(run, page, `/${slug}/objects/companies/${third.id}`);
    await openTags();
    await page.keyboard.press("Escape");
    await setTimeout(LEFT_MS, 0);
    assert.deepEqual(await stored(third.id), ["c"], "opening and closing saves nothing");
  },
  title: "A multi-select with a removed option",
};

export const relatedInViewersZone: Check = {
  id: 22,
  run: async (run) => {
    const { addField, call, person, rowsIn, slug } = await fieldWorkspace(run, "Related zone");
    const people = await call("objects/get", { object: "people" }, objectOf);
    const metOn = await addField("people", "met_on timestamptz");
    const company = people.attributes.find((attribute) => attribute.slug === "company");
    assert.ok(company, "people link to companies");
    // A related table shows an object's first fields.
    for (const attribute of people.attributes) {
      if (["email", "job_title", "linkedin", "phone", "title"].includes(attribute.slug)) {
        await call(
          "attributes/update",
          { attribute: attribute.id, isHidden: true, object: people.object.id },
          z.unknown(),
        );
      }
    }
    const linked = await rowsIn("people");
    const contact = linked.find((row) => row.values[company.id]);
    assert.ok(contact, "a person with a company");
    const companyId = z.string().parse(contact.values[company.id]);
    await call(
      "records/update",
      {
        object: "people",
        recordId: contact.id,
        values: { [metOn]: "2026-10-25T15:04:00.000Z" },
      },
      z.unknown(),
    );

    const { page } = await open(run, person, `/${slug}/objects/companies/${companyId}`, DESKTOP, {
      timezoneId: "Asia/Tokyo",
    });
    await eventually(async () => {
      // The aside is too narrow to show these columns, which stay in the page.
      const cells = await page.locator("td").allTextContents();
      assert.ok(
        cells.some((text) => text.startsWith("10/26/2026") && text.includes("12:04")),
        `the time reads in the viewer's zone: ${cells.join(" | ")}`,
      );
    });
  },
  title: "Related records in the viewer's zone",
};

/** 2^53 + 1: the first whole number a double can't hold, so it reads as 9007199254740992. */
const UNSAFE_INTEGER = "9007199254740993";
/** The reader's number, whose 16 digits an editor's text reads back as decimal text. */
const SAFE_16_DIGITS = 1_234_567_890_123_456;
/** A double of 16 digits, as a float column or an added field holds it: never text. */
const LONG_DOUBLE = 123_456_789.1234567;
const GRID_WRITE = "/api/orpc/records/updateMany";

const gridCell = (page: Page, recordId: string, attribute: string) =>
  page.locator(`[role="gridcell"][data-row-id="${recordId}"][data-column-id="${attribute}"]`);

const gridWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(GRID_WRITE)) {
      writes.push(request.url());
    }
  });
  return writes;
};

const pasteOverItself = async (page: Page, first: Locator, last: Locator) => {
  await first.click();
  await last.click({ modifiers: ["Shift"] });
  await page.keyboard.press("ControlOrMeta+c");
  await shown(toast(page, / copied$/u));
  await page.keyboard.press("ControlOrMeta+v");
  await shown(toast(page, / pasted$/u));
  await setTimeout(LEFT_MS, 0);
};

/** Cuts one cell, which stays marked until a paste, copy, clear or Escape. */
const cutCell = async (page: Page, cell: Locator) => {
  await cell.click();
  await page.keyboard.press("ControlOrMeta+x");
  await shown(toast(page, / cut: paste to move, Esc to cancel$/u));
  await shown(page.locator("[data-cut]"));
};

/** `next dev` only: production refuses TLS Off, the one way to a local Postgres. */
const connectedNumbers = async (
  run: Run,
  { call, person, slug }: Awaited<ReturnType<typeof fieldWorkspace>>,
) => {
  await createScratchDatabase();
  if (!run.atEnd.includes(dropScratchDatabase)) {
    run.atEnd.push(dropScratchDatabase);
  }
  await call(
    "dataSources/create",
    {
      accessMode: "read_write",
      connection: scratchConnection(),
      name: "Measures",
      schemas: [SCRATCH_SCHEMA],
    },
    z.unknown(),
  );
  const object = "measures";
  const { attributes } = await call("objects/get", { object }, objectOf);
  const column = (name: string) => {
    const attribute = attributes.find(({ slug: field }) => field === name);
    assert.ok(attribute, `${name} is a field`);
    return attribute.id;
  };
  const [count, ratio, amount] = [column("count"), column("ratio"), column("amount")];
  const [long, tiny, noisy] = ["1", "2", "3"];

  const { context, page } = await open(run, person, `/${slug}/objects/${object}`, EVERY_COLUMN);
  await context.grantPermissions(CLIPBOARD);
  const shows = (recordId: string, attribute: string, text: string) =>
    shown(gridCell(page, recordId, attribute).getByText(text, { exact: true }));
  await shows(long, count, "1,234,567,890,123,456");
  await shows(tiny, count, "9,007,199,254,740,993");
  await shows(long, ratio, "123,456,789.1234567");
  await shows(tiny, ratio, "0.00000012345678901234566");
  await shows(noisy, ratio, "0.30000000000000004");
  await shows(long, amount, "$1,234,567,890.123456");

  const writes = gridWrites(page);
  await pasteOverItself(page, gridCell(page, long, count), gridCell(page, long, amount));
  await pasteOverItself(page, gridCell(page, noisy, ratio), gridCell(page, noisy, ratio));
  assert.deepEqual(writes, [], "a value pasted over itself writes nothing");
};

export const exactNumbers: Check = {
  id: 23,
  run: async (run) => {
    const workspace = await fieldWorkspace(run, "Numbers");
    const { addField, call, person, rowsIn, sample, slug } = workspace;
    const shares = await addField("companies", "shares numeric");
    const units = await addField("companies", "units numeric");
    const rate = await addField("companies", "rate numeric");
    const score = await addField("companies", "score numeric");
    const founded = await addField("companies", "founded date");
    // The sample's money column, as wide as the digits need.
    await sample("ALTER TABLE companies ALTER COLUMN annual_revenue TYPE numeric");
    const { attribute: worthField } = await call(
      "attributes/update",
      { attribute: "annual_revenue", label: "Worth", object: "companies" },
      z.object({ attribute: z.object({ id: z.string(), type: z.literal("currency") }) }),
    );
    const worth = worthField.id;
    const [company] = await rowsIn("companies");
    assert.ok(company, "the sample's companies");
    const recordId = company.id;
    await call(
      "records/update",
      {
        object: "companies",
        recordId,
        values: {
          [founded]: "2026-01-31",
          [rate]: "-0.1234567890123456789",
          [score]: LONG_DOUBLE,
          [shares]: UNSAFE_INTEGER,
          [units]: SAFE_16_DIGITS,
          [worth]: "9007199254740993.129",
        },
      },
      z.unknown(),
    );
    const stored = async (attribute: string) => {
      const { record } = await call("records/get", { object: "companies", recordId }, recordOf);
      return record.values[attribute] ?? null;
    };

    const { context, page } = await open(run, person, `/${slug}/objects/companies`, EVERY_COLUMN);
    await context.grantPermissions(CLIPBOARD);
    const cellOf = (attribute: string) => gridCell(page, recordId, attribute);
    await shown(cellOf(shares).getByText("9,007,199,254,740,993", { exact: true }));
    await shown(cellOf(rate).getByText("-0.1234567890123456789", { exact: true }));
    await shown(cellOf(worth).getByText("$9,007,199,254,740,993.129", { exact: true }));
    await shown(cellOf(score).getByText("123,456,789.1234567", { exact: true }));
    await shown(cellOf(founded).getByText("1/31/2026", { exact: true }));

    const writes = gridWrites(page);
    const closeUnchanged = async (attribute: string, digits: string) => {
      await cellOf(attribute).click();
      await page.keyboard.press("Enter");
      const editor = cellOf(attribute).getByRole("textbox");
      assert.equal(await editor.inputValue(), digits, "the editor opens on the digits");
      await page.keyboard.press("Enter");
      await gone(editor);
    };
    await closeUnchanged(shares, UNSAFE_INTEGER);
    await closeUnchanged(units, String(SAFE_16_DIGITS));
    await setTimeout(LEFT_MS, 0);
    assert.deepEqual(writes, [], "an editor closed unchanged writes nothing");
    await pasteOverItself(page, cellOf(units), cellOf(units));
    assert.deepEqual(writes, [], "a value pasted over itself writes nothing");
    await cellOf(units).click();
    // The header cell, not the checkbox: the invisible hitbox label covers the checkbox.
    await page
      .getByRole("columnheader")
      .filter({ has: page.getByRole("checkbox", { name: "Select all loaded rows" }) })
      .click();
    await page.keyboard.press("Backspace");
    await setTimeout(LEFT_MS, 0);
    assert.deepEqual(writes, [], "Backspace on the header clears no cell");
    await page.keyboard.press("Escape");

    await cellOf(shares).click();
    await page.keyboard.press("Enter");
    await page.keyboard.type("9007199254740995");
    await page.keyboard.press("Enter");
    await shown(cellOf(shares).getByText("9,007,199,254,740,995", { exact: true }));
    await eventually(async () => {
      assert.equal(await stored(shares), "9007199254740995", "a typed number keeps its digits");
    });

    await reload(page);
    await shown(cellOf(shares).getByText("9,007,199,254,740,995", { exact: true }));

    await page.setViewportSize(DESKTOP);
    await visit(run, page, `/${slug}/objects/companies/${recordId}`);
    const field = page.getByLabel("Shares", { exact: true });
    await shown(field);
    assert.equal(await field.inputValue(), "9,007,199,254,740,995", "formatted when unfocused");
    await field.focus();
    assert.equal(await field.inputValue(), "9007199254740995", "as typed when focused");
    await leaveInput(page);
    assert.equal(await field.inputValue(), "9,007,199,254,740,995", "formatted again");
    assert.equal(
      await page.getByLabel("Rate", { exact: true }).inputValue(),
      "-0.1234567890123456789",
    );
    assert.equal(
      await page.getByLabel("Worth", { exact: true }).inputValue(),
      "$9,007,199,254,740,993.129",
    );
    assert.equal(
      await page.getByLabel("Score", { exact: true }).inputValue(),
      "123,456,789.1234567",
    );
    assert.equal(await page.getByLabel("Founded", { exact: true }).inputValue(), "2026-01-31");

    const german = await open(run, person, `/${slug}/objects/companies/${recordId}`, DESKTOP, {
      locale: "de-DE",
    });
    await eventually(async () => {
      assert.equal(
        await german.page.getByLabel("Shares", { exact: true }).inputValue(),
        "9.007.199.254.740.995",
        "grouped as the viewer's locale does",
      );
    });
    assert.equal(
      await german.page.getByLabel("Rate", { exact: true }).inputValue(),
      "-0,1234567890123456789",
    );
    assert.equal(
      await german.page.getByLabel("Score", { exact: true }).inputValue(),
      "123.456.789,1234567",
    );
    await german.page.setViewportSize(EVERY_COLUMN);
    await visit(run, german.page, `/${slug}/objects/companies`);
    await shown(
      gridCell(german.page, recordId, score).getByText("123.456.789,1234567", { exact: true }),
    );
    await shown(gridCell(german.page, recordId, founded).getByText("31.1.2026", { exact: true }));
    await shown(
      gridCell(german.page, recordId, worth).getByText("9.007.199.254.740.993,129 $", {
        exact: true,
      }),
    );

    await page.setViewportSize(EVERY_COLUMN);
    await visit(run, page, `/${slug}/objects/companies`);
    const unitDigits = await stored(units);
    const scoreDigits = await stored(score);
    await cutCell(page, cellOf(units));
    await cellOf(score).click();
    await page.keyboard.press("ControlOrMeta+v");
    await shown(toast(page, / moved$/u));
    await eventually(async () => {
      assert.deepEqual(await stored(score), unitDigits, "a cut pasted elsewhere moves its digits");
      assert.equal(await stored(units), null, "and empties where it came from");
    });
    await page.keyboard.press("ControlOrMeta+z");
    await shown(toast(page, "Undone"));
    await eventually(async () => {
      assert.deepEqual(await stored(score), scoreDigits, "Ctrl+Z undoes the move in the database");
      assert.deepEqual(await stored(units), unitDigits, "both of its cells");
    });
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await shown(toast(page, "Redone"));
    await eventually(async () => {
      assert.deepEqual(await stored(score), unitDigits, "and Ctrl+Shift+Z redoes it");
      assert.equal(await stored(units), null);
    });
    await cutCell(page, cellOf(rate));
    await page.keyboard.press("Escape");
    await gone(page.locator("[data-cut]"));

    if (run.mode === "development") {
      await connectedNumbers(run, workspace);
    }
  },
  title: "Exact numbers past what a double holds",
};
