import type { JsonObject } from "@repo/contract/crm/value-schema";

import type { PageContext } from "@repo/plugin-sdk/app";

// Sent with each message, in the model's context for that turn only, never stored in history.
// A large selection and a long list of sections are capped, with the full count alongside.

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
