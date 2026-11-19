import type { MDXComponents } from "mdx/types";
import defaultMdxComponents from "fumadocs-ui/mdx";

import {
  AgentTools,
  ExcludedOperations,
  Scopes,
  Slots,
  UiSpecCatalog,
} from "@/components/docs/catalog-tables";
import type { CatalogComponent } from "@/lib/docs/catalog-components";

const catalogComponents: Record<CatalogComponent, MDXComponents[string]> = {
  AgentTools,
  ExcludedOperations,
  Scopes,
  Slots,
  UiSpecCatalog,
};

export const getMDXComponents = (components?: MDXComponents) => ({
  ...defaultMdxComponents,
  ...catalogComponents,
  ...components,
});
