/** How much of the conversation shows over the chat bar's row: its `peek` or its `full` length. */
export type BarOpen = "full" | "peek";

/** `folded` is the row alone, and keeps what it folded from: that stays put while it folds. */
export type BarState = { from: BarOpen; kind: "folded" } | { kind: BarOpen };

/**
 * What happens to the bar: a message was `sent`, the copilot was `asked` from a page, the person
 * `expanded` or `folded` the conversation, or `toggled` it from the keyboard.
 */
export type BarEvent = "asked" | "expanded" | "folded" | "sent" | "toggled";

export const FOLDED_BAR: BarState = { from: "peek", kind: "folded" };

/** The conversation as it shows, or as it last showed while the bar is folded. */
export const shownIn = (bar: BarState) => (bar.kind === "folded" ? bar.from : bar.kind);

/** An event that changes nothing gives back the same state, so nothing renders for it. */
export const barReducer: (bar: BarState, event: BarEvent) => BarState = (bar, event) => {
  switch (event) {
    case "asked":
    case "expanded": {
      return bar.kind === "full" ? bar : { kind: "full" };
    }

    case "folded": {
      return bar.kind === "folded" ? bar : { from: bar.kind, kind: "folded" };
    }

    case "sent": {
      return bar.kind === "folded" ? { kind: "peek" } : bar;
    }

    case "toggled": {
      return barReducer(bar, bar.kind === "folded" ? "expanded" : "folded");
    }

    default: {
      const exhaustive: never = event;
      throw new Error(`Unhandled: ${String(exhaustive)}`);
    }
  }
};
