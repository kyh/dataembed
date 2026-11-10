type Focusable = Pick<HTMLElement, "focus">;

/**
 * Focus follows a card "Move to" moved: its menu leaves with the old card, so the card's menu in
 * its new column takes focus as it mounts. A card its new column doesn't show hands focus to that
 * column's menu.
 */
export const createMoveFocus = () => {
  const columnMenus = new Map<string, Focusable>();
  // One ref callback per column: a new one each render would detach and attach the menu again.
  const columnMenuRefs = new Map<string, (menu: Focusable | null) => () => void>();
  let following: { columnKey: string; recordId: string } | null = null;

  const take = (recordId: string) => {
    if (following?.recordId !== recordId) {
      return null;
    }
    const taken = following;
    following = null;
    return taken;
  };

  return {
    cardMounted: (recordId: string, menu: Focusable | null) => {
      if (take(recordId)) {
        menu?.focus();
      }
    },
    columnMenu: (columnKey: string) => {
      const known = columnMenuRefs.get(columnKey);
      if (known) {
        return known;
      }
      const ref = (menu: Focusable | null) => {
        if (menu) {
          columnMenus.set(columnKey, menu);
        }
        return () => {
          columnMenus.delete(columnKey);
        };
      };
      columnMenuRefs.set(columnKey, ref);
      return ref;
    },
    follow: (recordId: string, columnKey: string) => {
      following = { columnKey, recordId };
    },
    moved: (recordId: string, shown: boolean) => {
      const taken = shown ? null : take(recordId);
      if (taken) {
        columnMenus.get(taken.columnKey)?.focus();
      }
    },
  };
};

export type MoveFocus = ReturnType<typeof createMoveFocus>;
