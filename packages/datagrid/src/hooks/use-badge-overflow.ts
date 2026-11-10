import * as React from "react";

/**
 * Fits a list of badges into a cell's width and line count without rendering them first:
 * text widths come from a canvas measurement (cached per label), so cells and their scroll
 * previews agree on how many badges show before the "+N" overflow badge.
 */

/** The cell's px-2 on both sides. */
const CONTAINER_PADDING = 16;
/** gap-1 between badges. */
const BADGE_GAP = 4;
/** Approximate width of the "+N" badge. */
const OVERFLOW_BADGE_WIDTH = 40;
/** A badge's px-1.5 plus its 1px border, both sides. */
const BADGE_CHROME_WIDTH = 14;
/** font-medium text-xs. */
const BADGE_FONT = "500 12px";

const badgeWidthCache = new Map<string, number>();
let measureContext: CanvasRenderingContext2D | null | undefined;

/**
 * Widths measured before the page's fonts loaded used a fallback, so they're dropped; the font is
 * set again for a canvas that resolved it early.
 */
const remeasureOnceFontsLoad = async (context: CanvasRenderingContext2D, font: string) => {
  await document.fonts.ready;
  context.font = font;
  badgeWidthCache.clear();
};

/** Made on the first measure, when the body's font is known. */
const getMeasureContext = (): CanvasRenderingContext2D | null => {
  if (measureContext !== undefined) {
    return measureContext;
  }
  const context = document.createElement("canvas").getContext("2d");
  measureContext = context;
  if (context) {
    const font = `${BADGE_FONT} ${getComputedStyle(document.body).fontFamily}`;
    context.font = font;
    void remeasureOnceFontsLoad(context, font);
  }
  return context;
};

const measureTextWidth = (text: string): number =>
  getMeasureContext()?.measureText(text).width ?? text.length * 7;

const measureBadgeWidth = (label: string): number => {
  const cached = badgeWidthCache.get(label);
  if (cached !== undefined) {
    return cached;
  }
  const width = Math.ceil(BADGE_CHROME_WIDTH + measureTextWidth(label));
  badgeWidthCache.set(label, width);
  return width;
};

/** Width of all badges laid out on one line, for "fit to content" column sizing. */
export const getBadgeListWidth = (labels: string[]): number => {
  if (labels.length === 0) {
    return 0;
  }
  let width = CONTAINER_PADDING;
  for (const label of labels) {
    width += measureBadgeWidth(label) + BADGE_GAP;
  }
  return width;
};

interface BadgeOverflow {
  hiddenCount: number;
  visibleLabels: string[];
}

interface BadgeOverflowParams {
  containerWidth: number;
  labels: string[];
  lineCount: number;
}

const getBadgeOverflow = ({
  containerWidth: outerWidth,
  labels,
  lineCount,
}: BadgeOverflowParams): BadgeOverflow => {
  const containerWidth = Math.max(0, outerWidth - CONTAINER_PADDING);
  if (!containerWidth || labels.length === 0) {
    return { hiddenCount: 0, visibleLabels: labels };
  }

  let lineWidth = 0;
  let line = 1;
  const visibleLabels: string[] = [];
  for (const label of labels) {
    const widthWithGap = measureBadgeWidth(label) + BADGE_GAP;
    if (lineWidth + widthWithGap <= containerWidth) {
      lineWidth += widthWithGap;
      visibleLabels.push(label);
    } else if (line < lineCount) {
      line += 1;
      lineWidth = widthWithGap;
      visibleLabels.push(label);
    } else {
      if (lineWidth + OVERFLOW_BADGE_WIDTH > containerWidth && visibleLabels.length > 0) {
        visibleLabels.pop();
      }
      break;
    }
  }

  return { hiddenCount: labels.length - visibleLabels.length, visibleLabels };
};

export const useBadgeOverflow = ({
  containerWidth,
  labels,
  lineCount,
}: BadgeOverflowParams): BadgeOverflow =>
  React.useMemo(
    () => getBadgeOverflow({ containerWidth, labels, lineCount }),
    [containerWidth, labels, lineCount],
  );
