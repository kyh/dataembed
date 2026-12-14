import * as manifests from "./manifest.generated.ts";

const order: readonly string[] = [
  "core-views",
  "core-record",
  "core-home",
  "core-nav",
  "postgres-source",
  "sales-sample",
  "kanban",
  "calendar",
  "copilot",
  "ai-fill",
  "web-search",
];

const rank = (id: string) => {
  const index = order.indexOf(id);

  return index === -1 ? order.length : index;
};

export const BUNDLED_MANIFESTS = Object.values(manifests).toSorted(
  (a, b) => Number(a.tier !== "core") - Number(b.tier !== "core") || rank(a.id) - rank(b.id),
);

type BundledManifest = (typeof BUNDLED_MANIFESTS)[number];

export type BundledId = BundledManifest["id"];

export const bindingsOf = <T extends { manifest: BundledManifest }>(bindings: readonly T[]) =>
  Object.fromEntries(
    BUNDLED_MANIFESTS.map((manifest) => [
      manifest.id,
      bindings.find((binding) => binding.manifest === manifest) ?? null,
    ]),
  );
