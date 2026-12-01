import type { ComponentProps } from "react";

import type { EditableSection } from "./editable-section.tsx";

type SectionPlace = ComponentProps<typeof EditableSection>["place"];

export const sidebar: SectionPlace = "sidebar";

// @ts-expect-error -- the side panel shows its occupant, never an editable section
export const beside: SectionPlace = "beside";
