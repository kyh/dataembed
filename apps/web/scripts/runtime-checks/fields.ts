/**
 * The field editor: what each kind of field shows and edits, in the grid and on the record page,
 * and the values only a real browser reaches: an input left part-typed, a menu's stale value, a
 * time in the viewer's zone, a save its page left behind.
 */
import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";

import type { JsonObject } from "@repo/contract/crm/value-schema";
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
  absent,
  changeSample,
  DESKTOP,
  eventually,
  expectingFailures,
  gone,
  gridRowId,
  hideAndReturn,
  holdAnswer,
  holdCall,
  launchWithPageCache,
  open,
  ownWorkspace,
  reload,
  settled,
  shown,
  toast,
  visit,
} from "./harness";

const CLIPBOARD = ["clipboard-read", "clipboard-write"];
const EVERY_COLUMN = { height: 800, width: 3200 };
const RECORD_WRITE = "records/update";
const VIEW_WRITE = "views/update";
const KIB = 1024;
/** What leaving a field gets to save before a check reads what is stored. */
const LEFT_MS = 400;
/** Past a view change's quiet period: a save then waits its turn rather than its timer. */
const QUIET_PERIOD_OVER_MS = 800;
/** What a held call that survived its page gets to land, after the save that overtook it. */
const OVERTAKEN_MS = 1000;

const objectOf = z.object({
  attributes: z.array(z.object({ id: z.string(), label: z.string(), slug: z.string() })),
  object: z.object({ id: z.string() }),
});

const viewsOf = z.object({
  views: z.array(
    z.object({
      config: z.object({
        filter: z.object({ conditions: z.array(z.object({ value: z.unknown() })) }),
        rowHeight: z.string(),
        sorts: z.array(z.unknown()),
      }),
      id: z.string(),
    }),
  ),
});

const recordValuesOf = z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) });
const rowsOf = z.object({ rows: z.array(recordValuesOf) });
const recordOf = z.object({ record: recordValuesOf });

const objectBySlug = (person: Person, slug: string, object: string) =>
  rpcOk(person, "objects/get", { object }, objectOf, slug);

const fieldRow = (page: Page, label: string): Locator =>
  page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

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
    const settings = `/${slug}/settings/objects/companies`;
    const { close, page } = await open(run, run.owner, settings);

    await page.getByRole("button", { exact: true, name: "Edit Revenue" }).click();
    const sheet = page.getByRole("dialog", { name: "Edit Revenue" });
    await sheet.getByLabel("Currency", { exact: true }).fill("EUR");
    await sheet.getByRole("button", { exact: true, name: "Save" }).click();
    await gone(sheet);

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

    await reload(page);
    await shown(revenue.getByText("€"));
    await shown(tier.getByText("Gold"));

    await page.setViewportSize(DESKTOP);
    await visit(run, page, `/${slug}/objects/companies/${globex}`);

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

/** A check's own workspace of the sample's records, with what it adds to them. */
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

/** A multi-select's option. */
const option = (value: string) => ({ color: "blue", label: value.toUpperCase(), value });

/** Clicks away from the focused input, and gives what that saves time to land. */
const leaveInput = async (page: Page) => {
  await page.getByRole("heading").first().click();
  await setTimeout(LEFT_MS, 0);
};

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
    assert.equal(await date.inputValue(), "2025-01-31", "leaving it shows the date again");
    assert.equal(await stored(closeDate), "2025-01-31", "leaving it keeps the saved date");
    await reload(page);
    assert.equal(await date.inputValue(), "2025-01-31", "the date survives a reload");

    await date.focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
    await setTimeout(LEFT_MS, 0);
    assert.equal(await stored(closeDate), "2025-01-31", "Enter on a part-typed date keeps it");

    const stamp = page.getByLabel("Met at", { exact: true });
    const savedStamp = await stored(metAt);
    await stamp.focus();
    await page.keyboard.press("Backspace");
    assert.equal(await isPartTyped(stamp), true, "a timestamp is left part-typed too");
    await leaveInput(page);
    assert.equal(await stored(metAt), savedStamp, "leaving it keeps the saved time");
    assert.notEqual(await stamp.inputValue(), "", "and shows it again");

    await date.focus();
    for (const key of ["Backspace", "Tab", "Backspace", "Tab", "Backspace"]) {
      await page.keyboard.press(key);
    }
    assert.equal(await isPartTyped(date), false, "every part cleared isn't part-typed");
    await leaveInput(page);
    await eventually(async () => {
      assert.equal(await stored(closeDate), null, "a full clear still clears");
    });

    await date.focus();
    await page.keyboard.press("1");
    assert.equal(await isPartTyped(date), true, "a part-typed date on an empty field");
    await leaveInput(page);
    assert.equal(await stored(closeDate), null, "saves nothing");
    assert.equal(await isPartTyped(date), false, "and leaves it empty");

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

