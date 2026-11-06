/**
 * Templates as the service resolves them (`registry.templates`): what a plugin's manifest declares
 * (the plugin card's view of it) joined with the body its server entry binds (objects, fields,
 * views and sample rows), in bundled order.
 */
import type {
  TemplateContribution,
  TemplateObject,
} from "@repo/plugin-sdk/contributions/templates";

import type { RegisteredContributionBase } from "../plugins/registry";

export interface RegisteredTemplate extends RegisteredContributionBase {
  declaration: TemplateContribution;
  /** The bound body's objects, in creation order. */
  objects: readonly TemplateObject[];
}
