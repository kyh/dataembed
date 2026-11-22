import { Debouncer } from "@tanstack/react-pacer/debouncer";
import {
  Decoration,
  EditorView,
  keymap,
  Prec,
  StateEffect,
  StateField,
  ViewPlugin,
  WidgetType,
} from "@uiw/react-codemirror";
import type { ViewUpdate } from "@uiw/react-codemirror";

interface Ghost {
  at: number;
  text: string;
}

const showGhost = StateEffect.define<Ghost | null>();

class GhostWidget extends WidgetType {
  readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }

  override eq(other: GhostWidget) {
    return other.text === this.text;
  }

  override toDOM() {
    const span = document.createElement("span");
    span.className = "cm-ghost-text";
    span.setAttribute("aria-hidden", "true");
    span.textContent = this.text;

    return span;
  }
}

const ghostField = StateField.define<Ghost | null>({
  create: () => null,
  provide: (field) =>
    EditorView.decorations.from(field, (ghost) =>
      ghost === null
        ? Decoration.none
        : Decoration.set([
            Decoration.widget({ side: 1, widget: new GhostWidget(ghost.text) }).range(ghost.at),
          ]),
    ),
  update: (ghost, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(showGhost)) {
        return effect.value;
      }
    }

    return transaction.docChanged || transaction.selection ? null : ghost;
  },
});

/** Asks what continues the text at the caret; aborted once the person types on. */
export type CompleteAt = (before: string, after: string, signal: AbortSignal) => Promise<string>;

const CONTEXT_BEFORE = 4000;
const CONTEXT_AFTER = 1000;

const accept = (view: EditorView) => {
  const ghost = view.state.field(ghostField, false);

  if (!ghost) {
    return false;
  }

  view.dispatch({
    changes: { from: ghost.at, insert: ghost.text },
    effects: showGhost.of(null),
    selection: { anchor: ghost.at + ghost.text.length },
    userEvent: "input.complete",
  });

  return true;
};

const dismiss = (view: EditorView) => {
  if (!view.state.field(ghostField, false)) {
    return false;
  }

  view.dispatch({ effects: showGhost.of(null) });

  return true;
};

const asking = (complete: CompleteAt, waitMs: number) =>
  ViewPlugin.define((view) => {
    let going: AbortController | null = null;

    const ask = async () => {
      const { doc, selection } = view.state;
      const { head } = selection.main;

      if (!view.hasFocus || !selection.main.empty || doc.length === 0) {
        return;
      }

      going?.abort();
      const controller = new AbortController();
      going = controller;
      const version = view.state.doc;

      try {
        const text = await complete(
          doc.sliceString(Math.max(0, head - CONTEXT_BEFORE), head),
          doc.sliceString(head, Math.min(doc.length, head + CONTEXT_AFTER)),
          controller.signal,
        );

        const still =
          view.state.doc === version &&
          view.state.selection.main.empty &&
          view.state.selection.main.head === head;

        if (!controller.signal.aborted && still && text !== "") {
          view.dispatch({ effects: showGhost.of({ at: head, text }) });
        }
      } catch {
        controller.abort();
      }
    };

    const debouncer = new Debouncer(() => ask(), { wait: waitMs });

    return {
      destroy: () => {
        debouncer.cancel();
        going?.abort();
      },
      update: (update: ViewUpdate) => {
        if (!update.docChanged) {
          if (update.selectionSet) {
            going?.abort();
            debouncer.cancel();
          }

          return;
        }

        going?.abort();

        const typed = update.transactions.some((transaction) =>
          transaction.isUserEvent("input.type"),
        );

        if (typed) {
          debouncer.maybeExecute();
        } else {
          debouncer.cancel();
        }
      },
    };
  });

/**
 * Ghost text: a pause in typing asks `complete` what follows the caret and shows it dimmed after
 * it; Tab takes it, Escape or any edit drops it.
 */
export const ghostText = (complete: CompleteAt, waitMs = 700) => [
  ghostField,
  asking(complete, waitMs),
  Prec.highest(
    keymap.of([
      { key: "Tab", run: accept },
      { key: "Escape", run: dismiss },
    ]),
  ),
  EditorView.domEventHandlers({ blur: (_event, view) => dismiss(view) }),
  EditorView.baseTheme({ ".cm-ghost-text": { opacity: "0.45", pointerEvents: "none" } }),
];
