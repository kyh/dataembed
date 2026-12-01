import defaultMdxComponents from "fumadocs-ui/mdx";
import type { MDXComponents } from "mdx/types";

import {
  AgentTools,
  ExcludedOperations,
  Places,
  Scopes,
  UiSpecCatalog,
} from "#/components/docs/catalog-tables.tsx";
import type { CatalogComponent } from "#/lib/docs/catalog-components.ts";

const catalogComponents: Record<CatalogComponent, MDXComponents[string]> = {
  AgentTools,
  ExcludedOperations,
  Scopes,
  Places,
  UiSpecCatalog,
};

export const getMDXComponents = (components?: MDXComponents) => ({
  ...defaultMdxComponents,
  ...catalogComponents,
  ...components,
});
