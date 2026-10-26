import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { PageState, TextField, TypingTracker } from "./unsaved-work";
import { createTypingTracker, EDITABLE, UNTRACKED_FIELDS, unsavedWork } from "./unsaved-work";

/** An input or textarea as the tracker sees it. */
interface FakeField extends TextField {
  editable: boolean;
  isConnected: boolean;
  /** A search box, or an input that holds no typed text. */
  untracked: boolean;
  value: string;
}

const field = (value = "", overrides: Partial<Pick<FakeField, "untracked">> = {}): FakeField => {
  const fake: FakeField = {
    editable: true,
    isConnected: true,
    matches: (selectors) => {
      if (selectors === EDITABLE) {
        return fake.editable;
      }
      return selectors === UNTRACKED_FIELDS && fake.untracked;
    },
    untracked: false,
    value,
    ...overrides,
  };
  return fake;
};

/** The person focuses `target`, types `text` over what it held, and moves on. */
const typeInto = (tracker: TypingTracker, target: FakeField, text: string) => {
  tracker.focused(target);
  target.value = text;
  tracker.typed(target);
};

/** A page with focus on a button (or nothing), and a dialog open or not. */
const page = ({ dialog = false, focus = "button" } = {}): PageState => ({
  activeElement: { matches: (selectors) => focus === "field" && selectors === EDITABLE },
  querySelector: () => (dialog ? { matches: () => true } : null),
});

describe("unsavedWork", () => {
  test("nothing typed, nothing open: nothing to lose", () => {
    assert.equal(unsavedWork(page(), createTypingTracker()), null);
  });

  test("a field with focus counts as typed", () => {
    assert.equal(unsavedWork(page({ focus: "field" }), createTypingTracker()), "typed");
  });

  test("an input typed into still counts once focus moved on (Save clicked)", () => {
    const tracker = createTypingTracker();
    const model = field("anthropic/claude-saved");
    typeInto(tracker, model, "anthropic/claude-typed-by-hand");
    assert.equal(unsavedWork(page(), tracker), "typed");
  });

  test("and still counts after a blur and a refocus", () => {
    const tracker = createTypingTracker();
    const name = field("Acme");
    typeInto(tracker, name, "Acme Labs");
    tracker.focused(name);
    assert.equal(unsavedWork(page(), tracker), "typed");
  });

  test("an input typed back to its value at focus doesn't", () => {
    const tracker = createTypingTracker();
    const name = field("Acme");
    typeInto(tracker, name, "Acme Labs");
    name.value = "Acme";
    tracker.typed(name);
    assert.equal(unsavedWork(page(), tracker), null);
  });

  test("an emptied field doesn't", () => {
    const tracker = createTypingTracker();
    const note = field("");
    typeInto(tracker, note, "  ");
    assert.equal(unsavedWork(page(), tracker), null);
  });

  test("a search box doesn't", () => {
    const tracker = createTypingTracker();
    typeInto(tracker, field("", { untracked: true }), "acme");
    assert.equal(unsavedWork(page(), tracker), null);
  });

  test("a textarea showing a saved value that was never typed in doesn't", () => {
    const tracker = createTypingTracker();
    const description = field("A long saved description.");
    tracker.focused(description);
    assert.equal(unsavedWork(page(), tracker), null);
  });

  test("a field typed into that left the page, or became read-only, doesn't", () => {
    const tracker = createTypingTracker();
    const gone = field("");
    typeInto(tracker, gone, "draft");
    gone.isConnected = false;
    const locked = field("");
    typeInto(tracker, locked, "draft");
    locked.editable = false;
    assert.equal(unsavedWork(page(), tracker), null);
  });

  test("an open dialog with nothing typed counts as open; typing in it as typed", () => {
    const tracker = createTypingTracker();
    assert.equal(unsavedWork(page({ dialog: true }), tracker), "open");
    typeInto(tracker, field(""), "Acme");
    assert.equal(unsavedWork(page({ dialog: true }), tracker), "typed");
  });
});
