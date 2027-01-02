/** What the shell's sidebar draws: the shell's editor, nothing, or its sections. */
export type SidebarDisplay = "editor" | "hidden" | "sections";

/**
 * Customize draws the editor even where the sidebar is hidden (`collapsed`, or `framed` false:
 * the page alone), so editing wins over both.
 */
export const sidebarDisplayOf = ({
  collapsed,
  editing,
  framed,
}: {
  collapsed: boolean;
  editing: boolean;
  framed: boolean;
}) => {
  if (editing) {
    return "editor" satisfies SidebarDisplay;
  }

  return (collapsed || !framed ? "hidden" : "sections") satisfies SidebarDisplay;
};
