/** What can take focus. */
type Focusable = Pick<HTMLElement, "focus">;

/**
 * Focus follows a section "Move to …" moved to another slot. Its menu, where focus was, leaves
 * with the old frame, so the frame's menu in its new slot takes focus as it mounts (the menu's own
 * return of focus finds nothing to go back to).
 */
export const createMoveFocus = () => {
  let following: string | null = null;

  return {
    /** "Move to …" is moving the section to another slot. */
    follow: (sectionId: string) => {
      following = sectionId;
    },
    /** A frame mounted, with its menu: the moved section's takes focus. */
    frameMounted: (sectionId: string, menu: Focusable | null) => {
      if (following === sectionId) {
        following = null;
        menu?.focus();
      }
    },
    /** The page shows the changes on their way: a move that mounted no frame (no preview) follows no more. */
    settled: () => {
      following = null;
    },
  };
};

export type MoveFocus = ReturnType<typeof createMoveFocus>;