/** What the page sends to write the grid's cells, from now on. */
const gridWrites = (page: Page) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(GRID_WRITE)) {
      writes.push(request.url());
    }
  });
  return writes;
};

/** Copies the cells from `first` to `last` and pastes them over themselves. */
const pasteOverItself = async (page: Page, first: Locator, last: Locator) => {
  await first.click();
  await last.click({ modifiers: ["Shift"] });
  await page.keyboard.press("ControlOrMeta+c");
  await shown(toast(page, / copied$/u));
  await page.keyboard.press("ControlOrMeta+v");
  await shown(toast(page, / pasted$/u));
  await setTimeout(LEFT_MS, 0);
};

/**
 * A connected table's numbers: a bigint, a float8 and a numeric column. Only `next dev` gets
 * here: production refuses TLS Off, the one way to a local Postgres.
 */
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

    if (run.mode === "development") {
      await connectedNumbers(run, workspace);
    }
  },
  title: "Exact numbers past what a double holds",
};

/** Runs `steps`, which save the record, until the server answered that save. */
const recordSaved = async (page: Page, steps: () => Promise<void>) => {
  const answered = page.waitForResponse(
    (response) => response.url().endsWith(`/api/orpc/${RECORD_WRITE}`) && response.ok(),
  );
  await steps();
  await answered;
};

/** Types `text` into the field and leaves it, which saves it. */
const enter = async (field: Locator, text: string) => {
  await field.fill(text);
  await field.blur();
};

/**
 * A page left for the back/forward cache, with a first save on its way: that page isn't gone, so
 * the browser cancels nothing, and the save lands after the one sent on leaving. Coming back, the
 * draft goes on saving.
 */
const viewSaveLeftInPageCache = async (
  run: Run,
  person: Person,
  viewPath: string,
  storedHeightIs: (height: string, why: string) => Promise<void>,
) => {
  const browser = await launchWithPageCache();
  try {
    const { page } = await open({ ...run, browser }, person, viewPath);
    const rowHeight = page.getByRole("combobox", { name: "Row height" });
    const pickRowHeight = async (name: string) => {
      await rowHeight.click();
      await page.getByRole("option", { exact: true, name }).click();
    };
    const { held: firstHeld } = await holdCall(page, VIEW_WRITE);
    await pickRowHeight("Medium");
    const first = await firstHeld;
    await pickRowHeight("Tall");
    await setTimeout(QUIET_PERIOD_OVER_MS, 0);
    await page.evaluate(() => {
      document.documentElement.dataset.left = "yes";
    });
    const anotherSite = new URL("/auth/login", run.origin);
    anotherSite.hostname = "127.0.0.1";
    await page.goto(anotherSite.href, { waitUntil: "commit" });
    await storedHeightIs("tall", "a page left for the cache stores its last click");
    await first.continue();
    await setTimeout(OVERTAKEN_MS, 0);
    await storedHeightIs("tall", "and a save it left on its way, landing last, doesn't stay");

    await page.goBack({ waitUntil: "commit" });
    await shown(rowHeight.getByText("Tall"));
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.left),
      "yes",
      "the page came back from the cache",
    );
    await pickRowHeight("Short");
    await storedHeightIs("short", "and its draft goes on saving");
  } finally {
    await browser.close();
  }
};

/**
 * A view's changes, reloaded away from before any request of theirs left: in the quiet period, and
 * behind a first save held in the browser. Saves that overlap, landing out of their order: the last
 * click stands. And a save that failed with its page staying, which no later exit sends over what
 * the view stores by then.
 */
