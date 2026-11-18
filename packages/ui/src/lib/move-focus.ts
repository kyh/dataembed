type Focusable = Pick<HTMLElement, "focus">;

/**
 * Focus follows what a "Move to" moved. The menu it was picked from, where focus was, leaves with
 * the thing's old place, so the thing's menu takes focus as it mounts in the new one (the menu's
 * own return of focus finds nothing to go back to).
 */
export const createMoveFocus = () => {
  let following: { id: string; instead?: () => Focusable | undefined } | null = null;

  const take = (id: string) => {
    if (following?.id !== id) {
      return null;
    }

    const taken = following;
    following = null;

    return taken;
  };

  return {
    follow: (id: string, instead?: () => Focusable | undefined) => {
      following = { id, instead };
    },
    mounted: (id: string, menu: Focusable | null) => {
      if (take(id)) {
        menu?.focus();
      }
    },
    notShown: (id: string) => {
      take(id)?.instead?.()?.focus();
    },
    settled: () => {
      following = null;
    },
  };
};

export type MoveFocus = ReturnType<typeof createMoveFocus>;
