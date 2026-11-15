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
    /** `instead` is asked for what takes focus if the thing isn't shown where it went. */
    follow: (id: string, instead?: () => Focusable | undefined) => {
      following = { id, instead };
    },
    /** A thing's menu mounted: the followed one's takes focus, once. */
    mounted: (id: string, menu: Focusable | null) => {
      if (take(id)) {
        menu?.focus();
      }
    },
    /** The thing went where it isn't shown: focus goes where its follow said instead. */
    notShown: (id: string) => {
      take(id)?.instead?.()?.focus();
    },
    /** What the move mounts has mounted: a thing still followed mounted nowhere, so no more. */
    settled: () => {
      following = null;
    },
  };
};

export type MoveFocus = ReturnType<typeof createMoveFocus>;