const viewSavesOutlivePage = async (
  run: Run,
  { page, person, slug }: { page: Page; person: Person; slug: string },
  call: Awaited<ReturnType<typeof fieldWorkspace>>["call"],
) => {
  const readViews = () => call("objects/get", { object: "companies" }, viewsOf);
  const { views } = await readViews();
  const [view] = views;
  assert.ok(view, "the sample made a view of companies");
  const stored = async () => {
    const { views: now } = await readViews();
    const found = now.find(({ id }) => id === view.id);
    assert.ok(found, "the view is still there");
    return found.config;
  };
  const storedHeightIs = (height: string, why: string) =>
    eventually(async () => {
      const config = await stored();
      assert.equal(config.rowHeight, height, why);
    });

  const viewPath = `/${slug}/objects/companies?view=${view.id}`;
  await visit(run, page, viewPath);
  const rowHeight = page.getByRole("combobox", { name: "Row height" });
  const pickRowHeight = async (name: string) => {
    await rowHeight.click();
    await page.getByRole("option", { exact: true, name }).click();
  };

  await pickRowHeight("Tall");
  await page.reload();
  await storedHeightIs("tall", "a click reloaded away from at once is saved");

  await settled(page);
  const { held: firstHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  const first = await firstHeld;
  await pickRowHeight("Extra tall");
  await setTimeout(QUIET_PERIOD_OVER_MS, 0);
  await page.reload();
  await first.continue();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("extra-tall", "the click made last wins, its save having queued");

  await settled(page);
  const { held: heightHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Short");
  const height = await heightHeld;
  await page.getByRole("button", { exact: true, name: "Sort" }).click();
  await page.getByRole("button", { exact: true, name: "Add sort" }).click();
  await setTimeout(QUIET_PERIOD_OVER_MS, 0);
  await page.reload();
  await height.continue();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("short", "the first of two saves lands");
  const { sorts } = await stored();
  assert.equal(sorts.length, 1, "and so does the one queued behind it");

  await settled(page);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.getByRole("button", { exact: true, name: "Add filter" }).click();
  // A new filter takes the first field, the sample's id.
  await page.getByRole("button", { exact: true, name: "Field" }).click();
  await page.getByRole("option", { exact: true, name: "Name" }).click();
  await page.getByLabel("Name filter value").fill("acme");
  await page.reload();
  await eventually(async () => {
    const { filter } = await stored();
    assert.equal(filter.conditions[0]?.value, "acme", "a filter value just typed is saved");
  });

  const leaveForPeople = async () => {
    await page.getByRole("link", { exact: true, name: "People" }).first().click();
    await page.waitForURL(/objects\/people/u);
  };

  await settled(page);
  await pickRowHeight("Medium");
  await leaveForPeople();
  await page.reload();
  await storedHeightIs("medium", "a view left in the app, then the page, is saved");

  await visit(run, page, viewPath);
  const { held: onItsWayHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Tall");
  const onItsWay = await onItsWayHeld;
  await leaveForPeople();
  await page.reload();
  await onItsWay.continue();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("tall", "and so is a save on its way when the view, then the page, went");

  await visit(run, page, viewPath);
  const { held: leftHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  const left = await leftHeld;
  await pickRowHeight("Extra tall");
  await leaveForPeople();
  await setTimeout(LEFT_MS, 0);
  const { rowHeight: whileHeld } = await stored();
  assert.equal(whileHeld, "tall", "a view left in the app sends nothing past an unanswered save");
  await left.continue();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("extra-tall", "its saves land in their order");
  await page.getByRole("link", { exact: true, name: "Companies" }).first().click();
  await shown(rowHeight.getByText("Extra tall"));

  await visit(run, page, viewPath);
  const { held: answerHeld } = await holdAnswer(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  const olderAnswer = await answerHeld;
  await pickRowHeight("Tall");
  await hideAndReturn(page);
  await setTimeout(LEFT_MS, 0);
  await olderAnswer();
  await settled(page);
  await storedHeightIs("tall", "the save sent on being hidden stands");
  await absent(rowHeight.getByText("Medium"));

  const { held: slowHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  const slow = await slowHeld;
  await pickRowHeight("Short");
  await hideAndReturn(page);
  await storedHeightIs("short", "it doesn't wait for a save that hasn't left");
  await slow.continue();
  await settled(page);
  await storedHeightIs("short", "and that save, landing last, doesn't stay");
  await absent(rowHeight.getByText("Medium"));

  await reload(page);
  await shown(rowHeight.getByText("Short"));
  const { held: leavingHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  await hideAndReturn(page);
  const leaving = await leavingHeld;
  await pickRowHeight("Tall");
  await page.reload();
  await storedHeightIs("tall", "a save sent on leaving doesn't hold up a newer one");
  await leaving.continue();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("tall", "and, outliving its page to land last, doesn't stay");

  await reload(page);
  await shown(rowHeight.getByText("Tall"));
  const { held: passedTwiceHeld } = await holdCall(page, VIEW_WRITE);
  await pickRowHeight("Medium");
  const passedTwice = await passedTwiceHeld;
  await pickRowHeight("Short");
  await hideAndReturn(page);
  await setTimeout(LEFT_MS, 0);
  await pickRowHeight("Extra tall");
  await hideAndReturn(page);
  await storedHeightIs(
    "extra-tall",
    "a page hidden twice under one slow save stores its last click",
  );
  await passedTwice.continue();
  await settled(page);
  await page.reload();
  await setTimeout(OVERTAKEN_MS, 0);
  await storedHeightIs("extra-tall", "and that save, landing last, leaves it stored");

  await reload(page);
  await shown(rowHeight.getByText("Extra tall"));

  const pickThatFails = (name: string) =>
    expectingFailures(
      run,
      [{ logged: "MalformedResponseError: Gateway Timeout", path: VIEW_WRITE, status: 504 }],
      async () => {
        await page.route(
          `**/api/orpc/${VIEW_WRITE}`,
          (route) => route.fulfill({ body: "timed out", status: 504 }),
          { times: 1 },
        );
        await pickRowHeight(name);
        await shown(toast(page, "Gateway Timeout"));
      },
    );
  const other = "Other view";
  await call("views/create", { name: other, object: "companies", type: "table" }, z.unknown());
  await reload(page);

  await pickThatFails("Tall");
  await call(
    "views/update",
    { config: { rowHeight: "medium" }, object: "companies", view: view.id },
    z.unknown(),
  );
  await hideAndReturn(page);
  await setTimeout(LEFT_MS, 0);
  await storedHeightIs("medium", "a save that failed goes no further, on the view it failed on");

  await reload(page);
  await shown(rowHeight.getByText("Medium"));
  await pickThatFails("Tall");
  const tabs = page.getByRole("tablist", { name: "Companies views" }).getByRole("tab");
  await tabs.filter({ hasText: other }).click();
  await page.waitForURL((url) => !url.href.includes(view.id));
  await settled(page);
  await tabs.first().click();
  await page.waitForURL((url) => url.href.includes(view.id));
  await shown(rowHeight.getByText("Medium"));
  await pickRowHeight("Extra tall");
  await storedHeightIs("extra-tall", "a view opened again saves from what it stores");
  await hideAndReturn(page);
  await setTimeout(LEFT_MS, 0);
  await storedHeightIs("extra-tall", "and the draft a save failed in doesn't come back over it");

  // `next dev` keeps its pages out of that cache: their live reload socket does.
  if (run.mode === "production") {
    await viewSaveLeftInPageCache(run, person, viewPath, storedHeightIs);
  }
};

export const saveOutlivesPage: Check = {
  id: 24,
  run: async (run) => {
    const { call, person, rowsIn, slug } = await fieldWorkspace(run, "Leaving");
    const [company] = await rowsIn("companies");
    assert.ok(company, "the sample made companies");
    const { attributes } = await call("objects/get", { object: "companies" }, objectOf);
    const stored = async (slugOfField: string) => {
      const field = attributes.find((attribute) => attribute.slug === slugOfField);
      assert.ok(field, `companies have a ${slugOfField}`);
      const { record } = await call(
        "records/get",
        { object: "companies", recordId: company.id },
        recordOf,
      );
      return record.values[field.id];
    };

    const { page } = await open(run, person, `/${slug}/objects/companies/${company.id}`);
    const name = page.getByLabel("Name", { exact: true });
    const description = page.getByLabel("Description", { exact: true });

    const large = "a".repeat(70 * KIB);
    await recordSaved(page, () => enter(description, large));
    assert.equal(await stored("description"), large, "a write past the quota saves all the same");

    const first = "b".repeat(60 * KIB);
    const second = "c".repeat(8 * KIB);
    const { held: firstHeld } = await holdCall(page, RECORD_WRITE);
    await enter(description, first);
    const firstCall = await firstHeld;
    await recordSaved(page, () => enter(name, second));
    assert.equal(await stored("name"), second, "a write that doesn't fit beside another saves");
    await recordSaved(page, () => firstCall.continue());
    assert.equal(await stored("description"), first, "and so does the one it didn't fit beside");

    const { held: saveHeld } = await holdCall(page, RECORD_WRITE);
    await fieldRow(page, "Industry").getByRole("button").click();
    await page.getByRole("menuitemradio", { exact: true, name: "Retail" }).click();
    const save = await saveHeld;
    await page.reload();
    await save.continue();
    await eventually(async () => {
      assert.equal(await stored("industry"), "retail", "the save outlived the page that made it");
    });
    await reload(page);
    await shown(fieldRow(page, "Industry").getByText("Retail"));

    await viewSavesOutlivePage(run, { page, person, slug }, call);
  },
  title: "A save outlives its page",
};
