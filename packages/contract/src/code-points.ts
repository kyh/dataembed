/** `text`'s Unicode code points, one string each: what Postgres and the Mac's limits count as characters. */
export const codePointsOf = (text: string) => text.match(/./gsu) ?? [];
