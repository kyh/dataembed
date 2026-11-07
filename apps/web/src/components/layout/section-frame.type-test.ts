/**
 * Compile-time test of what a section frame takes: typecheck compiles this file and nothing runs
 * it. A `@ts-expect-error` whose line compiles fails typecheck.
 */
import type { ComponentProps } from "react";

import type { SectionFrame } from "./section-frame";

type FrameSlot = ComponentProps<typeof SectionFrame>["slot"];

export const sidebar: FrameSlot = "shell.sidebar";
// @ts-expect-error -- the side panel shows its occupant with no frame
export const sidePanel: FrameSlot = "shell.aside";
