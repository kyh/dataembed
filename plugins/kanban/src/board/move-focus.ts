import { createMoveFocus } from "@repo/ui/lib/move-focus";

type Focusable = Pick<HTMLElement, "focus">;

/**
 * A board's focus after "Move to": the card's menu in its new column takes it as it mounts
 * (`createMoveFocus`). A card its new column doesn't show hands focus to that column's menu.
 */
export const createBoardMoveFocus = () => {
  const moveFocus = createMoveFocus();
  const columnMenus = new Map<string, Focusable>();
  // One ref callback per column: a new one each render would detach and attach the menu again.
  const columnMenuRefs = new Map<string, (menu: Focusable | null) => () => void>();

  return {
    cardMounted: moveFocus.mounted,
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
      moveFocus.follow(recordId, () => columnMenus.get(columnKey));
    },
    moved: (recordId: string, shown: boolean) => {
      if (!shown) {
        moveFocus.notShown(recordId);
      }
    },
  };
};

export type BoardMoveFocus = ReturnType<typeof createBoardMoveFocus>;
