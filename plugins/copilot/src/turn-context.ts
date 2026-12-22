import type { DataObject } from "@repo/contract/object/object-schema";
import type { JsonObject } from "@repo/contract/value/value-schema";
import type { PageContext } from "@repo/plugin-sdk/app";

/** Enough ids for "these" to mean something; beyond it the agent queries by filter instead. */
export const MAX_CONTEXT_RECORD_IDS = 50;

/** More sections than any page shows by default; beyond it the agent reads the layout instead. */
export const MAX_CONTEXT_SECTIONS = 30;

const addSections = (page: JsonObject, sections: readonly string[]) => {
  if (sections.length === 0) {
    return;
  }

  page.sections = sections.slice(0, MAX_CONTEXT_SECTIONS);

  if (sections.length > MAX_CONTEXT_SECTIONS) {
    page.sectionCount = sections.length;
  }
};

const addSelection = (page: JsonObject, selectedRecordIds: readonly string[]) => {
  if (selectedRecordIds.length === 0) {
    return;
  }

  page.selectedRecordIds = selectedRecordIds.slice(0, MAX_CONTEXT_RECORD_IDS);
  page.selectedRecordCount = selectedRecordIds.length;
};

export const toTurnContext = (context: PageContext, path: string) => {
  const page: JsonObject = { path };

  switch (context.page) {
    case null: {
      break;
    }

    case "home": {
      page.page = context.page;
      addSections(page, context.sections);
      break;
    }

    case "object": {
      page.page = context.page;
      page.object = context.objectSlug;
      page.viewId = context.viewId;
      addSelection(page, context.selectedRecordIds);
      break;
    }

    case "record": {
      page.page = context.page;
      addSections(page, context.sections);
      page.object = context.objectSlug;
      page.recordId = context.recordId;
      break;
    }

    case "plugin": {
      page.page = context.page;
      page.pluginId = context.pluginId;
      page.pageId = context.pageId;
      page.params = { ...context.params };
      break;
    }

    default: {
      return context satisfies never;
    }
  }

  return { currentPage: page };
};

/** The composer's chip: what "this" means to the copilot, or null where it means nothing. */
export const describeTurnContext = (
  context: PageContext,
  objects: readonly Pick<DataObject, "labelPlural" | "labelSingular" | "slug">[],
) => {
  switch (context.page) {
    case null:
    case "home": {
      return null;
    }

    case "plugin": {
      return context.title;
    }

    case "object":
    case "record": {
      const object = objects.find((candidate) => candidate.slug === context.objectSlug);

      if (object === undefined) {
        return null;
      }

      if (context.page === "record") {
        return `This ${object.labelSingular.toLowerCase()}`;
      }

      const selected = context.selectedRecordIds.length;

      return selected > 0 ? `${object.labelPlural} · ${selected} selected` : object.labelPlural;
    }

    default: {
      return context satisfies never;
    }
  }
};
