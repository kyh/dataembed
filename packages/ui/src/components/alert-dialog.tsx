"use client";

import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";

import { cn } from "cn";
import { Button } from "@repo/ui/components/button";

const AlertDialog = ({ ...props }: AlertDialogPrimitive.Root.Props) => (
  <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
);

const AlertDialogTrigger = ({ ...props }: AlertDialogPrimitive.Trigger.Props) => (
  <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
);

const AlertDialogPortal = ({ ...props }: AlertDialogPrimitive.Portal.Props) => (
  <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
);

const AlertDialogOverlay = ({ className, ...props }: AlertDialogPrimitive.Backdrop.Props) => (
  <AlertDialogPrimitive.Backdrop
    data-slot="alert-dialog-overlay"
    className={cn(
      "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
      className,
    )}
    {...props}
  />
);

const AlertDialogContent = ({
  className,
  size = "default",
  ...props
}: AlertDialogPrimitive.Popup.Props & {
  size?: "default" | "sm";
}) => (
  <AlertDialogPortal>
    <AlertDialogOverlay />
    <AlertDialogPrimitive.Popup
      data-slot="alert-dialog-content"
      data-size={size}
      className={cn(
        "group/alert-dialog-content fixed top-1/2 left-1/2 z-50 grid w-full min-w-0 -translate-x-1/2 -translate-y-1/2 gap-6 rounded-xl bg-popover p-6 text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-lg data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
        className,
      )}
      {...props}
    />
  </AlertDialogPortal>
);

const AlertDialogHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-dialog-header"
    className={cn(
      "grid min-w-0 grid-rows-[auto_1fr] place-items-center gap-1.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-6 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
      className,
    )}
    {...props}
  />
);

const AlertDialogFooter = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-dialog-footer"
    className={cn(
      "flex min-w-0 flex-col-reverse gap-2 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end",
      className,
    )}
    {...props}
  />
);

const AlertDialogMedia = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-dialog-media"
    className={cn(
      "mb-2 inline-flex size-16 items-center justify-center rounded-md bg-muted sm:group-data-[size=default]/alert-dialog-content:row-span-2 *:[svg:not([class*='size-'])]:size-8",
      className,
    )}
    {...props}
  />
);

