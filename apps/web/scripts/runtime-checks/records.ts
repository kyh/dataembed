/** Records beyond the grid: a CSV import, the record peek's stack, and chart views. */
import assert from "node:assert/strict";

import type { Locator, Page } from "playwright";
import { z } from "zod";

import { rpcOk } from "../mcp-e2e/people";
import type { Check } from "./harness";
import {
  absent,
  eventually,
  gone,
  open,
  ownWorkspace,
  reload,
  settled,
  shown,
  toast,
} from "./harness";

const GLOBEX_ID = "10000000-0000-4000-8000-000000000002";
const NEWCO = "Runtime Imports Inc";

const domainsOf = z.object({
  attributes: z.array(z.object({ id: z.string(), slug: z.string() })),
});
const rowsOf = z.object({
  rows: z.array(z.object({ id: z.string(), values: z.record(z.string(), z.unknown()) })),
});
const importWire = z.object({ json: z.object({ match: z.unknown().optional() }) });

/** The CSV the import reads: one company it adds, one it finds by name and updates. */
const IMPORTED = `name,domain\n${NEWCO},runtime-imports.example\nGlobex,globex-imported.example\n`;

export const csvImport: Check = {
  id: 28,
  run: async (run) => {
    const person = run.member;
    const { slug } = await ownWorkspace(run, "Import", person);
    const { attributes } = await rpcOk(
      person,
      "objects/get",
      { object: "companies" },
      domainsOf,
      slug,
    );
    const domain = attributes.find((attribute) => attribute.slug === "domain");
    assert.ok(domain, "companies have a domain");
    const companiesNamed = async (search: string) => {
      const { rows } = await rpcOk(
        person,
        "records/list",
        { object: "companies", search },
        rowsOf,
        slug,
      );
      return rows;
    };
    const globexDomain = async () => {
      const named = await companiesNamed("Globex");
      return named.find((row) => row.id === GLOBEX_ID)?.values[domain.id];
    };

    const { page } = await open(run, person, `/${slug}/objects/companies`);
    await page.getByRole("main").getByRole("button", { exact: true, name: "Import" }).click();
    const dialog = page.getByRole("dialog", { name: "Import companies" });
    await dialog.locator('input[type="file"]').setInputFiles({
      buffer: Buffer.from(IMPORTED),
      mimeType: "text/csv",
      name: "companies.csv",
    });
    await shown(dialog.getByText("2 rows from companies.csv", { exact: false }));
    const matchByKey = dialog
      .getByRole("combobox", { name: "Find existing records by" })
      .filter({ hasText: /^Key/u });
    const nameColumn = dialog.getByRole("combobox", { name: "Field for name" });
    await matchByKey.click();
    await page.getByRole("option", { exact: true, name: "Name" }).click();
    await dialog.getByRole("combobox", { name: "When a row matches one" }).click();
    await page.getByRole("option", { exact: true, name: "Update the record" }).click();

    await nameColumn.click();
    await page.getByRole("option", { exact: true, name: "Don't import" }).click();
    await shown(matchByKey);
    const checking = page.waitForRequest((request) =>
      request.url().endsWith("/api/orpc/records/import"),
    );
    await dialog.getByRole("button", { exact: true, name: "Check 2 rows" }).click();
    const checked = await checking;
    const { match } = importWire.parse(checked.postDataJSON()).json;
    assert.equal(match, undefined, "an unmapped pick matches by the key, as the select shows");
    await shown(dialog.getByText(/^This import /u));
    await nameColumn.click();
    await page.getByRole("option", { exact: true, name: "Name" }).click();
    // Its column unmapped, the pick fell back to the key for good: it's picked again.
    await matchByKey.click();
    await page.getByRole("option", { exact: true, name: "Name" }).click();

    await dialog.getByRole("button", { exact: true, name: "Check 2 rows" }).click();
    await shown(dialog.getByText("This import adds 1 company, updates 1."));
    assert.deepEqual(await companiesNamed(NEWCO), [], "a check writes nothing");
    assert.equal(await globexDomain(), "globex.example");

    await dialog.getByRole("button", { exact: true, name: "Import 2 rows" }).click();
    const imported = toast(page, "The import added 1 company, updated 1.");
    await shown(imported);
    await gone(dialog);
    await shown(page.getByRole("gridcell", { exact: true, name: NEWCO }));
    assert.equal(await globexDomain(), "globex-imported.example", "Globex took the new domain");

    await imported.getByRole("button", { exact: true, name: "Undo" }).click();
    await shown(toast(page, "Undone"));
    await settled(page);
    assert.equal(await globexDomain(), "globex.example", "the undo puts the update back");
    const added = await companiesNamed(NEWCO);
    assert.equal(added.length, 1, "and the record it added stays");
  },
  title: "A CSV import, checked then run",
};

