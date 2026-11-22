import type { ComponentProps } from "react";

import type { SectionFrame } from "./editable-section";

type FrameSlot = ComponentProps<typeof SectionFrame>["slot"];

export const sidebar: FrameSlot = "shell.sidebar";

// @ts-expect-error -- the side panel shows its occupant with no frame
export const sidePanel: FrameSlot = "shell.aside";
