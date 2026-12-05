/** What the shell's sidebar draws: the shell's editor, nothing, or its sections. */
export type SidebarDisplay = "editor" | "hidden" | "sections";

/** Customize draws the editor even over a hidden sidebar, so editing wins over `collapsed`. */
export const sidebarDisplayOf = ({
  collapsed,
  editing,
}: {
  collapsed: boolean;
  editing: boolean;
}) => {
  if (editing) {
    return "editor" satisfies SidebarDisplay;
  }

  return (collapsed ? "hidden" : "sections") satisfies SidebarDisplay;
};
