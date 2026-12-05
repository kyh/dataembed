import type { Layout, LayoutTarget } from "@repo/contract/layout/layout-schema";

export const SHELL = { surface: "shell" } as const satisfies LayoutTarget;

export const besideOccupantOf = (layout: Layout) => {
  const place = layout.places.find((candidate) => candidate.place === "beside");

  return place?.sections.find((section) => section.id === place.occupant) ?? null;
};
