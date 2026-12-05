/**
 * One code being entered, from the first keystroke to its answer. While it is checked
 * (`verifying`) the code can't change, so the answer always belongs to the code shown; a right
 * code carries what `verify` accepted it with.
 */
export type OtpEntry<TAccepted> =
  | { kind: "idle"; value: string }
  | { kind: "verifying"; value: string }
  | { kind: "success"; value: string; accepted: TAccepted }
  | { kind: "error"; value: string };

export type OtpEvent<TAccepted> =
  | { type: "typed"; value: string }
  | { type: "submitted" }
  | { type: "answered"; accepted: TAccepted | null }
  | { type: "cleared" };

/**
 * The entry `event` moves `entry` to, or `entry` itself when it may not: typing outside idle, a
 * submit of anything but an idle code, an answer to nothing in flight, a clear of anything but a
 * wrong code.
 */
export const nextOtpEntry = <TAccepted>(entry: OtpEntry<TAccepted>, event: OtpEvent<TAccepted>) => {
  switch (event.type) {
    case "typed": {
      return (
        entry.kind === "idle" ? { kind: "idle", value: event.value } : entry
      ) satisfies OtpEntry<TAccepted>;
    }

    case "submitted": {
      return (
        entry.kind === "idle" ? { kind: "verifying", value: entry.value } : entry
      ) satisfies OtpEntry<TAccepted>;
    }

    case "answered": {
      if (entry.kind !== "verifying") {
        return entry;
      }

      return (
        event.accepted === null
          ? { kind: "error", value: entry.value }
          : { accepted: event.accepted, kind: "success", value: entry.value }
      ) satisfies OtpEntry<TAccepted>;
    }

    case "cleared": {
      return (
        entry.kind === "error" ? { kind: "idle", value: "" } : entry
      ) satisfies OtpEntry<TAccepted>;
    }

    default: {
      return event satisfies never;
    }
  }
};
