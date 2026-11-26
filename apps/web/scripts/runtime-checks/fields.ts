import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { SelectOption } from "@repo/contract/field/field-schema";
import { objectSettingsHref } from "@repo/contract/workspace/workspace-paths";
import type { Locator, Page } from "playwright";
import { z } from "zod";

import { api } from "../mcp-e2e/people";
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
  fieldRow,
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
const LEFT_MS = 400;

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

    const { fields } = await api(run.owner).objects.get({
      object: "companies",
      workspace: slug,
    });

    const idOf = (label: string) => {
      const field = fields.find((candidate) => candidate.label === label);
      assert.ok(field, `${label} exists`);

      return field.id;
    };

    await page.setViewportSize(EVERY_COLUMN);
    await visit(run, page, `/${slug}/objects/companies`);
    const globex = await gridRowId(page, "Globex");

    const cellOf = (label: string) => gridCell(page, globex, idOf(label));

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
      const { record } = await api(run.owner).records.get({
        object: "companies",
        recordId: globex,
        workspace: slug,
      });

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
  const client = api(person);
  const sample = (sql: string) => changeSample(person, workspace, sql);

  const addField = async (table: string, definition: string) => {
    await sample(`ALTER TABLE ${table} ADD COLUMN ${definition}`);
    const [column = ""] = definition.split(" ");
    const { fields } = await client.objects.get({ object: table, workspace: slug });
    const field = fields.find((candidate) => candidate.slug === column);
    assert.ok(field, `${table}.${column} is a field`);

    return field.id;
  };

  const listRecords = async (object: string) => {
    const { records } = await client.records.list({ object, workspace: slug });

    return records;
  };

  return { addField, client, listRecords, person, sample, slug };
};

const isPartTyped = (input: Locator) =>
  input.evaluate((element) => element instanceof HTMLInputElement && element.validity.badInput);

const option = (value: string) =>
  ({
    color: "blue",
    label: value.toUpperCase(),
    value,
  }) satisfies SelectOption;

const UNFINISHED_DATE = "Close date: finish the date or clear it";

