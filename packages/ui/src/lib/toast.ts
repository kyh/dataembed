import { Toast } from "@base-ui/react/toast";
import type { ReactNode } from "react";

export type ToastTone = "error" | "info" | "loading" | "message" | "success" | "warning";

export interface ToastOptions {
  /** A button that answers the toast and closes it, unless its handler prevents the default. */
  action?: { label: string; onClick: (event: { preventDefault: () => void }) => void };
  description?: ReactNode;
  /** How long it stays, in milliseconds. `Infinity` keeps it until it is closed. */
  duration?: number;
  /** A toast shown under an id takes the place of the last one with it. */
  id?: string;
}

const ON_SCREEN_MS = 4000;

/** What `Toaster` renders from. Call `toast` to show one. */
export const toastManager = Toast.createToastManager<{ words: string }>();

const timeoutOf = (tone: ToastTone, duration: number) =>
  tone === "loading" || !Number.isFinite(duration) ? 0 : duration;

const show =
  (tone: ToastTone) =>
  (title: string, { action, description, duration = ON_SCREEN_MS, id }: ToastOptions = {}) => {
    const shown = toastManager.add({
      actionProps: action && {
        children: action.label,
        onClick: (event) => {
          action.onClick(event);

          if (!event.defaultPrevented) {
            toastManager.close(shown);
          }
        },
      },
      data: { words: `${tone} ${title}` },
      description,
      id,
      priority: tone === "error" ? "high" : "low",
      timeout: timeoutOf(tone, duration),
      title,
      type: tone,
    });

    return shown;
  };

/** Shows a short message over the page, from anywhere: `toast.success("Saved")`. */
export const toast = {
  dismiss: (id: string) => {
    toastManager.close(id);
  },
  error: show("error"),
  info: show("info"),
  loading: show("loading"),
  message: show("message"),
  success: show("success"),
  warning: show("warning"),
};
