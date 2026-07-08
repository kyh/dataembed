import type { MatchVerdict } from "@repo/db/drizzle-schema";

export const CRITERIA_COLORS = [
  "#3B82F6", // blue
  "#F97316", // orange
  "#10B981", // green
  "#8B5CF6", // purple
  "#EC4899", // pink
];

export const criterionColor = (index: number): string => {
  const color = CRITERIA_COLORS[index % CRITERIA_COLORS.length];
  return color ?? "#3B82F6";
};

export const normalizeUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    if (parsed.hostname.startsWith("www.")) {
      parsed.hostname = parsed.hostname.slice(4);
    }
    return parsed.toString();
  } catch {
    return url;
  }
};

export const verdictToBoolean = (verdict: MatchVerdict) => {
  switch (verdict) {
    case "match":
      return true;
    case "no_match":
      return false;
    default:
      return undefined;
  }
};
