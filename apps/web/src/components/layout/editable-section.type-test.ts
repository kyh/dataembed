import type { ComponentProps } from "react";

import type { EditableSection } from "./editable-section.tsx";

type SectionPlace = ComponentProps<typeof EditableSection>["place"];

export const sidebar: SectionPlace = "sidebar";

// @ts-expect-error -- the chat bar shows its occupant, never an editable section
export const bar: SectionPlace = "bar";
