import type { ComponentProps } from "react";

import type { EditableSection } from "./editable-section";

type SectionSlot = ComponentProps<typeof EditableSection>["slot"];

export const sidebar: SectionSlot = "shell.sidebar";

// @ts-expect-error -- the side panel shows its occupant, never an editable section
export const sidePanel: SectionSlot = "shell.sidePanel";
