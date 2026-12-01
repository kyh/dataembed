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
import type { Transaction, ViewUpdate } from "@uiw/react-codemirror";

import type { GhostOffer } from "./ghost-offer.ts";
import { askedBefore, ghostOfReply, offerTypedAlong } from "./ghost-offer.ts";

const showGhost = StateEffect.define<GhostOffer | null>();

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

const typedAlong = (ghost: GhostOffer, transaction: Transaction) => {
  const { newDoc, newSelection } = transaction;
  const { empty, head } = newSelection.main;

  if (!empty) {
    return null;
  }

  const before = newDoc.sliceString(0, head);
  const after = newDoc.sliceString(head);
  const text = offerTypedAlong(ghost, before, after);

  return text === null ? null : { after, at: head, before, text };
};

const ghostField = StateField.define<GhostOffer | null>({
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

    if (ghost === null) {
      return null;
    }

    if (transaction.docChanged) {
      return typedAlong(ghost, transaction);
    }

    return transaction.selection ? null : ghost;
  },
});

/** Asks what continues the text at the caret; aborted once the person types on or moves. */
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

const TYPING_PAUSE_MS = 150;

const asking = (complete: CompleteAt, isWord: (word: string) => boolean) =>
  ViewPlugin.define((view) => {
    let going: AbortController | null = null;

    const ask = async (explicit: boolean) => {
      const { doc, selection } = view.state;
      const { head } = selection.main;

      if (!view.hasFocus || !selection.main.empty || doc.length === 0) {
        return;
      }

      going?.abort();
      const controller = new AbortController();
      going = controller;
      const version = view.state.doc;
      const before = doc.sliceString(0, head);
      const after = doc.sliceString(head);

      try {
        const reply = await complete(
          askedBefore(before.slice(-CONTEXT_BEFORE), explicit),
          after.slice(0, CONTEXT_AFTER),
          controller.signal,
        );

        const still =
          view.state.doc === version &&
          view.state.selection.main.empty &&
          view.state.selection.main.head === head;

        const text = ghostOfReply(reply, { after, before, explicit, isWord });

        if (!controller.signal.aborted && still && text !== null) {
          view.dispatch({ effects: showGhost.of({ after, at: head, before, text }) });
        }
      } catch {
        controller.abort();
      }
    };

    const debouncer = new Debouncer(
      async () => {
        await ask(false);
      },
      { wait: TYPING_PAUSE_MS },
    );

    return {
      askNow: () => {
        debouncer.cancel();
        void ask(true);
      },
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

        if (typed && update.state.field(ghostField, false) === null) {
          debouncer.maybeExecute();
        } else {
          debouncer.cancel();
        }
      },
    };
  });

/**
 * Ghost text: a pause in typing asks `complete` what follows the caret and shows it dimmed after
 * it, cut to the caret's statement, kept while what's typed matches it. `trigger` asks at once;
 * Tab takes it, Escape, a caret move or any other edit drops it.
 */
export const ghostText = (
  complete: CompleteAt,
  { isWord, trigger }: { isWord: (word: string) => boolean; trigger: string },
) => {
  const asker = asking(complete, isWord);

  const askNow = (view: EditorView) => {
    const plugin = view.plugin(asker);
    plugin?.askNow();

    return plugin !== null;
  };

  return [
    ghostField,
    asker,
    Prec.highest(
      keymap.of([
        { key: "Tab", run: accept },
        { key: "Escape", run: dismiss },
        { key: trigger, run: askNow },
      ]),
    ),
    EditorView.domEventHandlers({ blur: (_event, view) => dismiss(view) }),
    EditorView.baseTheme({ ".cm-ghost-text": { opacity: "0.45", pointerEvents: "none" } }),
  ];
};
