const CONTAINER_PADDING = 24;
const BADGE_GAP = 4;
const OVERFLOW_BADGE_WIDTH = 40;
const BADGE_CHROME_WIDTH = 26;
const BADGE_FONT = "500 12px";

const badgeWidthCache = new Map<string, number>();
let measureContext: CanvasRenderingContext2D | null | undefined;

const remeasureOnceFontsLoad = async (context: CanvasRenderingContext2D, font: string) => {
  await document.fonts.ready;
  context.font = font;
  badgeWidthCache.clear();
};

const getMeasureContext = () => {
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

const measureTextWidth = (text: string) =>
  getMeasureContext()?.measureText(text).width ?? text.length * 7;

const measureBadgeWidth = (label: string) => {
  const cached = badgeWidthCache.get(label);

  if (cached !== undefined) {
    return cached;
  }

  const width = Math.ceil(BADGE_CHROME_WIDTH + measureTextWidth(label));
  badgeWidthCache.set(label, width);

  return width;
};

/** Width of all badges laid out on one line, for "fit to content" column sizing. */
export const getBadgeListWidth = (labels: string[]) => {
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

export const getBadgeOverflow = ({
  containerWidth: outerWidth,
  labels,
  lineCount,
}: BadgeOverflowParams) => {
  const containerWidth = Math.max(0, outerWidth - CONTAINER_PADDING);

  if (!containerWidth || labels.length === 0) {
    return { hiddenCount: 0, visibleLabels: labels } satisfies BadgeOverflow;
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
