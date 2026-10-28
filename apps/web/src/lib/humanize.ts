/** "maxResults" / "max_results" / "find-records" → "Max results" / "Find records": an id as words. */
export const humanizeKey = (key: string): string => {
  const words = key
    .replaceAll(/[_/-]+/gu, " ")
    .replaceAll(/(?<lower>[a-z0-9])(?<upper>[A-Z])/gu, "$<lower> $<upper>")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
