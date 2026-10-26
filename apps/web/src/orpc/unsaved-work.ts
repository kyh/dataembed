/*
 * What leaving the page now would throw away, for a tab that turns out to be stale
 * (`createStaleTabGuard`): something typed, or a dialog that is open. The checks only read the
 * page, through the small `PageState` and `TextField` shapes a DOM document and its inputs
 * have, so they run in tests without one.
 */

/** Why leaving now would lose something: text the person typed, or only a dialog left open. */
export type UnsavedWork = "open" | "typed";

/** Dialogs and popovers on screen: a form being filled in, or a question not yet answered. */
const OPEN_DIALOG = '[role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])';

/**
 * Editable: text inputs and textareas that are neither read-only nor disabled, and
 * contenteditable elements.
 */
export const EDITABLE = ":read-write";

/**
 * Fields whose text isn't work to keep: search boxes (a query, typed again in a moment), and
 * inputs that hold no typed text at all.
 */
export const UNTRACKED_FIELDS =
  'input[type="search" i], input[type="hidden" i], input[type="checkbox" i], input[type="radio" i], [role="searchbox"], [role="search"] *';

/** What this module reads of an element; a DOM one has it. */
export interface PageElement {
  /** `Element.matches`. */
  matches: (selectors: string) => boolean;
}

/** What this module reads of an input or textarea; a DOM one has it all. */
export interface TextField extends PageElement {
  readonly isConnected: boolean;
  readonly value: string;
}

/** What this module reads of the page; a DOM `Document` has it all. */
export interface PageState {
  readonly activeElement: PageElement | null;
  querySelector: (selectors: string) => PageElement | null;
}

/** Notes what the person types into text fields (`trackTyping` feeds it the page's events). */
export interface TypingTracker {
  /** A field got focus: the value it holds is where the person's typing starts from. */
  focused: (field: TextField) => void;
  /** True while a field still on the page holds text the person typed (`TypingTracker`). */
  holdsTypedText: () => boolean;
  /** The person typed into a field. */
  typed: (field: TextField) => void;
}

/**
 * A field holds unsaved typing while it is on the page and editable, isn't a search box, and
 * holds text other than what it held when the person started typing. A field that only shows
 * a saved value (a record's description, a plugin setting) and was never typed into holds
 * nothing to keep: the page can load it again.
 */
export const createTypingTracker = (): TypingTracker => {
  /** Each field's value when the person last started typing in it. */
  const startedFrom = new WeakMap<TextField, string>();
  /** Fields typed into; strongly held, so they are dropped once they leave the page. */
  const typedIn = new Set<TextField>();

  const holdsTyping = (field: TextField) =>
    field.isConnected &&
    field.matches(EDITABLE) &&
    !field.matches(UNTRACKED_FIELDS) &&
    field.value.trim() !== "" &&
    field.value !== startedFrom.get(field);

  const dropGone = () => {
    for (const field of typedIn) {
      if (!field.isConnected) {
        typedIn.delete(field);
      }
    }
  };

  return {
    focused: (field) => {
      // Back in a field that still holds their typing, it still starts from the old value: a
      // blur and a refocus don't make the text saved.
      if (!(typedIn.has(field) && holdsTyping(field))) {
        startedFrom.set(field, field.value);
        typedIn.delete(field);
      }
    },
    holdsTypedText: () => {
      dropGone();
      return [...typedIn].some(holdsTyping);
    },
    typed: (field) => {
      dropGone();
      typedIn.add(field);
    },
  };
};

/** This page's tracker (`trackTyping`). */
const typing = createTypingTracker();

const asTextField = (target: EventTarget | null): TextField | null =>
  target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ? target : null;

/** Starts noting what the person types into the page's text fields. Browser only; call once. */
export const trackTyping = (doc: Document = document, tracker: TypingTracker = typing) => {
  doc.addEventListener(
    "focusin",
    (event) => {
      const field = asTextField(event.target);
      if (field !== null) {
        tracker.focused(field);
      }
    },
    { capture: true },
  );
  doc.addEventListener(
    "input",
    (event) => {
      const field = asTextField(event.target);
      if (field !== null) {
        tracker.typed(field);
      }
    },
    { capture: true },
  );
};

/** A control the person is typing in or choosing with. */
const isEditing = (element: PageElement | null) =>
  element !== null && (element.matches(EDITABLE) || element.matches("select:enabled"));

/**
 * What leaving the page now would throw away: `"typed"` when the person is in an editable field
 * or a field still holds text they typed (`createTypingTracker`); `"open"` when only a dialog or
 * popover is open; null when nothing would be lost.
 */
export const unsavedWork = (
  page: PageState = document,
  tracker: TypingTracker = typing,
): UnsavedWork | null => {
  if (isEditing(page.activeElement) || tracker.holdsTypedText()) {
    return "typed";
  }
  return page.querySelector(OPEN_DIALOG) === null ? null : "open";
};
