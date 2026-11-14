import { mount, settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TestContext } from "node:test";
import { createRef } from "react";

import type { SqlEditorHandle } from "./sql-editor";
import { SqlEditor } from "./sql-editor";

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
      onChange={(text) => typed.push(text)}
      onRun={() => ran.push("run")}
    />,
  );
  // Focus and the selection need the editor in the document.
  document.body.append(page.container);
  t.after(async () => {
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

  test("⌘↵ or Ctrl+↵ runs, and leaves the text as it was", async (t) => {
    const { content, ran, typed } = await show(t);
    const mac = /Mac/u.test(navigator.platform);
    await settled(() =>
      content.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: !mac,
          key: "Enter",
          metaKey: mac,
        }),
      ),
    );
    assert.deepEqual(ran, ["run"]);
    assert.deepEqual(typed, []);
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
