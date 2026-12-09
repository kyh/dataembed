import { z } from "zod";

import type { FilterGroup } from "../filter/filter-schema.ts";
import { filterGroupSchema } from "../filter/filter-schema.ts";
import { slugSchema } from "../object/object-schema.ts";
import { qualifiedIdSchema } from "../plugin/type-id.ts";
import { recordIdSchema } from "../record/record-ref.ts";
import {
  objectHref,
  pageHref,
  recordHref,
  SCREEN_FILTER_PARAM,
  SCREEN_SELECT_PARAM,
} from "../workspace/workspace-paths.ts";

export const SCREEN_SHOW_TOOL = "screen_show";

const MAX_SCREEN_RECORDS = 100;

/** Flat, so its listing stays small: `screenShowOf` reads which of the four it is. */
export const screenShowInputSchema = z.object({
  filter: z
    .looseObject({})
    .optional()
    .describe("With object: records_list's filter, fields by slug, shown unsaved"),
  object: z.string().optional().describe("An object's slug: opens its records"),
  page: z.string().optional().describe("Or a plugin page: <pluginId>/<pageId>"),
  params: z.record(z.string(), z.string()).optional().describe("The page's params"),
  recordId: z.string().optional().describe("With object: opens this record"),
  recordIds: z
    .array(z.string())
    .max(MAX_SCREEN_RECORDS)
    .optional()
    .describe("With object: ticks these records on its view"),
});

export type ScreenShowInput = z.infer<typeof screenShowInputSchema>;

export type ScreenShow =
  | { kind: "page"; page: string; params: Readonly<Record<string, string>>; pluginId: string }
  | { kind: "record"; object: string; recordId: string }
  | { kind: "object"; object: string }
  | { kind: "select"; object: string; recordIds: readonly string[] }
  | { filter: FilterGroup; kind: "filter"; object: string };

export const SCREEN_SHOW_DESCRIPTION =
  "Shows the person something in their tab beside this chat: a record, an object's records, a plugin page, ticked records or a filtered view (unsaved until kept). Writes nothing. Use it when they ask to see or open something.";

const problem = (message: string) => ({ message, ok: false }) as const;

const shown = (show: ScreenShow) => ({ ok: true, show }) as const;

const objectShow = (object: string, input: ScreenShowInput) => {
  if (!slugSchema.safeParse(object).success) {
    return problem(`${object} isn't an object's slug.`);
  }

  if (input.recordId !== undefined) {
    return recordIdSchema.safeParse(input.recordId).success
      ? shown({ kind: "record", object, recordId: input.recordId })
      : problem("recordId isn't a record id.");
  }

  if (input.recordIds !== undefined) {
    return input.recordIds.length === 0
      ? problem("recordIds names no record.")
      : shown({ kind: "select", object, recordIds: input.recordIds });
  }

  if (input.filter !== undefined) {
    const filter = filterGroupSchema.safeParse(input.filter);

    return filter.success
      ? shown({ filter: filter.data, kind: "filter", object })
      : problem(
          `filter isn't one records_list takes: ${filter.error.issues
            .map(({ message, path }) => `${path.map(String).join(".")}: ${message}`)
            .join("; ")}`,
        );
  }

  return shown({ kind: "object", object });
};

const pageShow = (page: string, params: Readonly<Record<string, string>>) => {
  if (!qualifiedIdSchema.safeParse(page).success) {
    return problem("page is <pluginId>/<pageId>.");
  }

  const [pluginId = "", pageId = ""] = page.split("/");

  return shown({ kind: "page", page: pageId, params, pluginId });
};

/** Which of the four the input asks for, or what's wrong with it. */
export const screenShowOf = (input: ScreenShowInput) => {
  const given = [input.object, input.page].filter((value) => value !== undefined);

  if (given.length !== 1) {
    return problem("Name an object, or a page, but not both.");
  }

  const extras = [input.recordId, input.recordIds, input.filter].filter(
    (value) => value !== undefined,
  );

  if (extras.length > 1) {
    return problem("Give at most one of recordId, recordIds and filter.");
  }

  if (input.page !== undefined) {
    return extras.length > 0
      ? problem("recordId, recordIds and filter go with an object, not a page.")
      : pageShow(input.page, input.params ?? {});
  }

  return objectShow(input.object ?? "", input);
};

const jsonText = z.string().transform((text, context) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    context.addIssue({ code: "custom", message: "Not JSON" });

    return z.NEVER;
  }
});

/** The filter a `?filter=` param carries, or null for none or one that doesn't parse. */
export const screenFilterOf = (param: string | null) =>
  jsonText.pipe(filterGroupSchema).safeParse(param).data ?? null;

/** The record ids a `?select=` param carries; none for none or one that doesn't parse. */
export const screenSelectionOf = (param: string | null) =>
  jsonText.pipe(z.array(recordIdSchema).max(MAX_SCREEN_RECORDS)).safeParse(param).data ?? [];

const withParam = (href: `/${string}`, name: string, value: string) =>
  `${href}?${new URLSearchParams({ [name]: value }).toString()}` satisfies `/${string}`;

/** Where the person's tab goes to show it. */
export const screenShowHref = (workspace: string, show: ScreenShow) => {
  switch (show.kind) {
    case "page": {
      return pageHref(workspace, show.pluginId, show.page, show.params);
    }

    case "record": {
      return recordHref(workspace, show.object, show.recordId);
    }

    case "object": {
      return objectHref(workspace, show.object);
    }

    case "select": {
      return withParam(
        objectHref(workspace, show.object),
        SCREEN_SELECT_PARAM,
        JSON.stringify(show.recordIds),
      );
    }

    case "filter": {
      return withParam(
        objectHref(workspace, show.object),
        SCREEN_FILTER_PARAM,
        JSON.stringify(show.filter),
      );
    }

    default: {
      const exhaustive: never = show;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

/** What the tool answers: what it asked the person's tab to show. */
export const screenShowSummary = (show: ScreenShow) => {
  switch (show.kind) {
    case "page": {
      return `Their tab opens the page ${show.pluginId}/${show.page}.`;
    }

    case "record": {
      return `Their tab opens that ${show.object} record.`;
    }

    case "object": {
      return `Their tab opens ${show.object}.`;
    }

    case "select": {
      return `Their tab ticks ${String(show.recordIds.length)} ${show.object} records on its view.`;
    }

    case "filter": {
      return `Their tab shows ${show.object} filtered, unsaved until they keep it.`;
    }

    default: {
      const exhaustive: never = show;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};
