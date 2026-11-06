import type { JsonObject } from "@repo/contract/crm/value-schema";

import type { PageContext } from "@repo/plugin-sdk/app";

/**
 * What the copilot is told about the page with each message (eve's per-turn `clientContext`: in
 * the model's context for that turn only, never stored in history): the kind of page, the
 * sections it shows (a home or record page is a layout of them), its object, view, record and
 * selection. Only what is set is sent; a large selection and a long list of sections are capped,
 * with the full count alongside.
 */

/** Enough ids for "these" to mean something; beyond it the agent queries by filter instead. */
export const MAX_CONTEXT_RECORD_IDS = 50;

/** More sections than any page shows by default; beyond it the agent reads the layout instead. */
export const MAX_CONTEXT_SECTIONS = 30;

export const toTurnContext = (context: PageContext, path: string | null): JsonObject => {
  const page: JsonObject = {};
  if (path) {
    page.path = path;
  }
  if (context.page) {
    page.page = context.page;
  }
  if (context.sections.length > 0) {
    page.sections = context.sections.slice(0, MAX_CONTEXT_SECTIONS);
    if (context.sections.length > MAX_CONTEXT_SECTIONS) {
      page.sectionCount = context.sections.length;
    }
  }
  if (context.objectSlug ?? context.objectId) {
    page.object = context.objectSlug ?? context.objectId;
  }
  if (context.viewId) {
    page.viewId = context.viewId;
  }
  if (context.recordId) {
    page.recordId = context.recordId;
  }
  if (context.selectedRecordIds.length > 0) {
    page.selectedRecordIds = context.selectedRecordIds.slice(0, MAX_CONTEXT_RECORD_IDS);
    page.selectedRecordCount = context.selectedRecordIds.length;
  }
  return { currentPage: page };
};

/**
 * A few words for the composer's context chip: "Companies", "Companies · 3 selected", "A deal".
 * Null when the page has no object (home, settings).
 */
export const describeTurnContext = (
  context: PageContext,
  object: { labelPlural: string; labelSingular: string } | null,
): string | null => {
  if (!object) {
    return null;
  }
  if (context.recordId) {
    return `This ${object.labelSingular.toLowerCase()}`;
  }
  const selected = context.selectedRecordIds.length;
  return selected > 0 ? `${object.labelPlural} · ${selected} selected` : object.labelPlural;
};
