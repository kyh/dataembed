/** Dialogs on screen: a form being filled in, or a question not yet answered. */
const OPEN_DIALOG = '[role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])';

/** Textareas the person has typed into on this page (`trackTyping`). */
const typedIn = new WeakSet<EventTarget>();

/**
 * Starts noting which textareas the person types into. A textarea that only shows a saved value
 * (a record's description, a plugin setting) holds text the page can load again; one typed into,
 * such as a note not yet posted, may hold the only copy. Browser only; call once.
 */
export const trackTyping = (doc: Document = document) => {
  doc.addEventListener(
    "input",
    (event) => {
      if (event.target instanceof HTMLTextAreaElement) {
        typedIn.add(event.target);
      }
    },
    { capture: true },
  );
};

/**
 * A control the person is typing in or choosing with: `:read-write` matches text inputs and
 * textareas that are neither read-only nor disabled, and contenteditable elements.
 */
const isEditing = (element: Element | null) =>
  element !== null && (element.matches(":read-write") || element.matches("select:enabled"));

/** A textarea holding text the person wrote and hasn't sent yet, such as a note. */
const holdsTypedText = (textarea: HTMLTextAreaElement) =>
  typedIn.has(textarea) && !textarea.readOnly && !textarea.disabled && textarea.value.trim() !== "";

/**
 * True when leaving the page now would throw away something the person is doing: a dialog is
 * open, they are in an editable field, or a textarea they typed into still holds text. Browser
 * only.
 */
export const hasUnsavedWork = (doc: Document = document): boolean =>
  doc.querySelector(OPEN_DIALOG) !== null ||
  isEditing(doc.activeElement) ||
  [...doc.querySelectorAll("textarea")].some(holdsTypedText);
