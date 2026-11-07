/** What can take focus. */
type Focusable = Pick<HTMLElement, "focus">;

/**
 * Focus follows a card "Move to" moved. Its menu, where focus was, leaves with the old card, so
 * the card's menu in its new column takes focus as it mounts (the menu's own return of focus finds
 * nothing to go back to). A card its column doesn't show, past the loaded ones, hands focus to the
 * column's menu.
 */
export const createMoveFocus = () => {
  const columnMenus = new Map<string, Focusable>();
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
    /** A card mounted, with its menu: the moved one takes focus. */
    cardMounted: (recordId: string, menu: Focusable | null) => {
      if (take(recordId)) {
        menu?.focus();
      }
    },
    /** A ref for a column's menu. */
    columnMenu: (columnKey: string) => (menu: Focusable | null) => {
      if (menu) {
        columnMenus.set(columnKey, menu);
      }
      return () => {
        columnMenus.delete(columnKey);
      };
    },
    /** "Move to" is moving the card to the column. */
    follow: (recordId: string, columnKey: string) => {
      following = { columnKey, recordId };
    },
    /** A move is in the cache: `shown` when the card's new column shows it. */
    moved: (recordId: string, shown: boolean) => {
      const taken = shown ? null : take(recordId);
      if (taken) {
        columnMenus.get(taken.columnKey)?.focus();
      }
    },
  };
};

export type MoveFocus = ReturnType<typeof createMoveFocus>;
