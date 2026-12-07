import { DEFAULT_CURRENCY } from "@repo/contract/field/select-options";
import type { ValueFormat } from "@repo/contract/plugin/ui-spec-refs";
import { compactFormatOf, numberFormatOptionsOf } from "@repo/contract/plugin/ui-spec-refs";

interface NumberFormats {
  format: (value: number) => string;
  formatTick: (value: number) => string;
}

const cache = new Map<string, NumberFormats>();

/**
 * How a node writes its numbers, by its format (default number) and currency (default USD). The
 * same pair comes back for the same format, so a chart built from it isn't built again.
 */
export const formatsOf = (format: ValueFormat | undefined, currency: string | undefined) => {
  const chosen = format ?? "number";
  const code = currency ?? DEFAULT_CURRENCY;
  const key = `${chosen}:${code}`;
  const cached = cache.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const full = new Intl.NumberFormat(undefined, numberFormatOptionsOf(chosen, code));

  const short = new Intl.NumberFormat(
    undefined,
    numberFormatOptionsOf(compactFormatOf(chosen), code),
  );

  const formats = {
    format: (value: number) => full.format(value),
    formatTick: (value: number) => short.format(value),
  } satisfies NumberFormats;

  cache.set(key, formats);

  return formats;
};

const POINTS = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

const RATIO = new Intl.NumberFormat(undefined, {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
  style: "percent",
});

const directionOf = (difference: number) => {
  if (difference === 0) {
    return "flat";
  }

  return difference > 0 ? "up" : "down";
};

const toneOf = (direction: "down" | "flat" | "up", goodWhen: "down" | "up") => {
  if (direction === "flat") {
    return "flat";
  }

  return direction === goodWhen ? "good" : "bad";
};

/**
 * A number's change from the period before: its text (a share moves in points, anything else by
 * its ratio), which way it went, and whether that's good. Null when there's nothing to compare
 * against (no previous, or a ratio of zero).
 */
export const changeOf = (
  value: number,
  previous: number | null,
  format: ValueFormat | undefined,
  goodWhen: "down" | "up" | undefined,
) => {
  if (previous === null || !Number.isFinite(previous)) {
    return null;
  }

  if (format !== "percent" && previous === 0) {
    return null;
  }

  const difference = value - previous;
  const direction = directionOf(difference);

  return {
    direction,
    text:
      format === "percent"
        ? `${POINTS.format(difference * 100)} pts`
        : RATIO.format(difference / Math.abs(previous)),
    tone: toneOf(direction, goodWhen ?? "up"),
  } as const;
};
