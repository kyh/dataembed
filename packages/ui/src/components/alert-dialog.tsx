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

/** What one `open` call asks: a new object per call, so it names that dialog. */
type AlertPrompt = AlertOptions & { title: React.ReactNode };

interface Shown {
  readonly prompt: AlertPrompt;
  /** Its action has begun: only the action's end settles it now. */
  readonly running: boolean;
  readonly settle: (outcome: AlertOutcome) => void;
}

const handle = AlertDialogPrimitive.createHandle<Shown>();

/**
 * The dialog shown, or null. The handle can't say which call it shows, and ignores calls until its
 * root mounts; the root shows this then.
 */
let current: Shown | null = null;

const show = (shown: Shown) => {
  current = shown;
  handle.openWithPayload(shown);
};

/** Hides `prompt` if it is the one shown, settling it `dismissed` if its action hasn't begun. */
const hide = (prompt: AlertPrompt) => {
  if (current?.prompt !== prompt) {
    return;
  }
  if (!current.running) {
    current.settle("dismissed");
  }
  current = null;
  if (handle.isOpen) {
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

const confirm = async (prompt: AlertPrompt) => {
  if (current?.prompt !== prompt || current.running) {
    return;
  }
  const { settle } = current;
  const { onClick } = prompt.action;
  if (onClick) {
    show({ prompt, running: true, settle });
    settle(await getActionOutcome(onClick));
  } else {
    settle("confirmed");
  }
  // Settled already, so hiding dismisses nothing; one opened over it stays.
  hide(prompt);
};

/**
 * Imperative global alert dialog: call `alertDialog.open(title, options)` from anywhere, and await
 * `outcome` on the handle it returns when the answer matters. Render <GlobalAlertDialog /> once at
 * the root.
 */
export const alertDialog = {
  /** Shows the dialog at once, in place of any shown one; an asking one is `dismissed`. */
  open: (title: React.ReactNode, options: AlertOptions): AlertHandle => {
    const prompt: AlertPrompt = { ...options, title };
    // A running dialog's outcome stays its action's.
    if (current?.running === false) {
      current.settle("dismissed");
    }
    // oxlint-disable-next-line promise/avoid-new -- settled by whichever choice or call ends the dialog
    const outcome = new Promise<AlertOutcome>((resolve) => {
      show({ prompt, running: false, settle: resolve });
    });
    return { close: () => hide(prompt), outcome };
  },
};

/** Escape cancels only while asking: a running action's dialog stays. */
const onOpenChange = (open: boolean, details: AlertDialogPrimitive.Root.ChangeEventDetails) => {
  if (open || !current) {
    return;
  }
  if (current.running) {
    details.cancel();
    return;
  }
  current.settle("dismissed");
  current = null;
};

/** Once its dialog is gone it stays for the exit animation, and its buttons do nothing. */
const AlertBody = ({ prompt, running }: Shown) => (
  <>
    <AlertDialogHeader>
      <AlertDialogTitle>{prompt.title}</AlertDialogTitle>
    </AlertDialogHeader>
    {prompt.description && <AlertDialogDescription>{prompt.description}</AlertDialogDescription>}
    <AlertDialogFooter>
      <Button variant="ghost" onClick={() => hide(prompt)} disabled={running}>
        {prompt.cancel?.label ?? "Cancel"}
      </Button>
      <Button variant={prompt.action.variant} onClick={() => confirm(prompt)} loading={running}>
        {prompt.action.label}
      </Button>
    </AlertDialogFooter>
  </>
);

export const GlobalAlertDialog = () => {
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- keeps the handle in step with a dialog opened before this root attached to it, a call the handle ignored
  React.useEffect(() => {
    if (current) {
      handle.openWithPayload(current);
    }
  }, []);

  return (
    <AlertDialog handle={handle} onOpenChange={onOpenChange}>
      {({ payload }) => (
        <AlertDialogContent finalFocus={payload?.prompt.finalFocus}>
          {payload ? <AlertBody {...payload} /> : null}
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
};
