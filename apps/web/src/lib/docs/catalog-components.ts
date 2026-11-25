/**
 * The docs' MDX components whose content comes from the contract (scopes, agent tools, the
 * operations only people do, the layout places, the UI spec catalog). `source.config.ts` keeps them
 * as placeholders in each page's Markdown, which `renderCatalogPlaceholders` fills in; the HTML
 * page renders the components (`components/docs/catalog-tables.tsx`). No imports: the docs config
 * bundles this file.
 */
export const CATALOG_COMPONENTS = [
  "Scopes",
  "AgentTools",
  "ExcludedOperations",
  "Places",
  "UiSpecCatalog",
] as const;

export type CatalogComponent = (typeof CATALOG_COMPONENTS)[number];
