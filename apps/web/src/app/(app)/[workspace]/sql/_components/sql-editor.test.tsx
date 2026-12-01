import "@repo/ui/test/browser";

import assert from "node:assert/strict";

import { mount, settled } from "@repo/ui/test/client-render";
import { createRef } from "react";
import { describe, test } from "vitest";
import type { TestContext } from "vitest";

import type { SqlEditorHandle } from "./sql-editor.tsx";
import { SqlEditor } from "./sql-editor.tsx";

const QUERY = "select nme\nfrom deals";

const show = async (t: TestContext) => {
  const ran: string[] = [];
  const typed: string[] = [];
  const handle = createRef<SqlEditorHandle>();

  const page = await mount(
    <SqlEditor
      ref={handle}
      completion={{
        defaultSchema: "public",
        tables: [{ columns: ["id", "name"], name: "deals", schema: "public" }],
      }}
      value={QUERY}
      onChange={(text) => {
        typed.push(text);
      }}
      onRun={() => {
        ran.push("run");
      }}
      onRunAll={() => {
        ran.push("all");
      }}
    />,
  );

  document.body.append(page.container);
  t.onTestFinished(async () => {
    await page.unmount();
    page.container.remove();
  });
  const content = page.container.querySelector<HTMLElement>('[role="textbox"]');
  assert.ok(content, "the editor's text");

  return { content, handle, ran, typed };
};

describe("the SQL console's editor", () => {
  test("opens on the text it's given, labelled Query", async (t) => {
    const { content } = await show(t);
    assert.equal(content.getAttribute("aria-label"), "Query");
    assert.deepEqual(
      [...content.querySelectorAll(".cm-line")].map((line) => line.textContent),
      ["select nme", "from deals"],
    );
  });

  test("⌘↵ runs, ⇧⌘↵ runs everything, and neither changes the text", async (t) => {
    const { content, ran, typed } = await show(t);
    const mac = /Mac/u.test(navigator.platform);

    const press = async (shiftKey: boolean) => {
      await settled(() => {
        content.dispatchEvent(
          new KeyboardEvent("keydown", {
            bubbles: true,
            cancelable: true,
            ctrlKey: !mac,
            key: "Enter",
            metaKey: mac,
            shiftKey,
          }),
        );
      });
    };

    await press(false);
    await press(true);
    assert.deepEqual(ran, ["run", "all"]);
    assert.deepEqual(typed, []);
  });

  test("replaces a range as one edit, the caret after it; reads the selection back", async (t) => {
    const { handle, typed } = await show(t);
    await settled(() => handle.current?.replace(7, 10, "name"));
    assert.deepEqual(typed, ["select name\nfrom deals"]);
    assert.deepEqual(handle.current?.selection(), { from: 11, to: 11 });
  });

  test("points at an error's character, and at the end past it", async (t) => {
    const { content, handle } = await show(t);
    await settled(() => handle.current?.pointAt(8));
    assert.equal(document.activeElement === content, true, "the editor has focus");
    assert.equal(document.getSelection()?.toString(), "m");
    await settled(() => handle.current?.pointAt(99));
    assert.equal(document.getSelection()?.toString(), "");
  });
});
