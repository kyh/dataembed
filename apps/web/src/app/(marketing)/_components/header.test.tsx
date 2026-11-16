import { mount, pressEscape, settled, settledUntil } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";

// The header's call to action reads the session through better-auth's client, which keeps the
// `fetch` there was when it was made: stubbed, signed out, before the header loads.
mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(null)));
const { Header } = await import("./header");

/** The links of the open menu: those the bar shows from `lg` up stay in its own nav. */
const menuLink = (name: string) =>
  [...document.querySelectorAll('[role="dialog"] a')].find((link) => link.textContent === name);

describe("the site header's menu", () => {
  test("Escape closes the menu and gives focus back to the button that opened it", async (t) => {
    const page = await mount(<Header />);
    document.body.append(page.container);
    t.after(async () => {
      await page.unmount();
      page.container.remove();
    });
    const toggle = page.container.querySelector('button[aria-label="Open menu"]');
    assert.ok(toggle instanceof HTMLButtonElement, "the menu button");

    await settled(() => toggle.click());
    await settledUntil(() => menuLink("Docs") !== undefined);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    const docs = menuLink("Docs");
    assert.ok(docs instanceof HTMLAnchorElement);
    assert.ok(docs.closest("header") !== null, "the menu opens in the header, in the site's theme");
    await settled(() => docs.focus());
    // `ok`, not `equal`: a failed `equal` prints both elements, and with them the whole document.
    assert.ok(document.activeElement === docs, "focus is in the menu");

    await pressEscape();
    await settledUntil(() => menuLink("Docs") === undefined);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(document.activeElement === toggle, "focus is back on the menu button");
  });
});
