import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";

export const SHELL = { surface: "shell" } as const satisfies LayoutTarget;

export const barOccupantOf = (layout: Layout) => {
  const place = layout.places.find((candidate) => candidate.place === "bar");

  return place?.sections.find((section) => section.id === place.occupant) ?? null;
};
