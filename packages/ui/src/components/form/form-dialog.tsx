"use client";

import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";

import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { busyClose } from "@repo/ui/lib/busy-close";

interface FormDialogProps {
  /** While true it refuses to close (`busyClose`): its close button goes and Cancel is off. */
  busy?: boolean;
  /** The form's fields, between its title and its buttons. */
  children: ReactNode;
  className?: string;
  description: ReactNode;
  /** In place of the whole form once it has done its work. A `DialogClose` in it closes. */
  done?: ReactNode;
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
  /** In place of Cancel and `submit`; a `DialogClose` in it closes. */
  footer?: ReactNode;
  formClassName?: string;
  /** Once a close is accepted: what the form and its mutation held goes with it. */
  onClose: () => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => Promise<void> | void;
  open: boolean;
  submit?: ReactNode;
  title: ReactNode;
}

/** A dialog that is one form: its title, its fields, Cancel and a submit. */
export const FormDialog = ({ busy = false, onClose, onOpenChange, ...props }: FormDialogProps) => {
  const close = busyClose({
    busy,
    onClose: () => {
      onOpenChange(false);
      onClose();
    },
  });

  return (
    <Dialog open={props.open} {...close.root}>
      <DialogContent className={props.className} finalFocus={props.finalFocus} {...close.content}>
        {props.done ?? (
          <form
            className={cn("grid min-w-0 gap-6 *:min-w-0", props.formClassName)}
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              void props.onSubmit();
            }}
          >
            <DialogHeader>
              <DialogTitle className="pr-6">{props.title}</DialogTitle>
              <DialogDescription>{props.description}</DialogDescription>
            </DialogHeader>
            {props.children}
            <DialogFooter>
              {props.footer ?? (
                <>
                  <DialogClose
                    disabled={close.closeDisabled}
                    render={<Button type="button" variant="ghost" />}
                  >
                    Cancel
                  </DialogClose>
                  {props.submit}
                </>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
};
