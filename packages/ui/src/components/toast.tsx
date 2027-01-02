"use client";

import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { Button } from "@repo/ui/components/button";
import { toastManager } from "@repo/ui/lib/toast";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { AnimatePresence, domAnimation, LazyMotion, MotionConfig } from "motion/react";
import * as m from "motion/react-m";
import * as React from "react";

const DRAW = { duration: 0.34, ease: [0.22, 1, 0.36, 1] } as const;

const ToastViewport = ({ className, ...props }: ToastPrimitive.Viewport.Props) => (
  <ToastPrimitive.Viewport
    data-slot="toast-viewport"
    className={cn(
      "fixed inset-x-4 bottom-[calc(var(--control)+2.5rem+env(safe-area-inset-bottom))] z-100 mx-auto max-w-89 outline-none transition-[bottom] duration-200 ease-enter max-xl:in-[body:has([data-slot=action-bar])]:bottom-[calc(var(--control)+6rem+env(safe-area-inset-bottom))] lg:right-6 lg:left-auto lg:w-full",
      className,
    )}
    {...props}
  />
);

const Toast = ({ className, ...props }: ToastPrimitive.Root.Props) => (
  <ToastPrimitive.Root
    data-slot="toast"
    className={cn(
      "group/toast toast-stack absolute inset-x-0 bottom-0 rounded-(--pop-radius) bg-popover text-(length:--ui-text) text-popover-foreground shadow-pop outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50",
      className,
    )}
    {...props}
  />
);

const ToastContent = ({ className, ...props }: ToastPrimitive.Content.Props) => (
  <ToastPrimitive.Content
    data-slot="toast-content"
    className={cn(
      "flex items-start gap-2 overflow-hidden p-3 leading-5 transition-opacity duration-260 data-behind:opacity-0 data-expanded:opacity-100",
      className,
    )}
    {...props}
  />
);

const MARKS = {
  error: ["M5.5 5.5l5 5", "M10.5 5.5l-5 5"],
  info: ["M8 7.5v3.5", "M8 5v.01"],
  success: ["M5 8.2l2.1 2.1L11 6"],
  warning: ["M8 4.5v4", "M8 11v.01"],
} as const;

const isMarked = (tone: string | undefined): tone is keyof typeof MARKS =>
  tone !== undefined && tone in MARKS;

const ToastIcon = ({ className, tone }: { className?: string; tone: string | undefined }) => {
  const loading = tone === "loading";

  if (!loading && !isMarked(tone)) {
    return null;
  }

  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-slot="toast-icon"
      data-tone={tone}
      className={cn(
        "mt-0.5 size-4 shrink-0 fill-none stroke-current stroke-[1.6] text-muted-foreground transition-colors duration-300 data-[tone=error]:text-destructive data-[tone=info]:text-dot-blue data-[tone=success]:text-dot-green data-[tone=warning]:text-dot-amber",
        className,
      )}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g className={cn("origin-center", loading && "animate-spin [animation-duration:800ms]")}>
        <m.circle
          cx="8"
          cy="8"
          r="6.5"
          initial={false}
          animate={{ opacity: loading ? 1 : 0.35, pathLength: loading ? 0.28 : 1 }}
          transition={DRAW}
        />
      </g>
      {isMarked(tone)
        ? MARKS[tone].map((d, index) => (
            <m.path
              key={d}
              d={d}
              initial={{ opacity: 0, pathLength: 0 }}
              animate={{ opacity: 1, pathLength: 1 }}
              transition={{ ...DRAW, delay: 0.12 + index * 0.1 }}
            />
          ))
        : null}
    </svg>
  );
};

const ToastText = ({
  children,
  className,
  version,
}: {
  children: React.ReactNode;
  className?: string;
  version: React.Key;
}) => (
  <div data-slot="toast-text" className={cn("relative min-w-0 flex-1", className)}>
    <AnimatePresence initial={false} mode="popLayout">
      <m.div
        key={version}
        initial={{ filter: "blur(3px)", opacity: 0, y: 4 }}
        animate={{ filter: "blur(0px)", opacity: 1, y: 0 }}
        exit={{ filter: "blur(3px)", opacity: 0, y: -4 }}
        transition={DRAW}
      >
        {children}
      </m.div>
    </AnimatePresence>
  </div>
);

const ToastTitle = ({ className, ...props }: ToastPrimitive.Title.Props) => (
  <ToastPrimitive.Title
    data-slot="toast-title"
    render={<p />}
    className={cn("font-medium wrap-break-word", className)}
    {...props}
  />
);

const ToastDescription = ({ className, ...props }: ToastPrimitive.Description.Props) => (
  <ToastPrimitive.Description
    data-slot="toast-description"
    render={<div />}
    className={cn("wrap-break-word text-muted-foreground", className)}
    {...props}
  />
);

const ToastAction = (props: ToastPrimitive.Action.Props) => (
  <ToastPrimitive.Action
    data-slot="toast-action"
    render={<Button variant="secondary" size="xs" />}
    {...props}
  />
);

const ToastClose = ({ className, ...props }: ToastPrimitive.Close.Props) => (
  <ToastPrimitive.Close
    data-slot="toast-close"
    aria-label="Close"
    className={cn(
      "absolute -top-1.5 -left-1.5 grid size-5 scale-80 place-items-center rounded-full bg-popover text-muted-foreground opacity-0 shadow-(--edge) transition duration-200 ease-enter outline-none group-focus-within/toast:scale-100 group-focus-within/toast:opacity-100 group-hover/toast:scale-100 group-hover/toast:opacity-100 after:absolute after:-inset-1.5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 touch:scale-100 touch:opacity-100 [&_svg]:size-3",
      className,
    )}
    {...props}
  >
    <XIcon />
  </ToastPrimitive.Close>
);

const Toasts = () => {
  const { toasts } = ToastPrimitive.useToastManager<{ words: string }>();

  return toasts.map((toast) => (
    <Toast key={toast.id} toast={toast} swipeDirection={["right", "down"]}>
      <ToastContent>
        <ToastIcon tone={toast.type} />
        <ToastText version={toast.data?.words ?? toast.id}>
          <ToastTitle>{toast.title}</ToastTitle>
          {toast.description === undefined ? null : (
            <ToastDescription>{toast.description}</ToastDescription>
          )}
        </ToastText>
        <ToastAction />
      </ToastContent>
      <ToastClose />
    </Toast>
  ));
};

/** Render it once, at the root: every `toast` of the app shows here. */
const Toaster = () => (
  <LazyMotion features={domAnimation}>
    <MotionConfig reducedMotion="user">
      <ToastPrimitive.Provider toastManager={toastManager} limit={3}>
        <ToastPrimitive.Portal>
          <ToastViewport>
            <Toasts />
          </ToastViewport>
        </ToastPrimitive.Portal>
      </ToastPrimitive.Provider>
    </MotionConfig>
  </LazyMotion>
);

export { Toaster };
