"use client";

import { cn } from "cn";
import { motion, MotionConfig, useReducedMotion } from "motion/react";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";

import { nextOtpEntry } from "./otp-entry.ts";
import type { OtpEntry } from "./otp-entry.ts";

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const SHAKE_KEYFRAMES = { x: [0, 6, -6, 4, 0] };

const SHAKE_TRANSITION = {
  duration: 0.28,
  ease: EASE_OUT,
  times: [0, 0.2857, 0.5714, 0.7857, 1],
};

const DROP_S = 0.24;
const STAGGER_S = 0.045;
const FILL_S = 0.055;
const VERIFY_DELAY_MS = 320;
const CHAR_IN_S = 0.14;
const CHAR_IN_Y = 16;
const BOUNCE_S = 0.65;

const OTP_VARS: React.CSSProperties & Record<`--${string}`, string> = {
  "--otp-cell-h": "3rem",
  "--otp-cell-w": "2.5rem",
  "--otp-gap": "0.5rem",
};

const SANITIZE = {
  alphanumeric: /[^a-zA-Z0-9]/gu,
  numeric: /[^0-9]/gu,
} satisfies Record<"numeric" | "alphanumeric", RegExp>;

type VerifyState = OtpEntry<unknown>["kind"];

const LIVE_MESSAGE: Record<VerifyState, string> = {
  error: "Wrong code, the field will clear. Try again.",
  idle: "",
  success: "Code verified.",
  verifying: "Checking code.",
};

const idleTone = (selected: boolean, active: boolean) => {
  if (selected) {
    return "selected";
  }

  return active ? "active" : "idle";
};

const CELL_TONE = {
  active: "border-ring bg-input/40 text-foreground ring-3 ring-ring/50",
  error: "border-destructive/50 bg-input/40 text-destructive",
  idle: "border-input bg-input/40 text-foreground",
  selected: "border-input bg-primary/25 text-foreground",
  success: "border-emerald-500/60 bg-emerald-500/10 text-emerald-500",
  verifying: "border-input bg-input/40 text-foreground",
} satisfies Record<"idle" | "active" | "selected" | VerifyState, string>;

const glyphMotion = (state: VerifyState, index: number) =>
  state === "error"
    ? {
        animate: { filter: "blur(2px)", opacity: 0, y: "0.5rem" },
        transition: {
          delay: SHAKE_TRANSITION.duration + index * STAGGER_S,
          duration: DROP_S,
          ease: "easeOut" as const,
        },
      }
    : {
        animate: { filter: "blur(0px)", opacity: 1, y: 0 },
        initial: { opacity: 0.2, y: CHAR_IN_Y },
        transition: { duration: CHAR_IN_S, ease: EASE_OUT },
      };

const rowMotion = (state: VerifyState) => {
  if (state === "error") {
    return { animate: { ...SHAKE_KEYFRAMES, y: 0 }, transition: SHAKE_TRANSITION };
  }

  if (state === "success") {
    return {
      animate: { x: 0, y: [0, -10, 3, -4, 0] },
      transition: { duration: BOUNCE_S, ease: EASE_OUT, times: [0, 0.25, 0.5, 0.72, 1] },
    };
  }

  return { animate: { x: 0, y: 0 }, transition: SHAKE_TRANSITION };
};