export const partTypedDate: Check = {
  id: 20,
  run: async (run) => {
    const { addField, client, listRecords, person, slug } = await fieldWorkspace(run, "Dates");
    const closeDate = await addField("companies", "close_date date");
    const metAt = await addField("companies", "met_at timestamptz");
    const [company] = await listRecords("companies");
    assert.ok(company, "the sample's companies");
    const recordId = company.id;
    await client.records.update({
      object: "companies",
      records: [
        { recordId, values: { [closeDate]: "2025-01-31", [metAt]: "2025-01-31T09:30:00.000Z" } },
      ],
      workspace: slug,
    });

    const stored = async (field: string) => {
      const { record } = await client.records.get({
        object: "companies",
        recordId,
        workspace: slug,
      });

      return record.values[field] ?? null;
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
      // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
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
    const { addField, client, listRecords, person, sample, slug } = await fieldWorkspace(
      run,
      "Multi-select",
    );

    const tags = await addField("companies", "tags text[]");
    await client.fields.update({
      field: tags,
      config: { options: ["a", "b"].map(option) },
      object: "companies",
      workspace: slug,
    });
    const [first, second, third] = await listRecords("companies");
    assert.ok(first && second && third, "the sample's first three companies");
    await sample(
      `UPDATE companies SET tags = CASE WHEN id = '${third.id}' THEN '{c}'::text[] ELSE '{a,c}'::text[] END WHERE id IN ('${first.id}', '${second.id}', '${third.id}')`,
    );

    const stored = async (recordId: string) => {
      const { record } = await client.records.get({
        object: "companies",
        recordId,
        workspace: slug,
      });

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
    const { addField, client, listRecords, person, slug } = await fieldWorkspace(
      run,
      "Related zone",
    );

    const people = await client.objects.get({ object: "people", workspace: slug });
    const metOn = await addField("people", "met_on timestamptz");
    const company = people.fields.find((field) => field.slug === "company");
    assert.ok(company, "people link to companies");

    for (const field of people.fields) {
      if (["email", "job_title", "linkedin", "phone", "title"].includes(field.slug)) {
        // oxlint-disable-next-line no-await-in-loop -- cases run one at a time against shared state, so a failure names its case
        await client.fields.update({
          field: field.id,
          hidden: true,
          object: people.object.id,
          workspace: slug,
        });
      }
    }

    const linked = await listRecords("people");
    const contact = linked.find((row) => row.values[company.id]);
    assert.ok(contact, "a person with a company");
    const companyId = z.string().parse(contact.values[company.id]);
    await client.records.update({
      object: "people",
      records: [{ recordId: contact.id, values: { [metOn]: "2026-10-25T15:04:00.000Z" } }],
      workspace: slug,
    });

    const { page } = await open(run, person, `/${slug}/objects/companies/${companyId}`, DESKTOP, {
      timezoneId: "Asia/Tokyo",
    });

    await eventually(async () => {
      const cells = await page.locator("td").allTextContents();
      assert.ok(
        cells.some((text) => text.startsWith("10/26/2026") && text.includes("12:04")),
        `the time reads in the viewer's zone: ${cells.join(" | ")}`,
      );
    });
  },
  title: "Related records in the viewer's zone",
};

const UNSAFE_INTEGER = "9007199254740993";
const SAFE_16_DIGITS = 1_234_567_890_123_456;
const LONG_DOUBLE = 123_456_789.1234567;
const GRID_WRITE = "/api/orpc/records/update";

const gridCell = (page: Page, recordId: string, field: string) =>
  page.locator(`[role="gridcell"][data-row-id="${recordId}"][data-column-id="${field}"]`);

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
  await setTimeout(LEFT_MS, 0);
  assert.equal(
    await toast(page, / pasted$/u).count(),
    0,
    "a paste that changes nothing toasts nothing",
  );
};

const cutCell = async (page: Page, cell: Locator) => {
  await cell.click();
  await page.keyboard.press("ControlOrMeta+x");
  await shown(toast(page, / cut: paste to move, Esc to cancel$/u));
  await shown(page.locator("[data-cut]"));
};

export const connectedNumbers: Check = {
  id: 32,
  run: async (run) => {
    if (run.mode === "production") {
      return;
    }

    const person = run.owner;
    const client = api(person);
    const { workspace } = await client.workspaces.create({ name: "Measures" });
    const { slug } = workspace;
    await createScratchDatabase();

    if (!run.atEnd.includes(dropScratchDatabase)) {
      run.atEnd.push(dropScratchDatabase);
    }

    await client.dataSources.connect({
      accessMode: "read_write",
      connection: scratchConnection(),
      name: "Measures",
      schemas: [SCRATCH_SCHEMA],
      workspace: slug,
    });
    const object = "measures";
    const { fields } = await client.objects.get({ object, workspace: slug });

    const column = (name: string) => {
      const field = fields.find((candidate) => candidate.slug === name);
      assert.ok(field, `${name} is a field`);

      return field.id;
    };

    const [count, ratio, amount] = [column("count"), column("ratio"), column("amount")];
    const [long, tiny, noisy] = ["1", "2", "3"];

    const { context, page } = await open(run, person, `/${slug}/objects/${object}`, EVERY_COLUMN);
    await context.grantPermissions(CLIPBOARD);

    const shows = (recordId: string, field: string, text: string) =>
      shown(gridCell(page, recordId, field).getByText(text, { exact: true }));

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
  },
  title: "Exact numbers from a connected source",
};

export const exactNumbers: Check = {
  id: 23,
  run: async (run) => {
    const { addField, client, listRecords, person, sample, slug } = await fieldWorkspace(
      run,
      "Numbers",
    );

    const shares = await addField("companies", "shares numeric");
    const units = await addField("companies", "units numeric");
    const rate = await addField("companies", "rate numeric");
    const score = await addField("companies", "score numeric");
    const founded = await addField("companies", "founded date");
    await sample("ALTER TABLE companies ALTER COLUMN annual_revenue TYPE numeric");

    const { field: worthField } = await client.fields.update({
      field: "annual_revenue",
      label: "Worth",
      object: "companies",
      workspace: slug,
    });

    assert.equal(worthField.type, "currency", "the money column stays a currency");
    const worth = worthField.id;
    const [company] = await listRecords("companies");
    assert.ok(company, "the sample's companies");
    const recordId = company.id;
    await client.records.update({
      object: "companies",
      records: [
        {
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
      ],
      workspace: slug,
    });

    const stored = async (field: string) => {
      const { record } = await client.records.get({
        object: "companies",
        recordId,
        workspace: slug,
      });

      return record.values[field] ?? null;
    };

    const { context, page } = await open(run, person, `/${slug}/objects/companies`, EVERY_COLUMN);
    await context.grantPermissions(CLIPBOARD);
    const cellOf = (field: string) => gridCell(page, recordId, field);
    await shown(cellOf(shares).getByText("9,007,199,254,740,993", { exact: true }));
    await shown(cellOf(rate).getByText("-0.1234567890123456789", { exact: true }));
    await shown(cellOf(worth).getByText("$9,007,199,254,740,993.129", { exact: true }));
    await shown(cellOf(score).getByText("123,456,789.1234567", { exact: true }));
    await shown(cellOf(founded).getByText("1/31/2026", { exact: true }));

    const writes = gridWrites(page);

    const closeUnchanged = async (field: string, digits: string) => {
      await cellOf(field).click();
      await page.keyboard.press("Enter");
      const editor = cellOf(field).getByRole("textbox");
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
  },
  title: "Exact numbers past what a double holds",
};
