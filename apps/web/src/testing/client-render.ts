import "./browser";

import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";

const UNTIL_TIMEOUT_MS = 5000;

/** Runs `change` as an event would, then waits for what it set off: renders, effects, promises. */
export const settled = async (change: () => void = () => null) => {
  await act(async () => {
    change();
    await setTimeout(0);
  });
};

/**
 * Settles until `done` holds. React shows what a read suspended on a moment after it answers, and
 * an answer over the network takes as long as it takes.
 */
export const settledUntil = async (
  done: () => boolean,
  deadline = Date.now() + UNTIL_TIMEOUT_MS,
) => {
  if (done()) {
    return;
  }
  assert.ok(Date.now() < deadline, `not settled after ${UNTIL_TIMEOUT_MS} ms`);
  await settled();
  await settledUntil(done, deadline);
};

/** Clicks an element, as a person would, and waits for what that set off. */
export const click = (element: Element | null | undefined) =>
  settled(() => {
    assert.ok(element instanceof HTMLElement, "the element to click");
    element.click();
  });

/** The items of the open menu (it portals into the document's body). */
export const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')];

/** Renders `ui` as a browser does, effects and all. Import this before anything else. */
export const mount = async (ui: ReactNode) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (next: ReactNode) => settled(() => root.render(next));
  await render(ui);
  return { container, render, unmount: () => settled(() => root.unmount()) };
};