const AlertDialogTitle = ({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) => (
  <AlertDialogPrimitive.Title
    data-slot="alert-dialog-title"
    className={cn(
      "font-heading text-lg font-medium wrap-anywhere sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
      className,
    )}
    {...props}
  />
);

const AlertDialogDescription = ({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) => (
  <AlertDialogPrimitive.Description
    data-slot="alert-dialog-description"
    className={cn(
      "text-sm text-balance wrap-anywhere text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
      className,
    )}
    {...props}
  />
);

const AlertDialogCancel = ({
  className,
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) => (
  <AlertDialogPrimitive.Close
    data-slot="alert-dialog-cancel"
    className={cn(className)}
    render={<Button variant={variant} size={size} />}
    {...props}
  />
);

export {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
};

/** What `alertDialog.open` asks. */
export interface AlertOptions {
  action: {
    label: React.ReactNode;
    /**
     * Runs once, while the dialog shows it running; the dialog closes when it settles. It reports
     * its own failure.
     */
    onClick?: () => void | Promise<void>;
    /** `destructive` for an action that deletes, removes or revokes something. */
    variant?: "default" | "destructive";
  };
  cancel?: { label: React.ReactNode };
  description?: React.ReactNode;
  /** Where focus goes once the dialog closes, when the control that opened it may be gone. */
  finalFocus?: React.RefObject<HTMLElement | null>;
}

/**
 * How a dialog ended. `confirmed`: its action ran to completion, or it had none. `failed`: its
 * action threw (and reported why). `dismissed`: it went before its action began (Cancel, Escape,
 * another dialog opened over it, or its handle's `close()`).
 */
export type AlertOutcome = "confirmed" | "failed" | "dismissed";

export interface AlertHandle {
  /**
   * Settles exactly once and never rejects. Once the action has begun, it waits for the action
   * even if the dialog is hidden.
   */
  readonly outcome: Promise<AlertOutcome>;
  /**
   * Hides this dialog and no other: a no-op once it is gone or replaced. Mid-action it hides, and
   * the outcome stays the action's. A plain closure, so it can be an abort listener.
   */
  readonly close: () => void;
}

type AlertPrompt = AlertOptions & { title: React.ReactNode };

interface Closed {
  readonly kind: "closed";
  /** The content of the dialog last shown, kept for its exit animation. */
  readonly last: AlertPrompt | null;
}

/** What the dialog shows. Only an asking dialog takes choices. */
type AlertView =
  | Closed
  | {
      readonly cancel: () => void;
      readonly confirm: () => void;
      readonly kind: "asking";
      readonly prompt: AlertPrompt;
    }
  | { readonly kind: "running"; readonly prompt: AlertPrompt };

type AlertState =
  | Closed
  | { readonly id: number; readonly kind: "asking"; readonly prompt: AlertPrompt }
  | { readonly id: number; readonly kind: "running"; readonly prompt: AlertPrompt };

type AlertEvent =
  | { readonly id: number; readonly prompt: AlertPrompt; readonly type: "open" }
  | { readonly id: number; readonly type: "cancel" | "close" | "confirm" }
  | {
      readonly id: number;
      readonly outcome: "confirmed" | "failed";
      readonly type: "settled";
    };

type AlertEffect =
  | { readonly id: number; readonly kind: "run"; readonly onClick: () => void | Promise<void> }
  | { readonly id: number; readonly kind: "settle"; readonly outcome: AlertOutcome };

interface AlertStep {
  readonly effects: readonly AlertEffect[];
  readonly state: AlertState;
}

const NO_EFFECTS: readonly AlertEffect[] = [];

const closeOver = (prompt: AlertPrompt): Closed => ({ kind: "closed", last: prompt });

/** The dialog `id` names, while it shows. */
const getShown = (state: AlertState, id: number) =>
  state.kind !== "closed" && state.id === id ? state : null;

/** Any event this doesn't list for the state it's in returns the same state and no effects. */
const step = (state: AlertState, event: AlertEvent): AlertStep => {
  const unchanged = { effects: NO_EFFECTS, state };
  const shown = getShown(state, event.id);
  switch (event.type) {
    case "open": {
      const next: AlertState = { id: event.id, kind: "asking", prompt: event.prompt };
      // A running dialog's outcome stays its action's.
      return state.kind === "asking"
        ? { effects: [{ id: state.id, kind: "settle", outcome: "dismissed" }], state: next }
        : { effects: NO_EFFECTS, state: next };
    }
    case "confirm": {
      if (shown?.kind !== "asking") {
        return unchanged;
      }
      const { onClick } = shown.prompt.action;
      return onClick
        ? {
            effects: [{ id: shown.id, kind: "run", onClick }],
            state: { id: shown.id, kind: "running", prompt: shown.prompt },
          }
        : {
            effects: [{ id: shown.id, kind: "settle", outcome: "confirmed" }],
            state: closeOver(shown.prompt),
          };
    }
    case "cancel":
    case "close": {
      if (!shown || (event.type === "cancel" && shown.kind === "running")) {
        return unchanged;
      }
      return shown.kind === "asking"
        ? {
            effects: [{ id: shown.id, kind: "settle", outcome: "dismissed" }],
            state: closeOver(shown.prompt),
          }
        : { effects: NO_EFFECTS, state: closeOver(shown.prompt) };
    }
    case "settled": {
      return {
        effects: [{ id: event.id, kind: "settle", outcome: event.outcome }],
        state: shown?.kind === "running" ? closeOver(shown.prompt) : state,
      };
    }
    default: {
      return event satisfies never;
    }
  }
};

const getActionOutcome = async (
  onClick: () => void | Promise<void>,
): Promise<"confirmed" | "failed"> => {
  try {
    await onClick();
    return "confirmed";
  } catch {
    // The action reports its own failure (its mutation's onError); the dialog just closes.
    return "failed";
  }
};

const INITIAL_STATE: Closed = { kind: "closed", last: null };

interface AlertStore {
  listeners: Set<() => void>;
  nextId: number;
  resolvers: Map<number, (outcome: AlertOutcome) => void>;
  state: AlertState;
  view: AlertView;
}

const store: AlertStore = {
  listeners: new Set(),
  nextId: 0,
  resolvers: new Map(),
  state: INITIAL_STATE,
  view: INITIAL_STATE,
};

type Send = (event: AlertEvent) => void;

const runAction = async (id: number, onClick: () => void | Promise<void>, send: Send) => {
  send({ id, outcome: await getActionOutcome(onClick), type: "settled" });
};

const perform = (effect: AlertEffect, send: Send) => {
  switch (effect.kind) {
    case "run": {
      void runAction(effect.id, effect.onClick, send);
      return;
    }
    case "settle": {
      store.resolvers.get(effect.id)?.(effect.outcome);
      store.resolvers.delete(effect.id);
      return;
    }
    default: {
      return effect satisfies never;
    }
  }
};

const getView = (state: AlertState, send: Send): AlertView => {
  switch (state.kind) {
    case "closed": {
      return state;
    }
    case "asking": {
      const { id, prompt } = state;
      return {
        cancel: () => send({ id, type: "cancel" }),
        confirm: () => send({ id, type: "confirm" }),
        kind: "asking",
        prompt,
      };
    }
    case "running": {
      return { kind: "running", prompt: state.prompt };
    }
    default: {
      return state satisfies never;
    }
  }
};

/** Shows the new state, then performs its effects: an outcome resolves once its dialog let go. */
const dispatch: Send = (event) => {
  const { effects, state } = step(store.state, event);
  if (state !== store.state) {
    store.state = state;
    store.view = getView(state, dispatch);
    for (const listener of store.listeners) {
      listener();
    }
  }
  for (const effect of effects) {
    perform(effect, dispatch);
  }
};

/**
 * Imperative global alert dialog: call `alertDialog.open(title, options)` from anywhere, and await
 * `outcome` on the handle it returns when the answer matters. Render <GlobalAlertDialog /> once at
 * the root.
 */
export const alertDialog = {
  getSnapshot: (): AlertView => store.view,
  /** Shows the dialog at once, in place of any shown one; an asking one is `dismissed`. */
  open: (title: React.ReactNode, options: AlertOptions): AlertHandle => {
    store.nextId += 1;
    const id = store.nextId;
    // oxlint-disable-next-line promise/avoid-new -- the store's dispatch settles it, from whichever event ends the dialog
    const outcome = new Promise<AlertOutcome>((resolve) => {
      store.resolvers.set(id, resolve);
    });
    dispatch({ id, prompt: { ...options, title }, type: "open" });
    return { close: () => dispatch({ id, type: "close" }), outcome };
  },
  subscribe: (listener: () => void) => {
    store.listeners.add(listener);
    return () => {
      store.listeners.delete(listener);
    };
  },
};

export const GlobalAlertDialog = () => {
  const view = React.useSyncExternalStore(
    alertDialog.subscribe,
    alertDialog.getSnapshot,
    alertDialog.getSnapshot,
  );
  const prompt = view.kind === "closed" ? view.last : view.prompt;

  // Escape and the backdrop cancel only while asking: a running action's dialog stays.
  const onOpenChange = (open: boolean) => {
    if (!open && view.kind === "asking") {
      view.cancel();
    }
  };

  return (
    <AlertDialog open={view.kind !== "closed"} onOpenChange={onOpenChange}>
      <AlertDialogContent finalFocus={prompt?.finalFocus}>
        {prompt ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{prompt.title}</AlertDialogTitle>
            </AlertDialogHeader>
            {prompt.description && (
              <AlertDialogDescription>{prompt.description}</AlertDialogDescription>
            )}
            <AlertDialogFooter>
              <Button
                variant={prompt.action.variant}
                onClick={view.kind === "asking" ? view.confirm : undefined}
                loading={view.kind === "running"}
              >
                {prompt.action.label}
              </Button>
              <Button
                variant="secondary"
                onClick={view.kind === "asking" ? view.cancel : undefined}
                disabled={view.kind !== "asking"}
              >
                {prompt.cancel?.label ?? "Cancel"}
              </Button>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  );
};
