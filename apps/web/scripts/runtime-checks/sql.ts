import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import type { Check } from "./harness";
import { eventually, focused, gone, open, reload, shown, takeExpected } from "./harness";

const QUERY = `SELECT name, amount FROM deals WHERE id IN (${[1, 2, 3]
  .map((n) => `'30000000-0000-4000-8000-00000000000${n}'`)
  .join(", ")}) ORDER BY name`;

const FIRST_DEAL = "'30000000-0000-4000-8000-000000000001'";

const TOUCH = `UPDATE deals SET name = name WHERE id = ${FIRST_DEAL}`;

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

    const tabs = page.getByRole("tablist", { name: "Query tabs" });
    await page.getByRole("button", { exact: true, name: "New query tab" }).click();
    await shown(tabs.getByRole("tab", { name: "Query 2", selected: true }));
    await editor.fill("select 2 as second_tab");
    await tabs.getByRole("tab", { name: "Query 1" }).click();
    await eventually(async () => {
      assert.equal(await editor.textContent(), QUERY, "each tab keeps its own SQL");
    });
    await reload(page);
    await shown(tabs.getByRole("tab", { name: "Query 2" }));
    await page.getByRole("button", { exact: true, name: "Close Query 2" }).click();
    await gone(tabs.getByRole("tab", { name: "Query 2" }));
    await page.getByRole("button", { exact: true, name: "Undo" }).click();
    await shown(tabs.getByRole("tab", { name: "Query 2", selected: true }));

    await tabs.getByRole("tab", { name: "Query 1" }).click();
    await editor.press("ControlOrMeta+Enter");
    await shown(first.getByText("Acme annual plan"));

    const runButton = page.getByRole("button", { name: /^Run(?! all)/u });
    await editor.fill("DELETE FROM deals");
    await runButton.click();
    const confirm = page.getByRole("alertdialog");
    await shown(confirm.getByText(/^DELETE · about [\d,]+ rows$/u));
    await confirm.getByRole("button", { exact: true, name: "Cancel" }).click();
    await gone(confirm);
    await shown(first.getByText("Acme annual plan"));

    await editor.fill(TOUCH);
    await runButton.click();
    await shown(confirm.getByText(/^UPDATE · about 1 row$/u));
    await confirm.getByRole("button", { exact: true, name: "Run" }).click();
    await shown(page.getByText(/^UPDATE · 1 row in [\d,]+ ms · Sales sample$/u));

    await editor.fill(`${TOUCH};\nSELECT nope FROM deals`);
    await page.getByRole("switch", { name: "In one transaction" }).click();
    await page.getByRole("button", { exact: true, name: "Run all" }).click();
    await confirm.getByRole("button", { exact: true, name: "Run" }).click();
    await shown(
      page
        .getByRole("alert")
        .filter({ hasText: /^Statement 2 of 2 failed, so nothing ran: .*nope/u }),
    );
    await page.getByRole("switch", { name: "In one transaction" }).click();
    takeExpected(run, /api\/orpc\/sql\/execute: .* 4\d\d /u);

    await editor.fill("SELECT name FROM deals WHERE amount > 1000 ORDER BY name");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { exact: true, name: "Explain" }).click();
    await page.getByRole("menuitem", { name: /^Explain: the plan, estimated/u }).click();
    await shown(page.getByText(/^Plan, estimated · Sales sample/u));
    await shown(page.getByRole("list", { name: "Plan" }).getByText("Sort", { exact: true }));

    await page.getByRole("button", { exact: true, name: "Code" }).click();
    const code = page.getByRole("dialog");
    await shown(code.getByLabel("Code").getByText(/client\.query\(/u));
    await code.getByRole("tab", { name: "Kysely" }).click();
    await shown(code.getByLabel("Code").getByText(/\.selectFrom\("deals"\)/u));
    await page.keyboard.press("Escape");
    await gone(code);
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
    assert.equal(takeExpected(run, /api\/orpc\/sql\/query: .* 4\d\d /u), 1, "one refused call");

    await reload(page);
    await shown(editor);
    assert.equal(await editor.textContent(), QUERY, "the draft survives a reload");
    await editor.press("ControlOrMeta+Enter");
    await shown(page.getByText(/^3 rows in /u));

    await editor.fill("select 1 as one;\nselect 2 as two");
    await editor.press("ControlOrMeta+End");
    await editor.press("ControlOrMeta+Enter");
    await shown(grid.getByRole("columnheader", { name: "two" }));
    await gone(grid.getByRole("columnheader", { name: "one" }));
    await page.getByRole("button", { exact: true, name: "Run all" }).click();
    await shown(page.getByText(/· 2 statements$/u));
    await page.getByRole("button", { exact: true, name: "Format" }).click();
    await shown(editor.getByText("SELECT", { exact: true }));

    await editor.fill("select pg_sleep(20)");
    await runButton.click();
    await page.getByRole("button", { exact: true, name: "Stop" }).click();
    await shown(page.getByText(/^Stopped: the database cancelled the query\.$/u));
    takeExpected(run, /api\/orpc\/sql\/query/u);

    await editor.fill(QUERY);
    await page.getByRole("button", { exact: true, name: "Save" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Three deals");
    await dialog.getByRole("button", { exact: true, name: "Save" }).click();
    await shown(page.getByText("Saved “Three deals”"));
    await editor.fill("select 3");
    await page.getByRole("button", { exact: true, name: "Saved" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Three deals/u })
      .click();
    await gone(page.getByRole("dialog"));
    await shown(page.getByRole("tab", { name: "Three deals", selected: true }));
    await shown(page.getByText(/^Opened Three deals · Just me$/u));
    await eventually(async () => {
      assert.equal(await editor.textContent(), QUERY, "a saved query opens into the editor");
    });
    await page.getByRole("button", { exact: true, name: "Saved" }).click();
    await page.getByRole("button", { exact: true, name: "Delete “Three deals”" }).click();
    await shown(page.getByText("Deleted “Three deals”"));

    await page.getByRole("button", { exact: true, name: "History" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^select pg_sleep\(20\)/u })
      .click();
    await eventually(async () => {
      assert.equal(await editor.textContent(), "select pg_sleep(20)", "history opens it");
    });

    await page.getByRole("button", { exact: true, name: "Log" }).click();
    const log = page.getByRole("dialog", { name: "Query log" });
    await shown(
      log
        .getByRole("list", { name: "Sent" })
        .getByText(/^UPDATE deals SET name = name/u)
        .first(),
    );
    await shown(log.getByText("Explain").first());
  },
  title: "The SQL console",
};
