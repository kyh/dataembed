/** The SQL console: a read runs and its rows export; a write is refused, an error pointed at. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import type { Check } from "./harness";
import { focused, gone, open, reload, shown, takeExpected } from "./harness";

/** The sample's first three deals, by their fixed ids. */
const QUERY = `SELECT name, amount FROM deals WHERE id IN (${[1, 2, 3]
  .map((n) => `'30000000-0000-4000-8000-00000000000${n}'`)
  .join(", ")}) ORDER BY name`;

export const sqlConsole: Check = {
  id: 27,
  run: async (run) => {
    const { page } = await open(run, run.member, `/${run.shared.slug}/sql`);
    const editor = page.getByRole("textbox", { exact: true, name: "Query" });
    await editor.fill(QUERY);
    await editor.press("ControlOrMeta+Enter");
    await shown(page.getByText(/^3 rows in [\d,]+ ms · Sales sample$/u));
    const grid = page.getByRole("grid");
    await shown(grid.getByRole("columnheader", { name: "amount" }));
    const first = grid.getByRole("row").nth(1);
    await shown(first.getByText("Acme annual plan"));

    await page.getByRole("button", { exact: true, name: "Export" }).click();
    const downloading = page.waitForEvent("download");
    await page.getByRole("menuitem", { exact: true, name: "CSV" }).click();
    const download = await downloading;
    assert.match(download.suggestedFilename(), /^sales-sample-query-\d{4}-\d{2}-\d{2}\.csv$/u);
    const csv = await readFile(await download.path(), "utf-8");
    const lines = csv.trim().split(/\r?\n/u);
    assert.equal(lines[0], "name,amount", "the CSV's header is the query's columns");
    assert.equal(lines.length, 4, "a line per row");
    assert.deepEqual(
      lines.slice(1),
      ["Acme annual plan,24000.00", "Globex pilot,8000.00", "Initech expansion,15000.00"],
      "and the rows the grid shows",
    );

    await editor.fill("DELETE FROM deals");
    await page.getByRole("button", { name: /^Run/u }).click();
    await shown(page.getByRole("alert").filter({ hasText: "Only queries that read run here" }));
    await gone(grid);
    await editor.fill("SELECT nme FROM deals");
    await editor.press("ControlOrMeta+Enter");
    await shown(page.getByRole("alert").filter({ hasText: "SQLSTATE 42703" }));
    await focused(editor);
    assert.equal(
      await page.evaluate(() => document.getSelection()?.toString()),
      "n",
      "the editor selects where the error is",
    );
    await editor.fill(QUERY);
    await editor.press("ControlOrMeta+Enter");
    await shown(page.getByText(/^3 rows in /u));
    await shown(first.getByText("Acme annual plan"));
    // The refusal is the call's answer, which the browser logs as a failed request.
    assert.equal(takeExpected(run, /api\/orpc\/sql\/query: .* 4\d\d /u), 2, "two refused calls");

    await reload(page);
    await shown(editor);
    assert.equal(await editor.textContent(), QUERY, "the draft survives a reload");
    await editor.press("ControlOrMeta+Enter");
    await shown(page.getByText(/^3 rows in /u));
  },
  title: "The SQL console",
};