const OTPInput = <TAccepted,>({
  length,
  defaultValue = "",
  validationType = "numeric",
  normalizeValue,
  verify,
  onSuccess,
  onValueChange,
  group = false,
  className,
  ...props
}: Omit<
  React.ComponentProps<"input">,
  | "value"
  | "defaultValue"
  | "onChange"
  | "type"
  | "onFocus"
  | "onBlur"
  | "onSelect"
  | "onMouseDown"
  | "className"
  | "style"
  | "children"
> & {
  length: number;
  defaultValue?: string;
  validationType?: "numeric" | "alphanumeric";
  /** Post-sanitize pass, e.g. uppercasing. Applied to typed, pasted and default values alike. */
  normalizeValue?: (value: string) => string;
  /** Checks a full code: what a right one is accepted with, null for a wrong one. A throw reads as wrong. */
  verify: (code: string) => Promise<TAccepted | null>;
  /** Fires with what `verify` accepted the code with, after the success cascade has played. */
  onSuccess: (accepted: TAccepted) => void;
  /** Fires with the code so far when the person types, pastes or deletes; not when a wrong code clears itself. */
  onValueChange?: (value: string) => void;
  /** Split the row in half, like codes read aloud. */
  group?: boolean;
  className?: string;
}) => {
  const sanitize = (raw: string) => {
    const stripped = raw.replace(SANITIZE[validationType], "").slice(0, length);

    return normalizeValue ? normalizeValue(stripped) : stripped;
  };

  const [entry, dispatch] = useReducer(
    nextOtpEntry<TAccepted>,
    defaultValue,
    (initial) => ({ kind: "idle", value: sanitize(initial) }) satisfies OtpEntry<TAccepted>,
  );

  const [sel, setSel] = useState({ end: 0, start: 0 });
  const [focused, setFocused] = useState(false);

  const { value, kind: state } = entry;
  const inputRef = useRef<HTMLInputElement>(null);
  const reducedMotion = useReducedMotion();

  const collapsed = sel.start === sel.end;
  const caretCell = Math.min(sel.start, length - 1);
  const groupAt = Math.ceil(length / 2);

  const syncSel = () => {
    const el = inputRef.current;

    if (!el) {
      return;
    }

    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    setSel((prev) => (prev.start === start && prev.end === end ? prev : { end, start }));
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (state !== "idle") {
      return;
    }

    const next = sanitize(event.target.value);
    dispatch({ type: "typed", value: next });
    onValueChange?.(next);
  };

  const handleMouseDown = (event: React.MouseEvent) => {
    event.preventDefault();
    const el = inputRef.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(value.length, value.length);
    syncSel();
  };

  const runVerify = useEffectEvent(async (code: string) => {
    try {
      return await verify(code);
    } catch {
      return null;
    }
  });

  const succeed = useEffectEvent((accepted: TAccepted) => {
    onSuccess(accepted);
  });

  const resetSelection = useEffectEvent(() => {
    const el = inputRef.current;

    if (el && document.activeElement === el) {
      el.setSelectionRange(0, 0);
      syncSel();
    } else {
      setSel({ end: 0, start: 0 });
    }
  });

  const stepOf = useEffectEvent((current: OtpEntry<TAccepted>) => {
    switch (current.kind) {
      case "idle": {
        return current.value.length === length
          ? {
              delayMs: VERIFY_DELAY_MS,
              run: () => {
                dispatch({ type: "submitted" });
                void (async () => {
                  dispatch({ accepted: await runVerify(current.value), type: "answered" });
                })();
              },
            }
          : null;
      }

      case "error": {
        return {
          delayMs:
            reducedMotion === true
              ? 400
              : SHAKE_TRANSITION.duration * 1000 + length * STAGGER_S * 1000 + 260,
          run: () => {
            dispatch({ type: "cleared" });
            resetSelection();
          },
        };
      }

      case "success": {
        return {
          delayMs: reducedMotion === true ? 0 : length * FILL_S * 1000 + 500,
          run: () => {
            succeed(current.accepted);
          },
        };
      }

      case "verifying": {
        return null;
      }

      default: {
        return current satisfies never;
      }
    }
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the one timer an entry waits on: verifying a full code once typing pauses, clearing a wrong one, announcing a right one
  useEffect(() => {
    const step = stepOf(entry);
    const timer = step === null ? undefined : window.setTimeout(step.run, step.delayMs);

    return () => {
      clearTimeout(timer);
    };
  }, [entry]);

  return (
    <MotionConfig reducedMotion="user">
      <div
        data-slot="otp-input"
        data-state={state}
        translate="no"
        className={cn("relative flex flex-col items-center", className)}
        style={OTP_VARS}
      >
        <motion.div className="relative flex gap-[var(--otp-gap)]" {...rowMotion(state)}>
          {Array.from({ length }, (_, index) => {
            const char = value[index];
            const active = focused && state === "idle" && collapsed && caretCell === index;

            const selected =
              focused && state === "idle" && !collapsed && index >= sel.start && index < sel.end;

            const tone = state === "idle" ? idleTone(selected, active) : state;

            return (
              <div
                key={index}
                className={cn(
                  "flex h-[var(--otp-cell-h)] w-[var(--otp-cell-w)] items-center justify-center overflow-hidden rounded-lg border font-mono text-lg font-medium tabular-nums backdrop-blur-sm",
                  "transition-[border-color,background-color,color,box-shadow] duration-150",
                  group && index === groupAt && "ml-3",
                  CELL_TONE[tone],
                )}
                style={
                  state === "success"
                    ? { transitionDelay: `${index * FILL_S * 1000}ms` }
                    : undefined
                }
                aria-hidden="true"
              >
                {char !== undefined && char !== "" && (
                  <motion.span key={char} className="inline-block" {...glyphMotion(state, index)}>
                    {char}
                  </motion.span>
                )}
                {active && (char === undefined || char === "") && (
                  <span className="h-5 w-[1.5px] animate-otp-caret rounded-[1px] bg-foreground motion-reduce:animate-none" />
                )}
              </div>
            );
          })}

          <input
            ref={inputRef}
            data-slot="otp-input-control"
            className={cn(
              "absolute inset-0 h-full w-full cursor-text border-0 bg-transparent font-mono text-lg text-transparent outline-none",
              "pl-[calc(var(--otp-cell-w)/2-0.5ch)] [letter-spacing:calc(var(--otp-cell-w)+var(--otp-gap)-1ch)]",
              "selection:bg-transparent [caret-color:transparent]",
            )}
            type="text"
            value={value}
            inputMode={validationType === "numeric" ? "numeric" : "text"}
            autoComplete="one-time-code"
            autoCapitalize={validationType === "alphanumeric" ? "characters" : "off"}
            aria-invalid={state === "error" || undefined}
            spellCheck={false}
            autoCorrect="off"
            readOnly={state !== "idle"}
            aria-busy={state === "verifying" || undefined}
            onChange={handleChange}
            onSelect={syncSel}
            onMouseDown={handleMouseDown}
            onFocus={() => {
              setFocused(true);
              const el = inputRef.current;
              el?.setSelectionRange(value.length, value.length);
              syncSel();
            }}
            onBlur={() => {
              setFocused(false);
            }}
            {...props}
          />
        </motion.div>

        <span className="sr-only" aria-live="polite">
          {LIVE_MESSAGE[state]}
        </span>
      </div>
    </MotionConfig>
  );
};

export { OTPInput };
