"use client";

import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";

import { Button } from "@repo/ui/components/button";

const AlertDialog = <Payload,>({ ...props }: AlertDialogPrimitive.Root.Props<Payload>) => (
  <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
);

const AlertDialogContent = ({ ...props }: AlertDialogPrimitive.Popup.Props) => (
  <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal">
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      className="fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
    />
    <AlertDialogPrimitive.Popup
      data-slot="alert-dialog-content"
      className="fixed top-1/2 left-1/2 z-50 grid w-full max-w-xs min-w-0 -translate-x-1/2 -translate-y-1/2 gap-6 rounded-xl bg-popover p-6 text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-lg data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
      {...props}
    />
  </AlertDialogPrimitive.Portal>
);

const AlertDialogHeader = ({ ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-dialog-header"
    className="grid min-w-0 grid-rows-[auto_1fr] place-items-center gap-1.5 text-center sm:place-items-start sm:text-left"
    {...props}
  />
);

const AlertDialogFooter = ({ ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="alert-dialog-footer"
    className="flex min-w-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end"
    {...props}
  />
);

const AlertDialogTitle = ({ ...props }: AlertDialogPrimitive.Title.Props) => (
  <AlertDialogPrimitive.Title
    data-slot="alert-dialog-title"
    className="font-heading text-lg font-medium wrap-anywhere"
    {...props}
  />
);

const AlertDialogDescription = ({ ...props }: AlertDialogPrimitive.Description.Props) => (
  <AlertDialogPrimitive.Description
    data-slot="alert-dialog-description"
    className="text-sm text-balance wrap-anywhere text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground"
    {...props}
  />
);

const AlertDialogCancel = ({
  variant = "outline",
  size = "default",
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) => (
  <AlertDialogPrimitive.Close
    data-slot="alert-dialog-cancel"
    render={<Button variant={variant} size={size} />}
    {...props}
  />
);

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

/** What the dialog shows, and the only ways its outcome settles. */
interface AlertPrompt extends AlertOptions {
  readonly title: React.ReactNode;
  /** Begins the action, once. Null when there's nothing to wait for: the dialog closed confirmed. */
  readonly confirm: () => Promise<void> | null;
  /** Settles `dismissed`, unless the action has begun: then false, and the outcome is the action's. */
  readonly dismiss: () => boolean;
}

const handle = AlertDialogPrimitive.createHandle<AlertPrompt>();

/** The prompt on screen, until the dialog closes. */
let shown: AlertPrompt | null = null;

const closeIfShown = (prompt: AlertPrompt) => {
  if (shown === prompt) {
    handle.close();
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

/** Escape and Cancel dismiss an asking dialog; a running action's dialog stays. */
const onOpenChange = (open: boolean, details: AlertDialogPrimitive.Root.ChangeEventDetails) => {
  if (open) {
    return;
  }
  if (details.reason !== "imperative-action" && shown?.dismiss() === false) {
    details.cancel();
    return;
  }
  shown = null;
};

/**
 * Imperative global alert dialog: call `alertDialog.open(title, options)` from an event handler or
 * an effect, and await `outcome` on the handle it returns when the answer matters. Render
 * <GlobalAlertDialog /> once at the root: without it, nothing opens.
 */
export const alertDialog = {
  /** Shows the dialog at once, in place of any shown one; an asking one is `dismissed`. */
  open: (title: React.ReactNode, options: AlertOptions): AlertHandle => {
    let settle: (outcome: AlertOutcome) => void;
    // oxlint-disable-next-line promise/avoid-new -- settled by whichever ends the dialog first: the person, or its action
    const outcome = new Promise<AlertOutcome>((resolve) => {
      settle = resolve;
    });
    let begun = false;
    const prompt: AlertPrompt = {
      ...options,
      confirm: () => {
        if (begun) {
          return null;
        }
        begun = true;
        const { onClick } = options.action;
        if (!onClick) {
          settle("confirmed");
          closeIfShown(prompt);
          return null;
        }
        const run = async () => {
          settle(await getActionOutcome(onClick));
          closeIfShown(prompt);
        };
        return run();
      },
      dismiss: () => {
        if (!begun) {
          settle("dismissed");
        }
        return !begun;
      },
      title,
    };
    shown?.dismiss();
    shown = prompt;
    handle.openWithPayload(prompt);
    return {
      close: () => {
        if (shown === prompt) {
          prompt.dismiss();
          handle.close();
        }
      },
      outcome,
    };
  },
};

export const GlobalAlertDialog = () => {
  const [running, setRunning] = React.useState<AlertPrompt | null>(null);

  const confirm = async (prompt: AlertPrompt) => {
    const action = prompt.confirm();
    if (action) {
      setRunning(prompt);
      await action;
      setRunning((current) => (current === prompt ? null : current));
    }
  };

  return (
    <AlertDialog handle={handle} onOpenChange={onOpenChange}>
      {({ payload: prompt }) => (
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
                <AlertDialogCancel variant="ghost" disabled={running === prompt}>
                  {prompt.cancel?.label ?? "Cancel"}
                </AlertDialogCancel>
                <Button
                  variant={prompt.action.variant}
                  onClick={() => confirm(prompt)}
                  loading={running === prompt}
                >
                  {prompt.action.label}
                </Button>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
};
