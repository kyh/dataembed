import type { z } from "zod";

export type Cell = boolean | number | string | null;

/** A demo's rows by table, in the order its foreign keys need them. */
export type DemoTables = Record<string, Record<string, Cell>[]>;

const fetched = async (url: string) => {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`${url} answered ${String(response.status)}`);
  }

  return response;
};

export const fetchJson = async <T>(url: string, schema: z.ZodType<T>) => {
  const response = await fetched(url);

  return schema.parse(await response.json());
};

export const fetchText = async (url: string) => {
  const response = await fetched(url);

  return await response.text();
};

export const fetchBytes = async (url: string) => {
  const response = await fetched(url);

  return await response.arrayBuffer();
};

/** Text as the source has it, on one line, cut at a word with an ellipsis. */
export const shortened = (text: string, max: number) => {
  const line = text.replaceAll(/\s+/gu, " ").trim();

  if (line.length <= max) {
    return line;
  }

  const cut = line.slice(0, max);

  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[\s,;:.]+$/u, "")}…`;
};

const LOWER = new Set(["and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to"]);

/** UTF-8 that its publisher read as Latin-1 on the way, put right. */
export const mended = (text: string) =>
  /â\u0080/u.test(text) ? Buffer.from(text, "latin1").toString("utf8") : text;

/** Too short to be a word and with no vowel to say it by: an initialism, but for these. */
const INITIALS = /^(?!inc$|ltd$|st$|mt$|dr$|ft$|mr$|ms$|co$)[b-df-hj-np-tv-xz]{2,4}$/u;

/** SHOUTED text in title case; `keep` are the words written another way (LLC, AI). */
export const titled = (text: string, keep: readonly string[] = []) => {
  const kept = new Map(keep.map((word) => [word.toLowerCase(), word]));

  return text
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "")
    .map((word, at) => {
      const [bare = ""] = word.match(/[a-z0-9&'’]+(?:\.[a-z0-9]+)*/u) ?? [];
      const written = kept.get(bare) ?? (INITIALS.test(bare) ? bare.toUpperCase() : undefined);

      if (written !== undefined) {
        return word.replace(bare, written);
      }

      return at > 0 && LOWER.has(word)
        ? word
        : word.replaceAll(/(?<![a-z0-9'’])[a-z]/gu, (letter) => letter.toUpperCase());
    })
    .join(" ");
};

export const daysBefore = (day: string, days: number) =>
  new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

export const today = () => new Date().toISOString().slice(0, 10);

export const isPresent = <T>(value: T | null | undefined): value is T =>
  value !== null && value !== undefined;