export const peekStack: Check = {
  id: 29,
  run: async (run) => {
    const { slug } = run.shared;
    const { page } = await open(run, run.member, `/${slug}/objects/deals`);
    const peek = page.getByRole("dialog");
    const heading = (name: string) => peek.getByRole("heading", { exact: true, name });
    const crumbs = peek.getByRole("navigation", { name: "Peeked records" });

    await page.getByRole("main").getByRole("link", { exact: true, name: "Globex" }).first().click();
    await shown(heading("Globex"));
    await absent(crumbs);
    await peek.getByRole("link", { exact: true, name: "Globex pilot" }).click();
    await shown(heading("Globex pilot"));
    await shown(crumbs.getByRole("button", { exact: true, name: "Globex" }));

    await peek.getByRole("link", { exact: true, name: "Globex" }).first().click();
    await shown(heading("Globex"));
    await gone(crumbs);

    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/orpc/records/update")) {
        writes.push(request.url());
      }
    });
    const name = peek.getByLabel("Name", { exact: true });
    await name.focus();
    await page.keyboard.type("x");
    await page.keyboard.press("Escape");
    assert.equal(await name.inputValue(), "Globex", "Escape drops the draft");
    await shown(heading("Globex"));
    await settled(page);
    assert.deepEqual(writes, [], "and writes nothing");

    await peek.getByRole("link", { exact: true, name: "Globex supplier portal" }).click();
    await shown(heading("Globex supplier portal"));
    await crumbs.getByRole("button", { exact: true, name: "Back" }).click();
    await shown(heading("Globex"));
    await gone(crumbs);
    assert.match(page.url(), /\/objects\/deals$/u, "the page stays where it was");

    await page.keyboard.press("Escape");
    await gone(peek);

    const deals = new RegExp(`/${slug}/objects/deals$`, "u");
    const companies = new RegExp(`/${slug}/objects/companies$`, "u");
    const globex = page.getByRole("main").getByRole("link", { exact: true, name: "Globex" });
    await page
      .getByRole("navigation", { name: "Workspace" })
      .getByRole("link", { exact: true, name: "Companies" })
      .click();
    await page.waitForURL(companies);
    await page.goBack();
    await page.waitForURL(deals);
    await globex.first().click();
    await shown(heading("Globex"));
    await page.goForward();
    await page.waitForURL(companies);
    await gone(peek);
    await page.goBack();
    await page.waitForURL(deals);
    await shown(globex);
    await absent(peek);
  },
  title: "The record peek's stack",
};

const figure = (page: Page) => page.getByRole("main").getByRole("figure");

/** What the chart's x axis labels, as far as it draws them. */
const xTicks = (chart: Locator) =>
  chart
    .locator(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value")
    .allTextContents();

/** Picks `choice` in the chart's `picker`, and waits for the view to save it. */
const pick = async (page: Page, picker: string, choice: string) => {
  await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith("/api/orpc/views/update") && response.ok(),
    ),
    (async () => {
      await page.getByRole("combobox", { exact: true, name: picker }).click();
      await page.getByRole("option", { exact: true, name: choice }).click();
    })(),
  ]);
  await settled(page);
};

const STAGES = new Set(["Lead", "Qualified", "Proposal", "Won", "Lost"]);

export const chartViews: Check = {
  id: 30,
  run: async (run) => {
    const { slug } = await ownWorkspace(run, "Charts", run.member);
    const { page } = await open(run, run.member, `/${slug}/objects/deals`);
    await page.getByRole("button", { exact: true, name: "New view" }).click();
    await page.getByRole("menuitem", { exact: true, name: "Chart" }).click();
    const dialog = page.getByRole("dialog", { name: "New chart" });
    await dialog.getByLabel("Name", { exact: true }).fill("By stage");
    await dialog.getByRole("combobox", { name: "Group by" }).click();
    await page.getByRole("option", { exact: true, name: "Stage" }).click();
    await dialog.getByRole("button", { exact: true, name: "Create chart" }).click();
    await gone(dialog);

    const chart = figure(page);
    await shown(page.getByRole("figure", { name: "Count by Stage" }));
    await eventually(async () => {
      const ticks = await xTicks(chart);
      assert.ok(ticks.length > 1, "the bars have labels");
      assert.ok(
        ticks.every((tick) => STAGES.has(tick)),
        `a bar per stage: ${ticks.join(", ")}`,
      );
    });
    await shown(chart.locator(".recharts-bar-rectangle"));

    await pick(page, "Measure", "Sum");
    await shown(page.getByRole("figure", { name: "Sum of Amount by Stage" }));
    await pick(page, "Chart", "Line");
    await shown(chart.locator(".recharts-line"));
    await absent(chart.locator(".recharts-bar-rectangle"));
    await pick(page, "Chart", "Area");
    await shown(chart.locator(".recharts-area"));
    await pick(page, "Chart", "Pie");
    await shown(chart.locator(".recharts-pie-sector"));
    await absent(chart.locator(".recharts-xAxis-tick-labels"));

    await pick(page, "Chart", "Bar");
    await pick(page, "Group by", "Close date");
    const ticksMatch = (pattern: RegExp) =>
      eventually(async () => {
        const ticks = await xTicks(chart);
        assert.ok(ticks.length > 0, "the periods have labels");
        assert.ok(
          ticks.every((tick) => pattern.test(tick)),
          `${pattern}: ${ticks.join(", ")}`,
        );
      });
    await shown(page.getByRole("combobox", { exact: true, name: "By" }).getByText("By: Month"));
    await ticksMatch(/^[A-Z][a-z]{2} \d{4}$/u);
    await pick(page, "By", "Quarter");
    await ticksMatch(/^Q[1-4] \d{4}$/u);
    await pick(page, "By", "Year");
    await ticksMatch(/^\d{4}$/u);

    await reload(page);
    await shown(page.getByRole("figure", { name: "Sum of Amount by Close date" }));
    await ticksMatch(/^\d{4}$/u);
  },
  title: "Chart views: four kinds and date periods",
};
