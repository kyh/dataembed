import * as React from "react";

/**
 * Makes a cell's commit run at most once per edit session. Enter/Tab commit and then move focus
 * to the next cell; that focus move blurs the editor (or closes its popover), and that handler
 * would commit the same text a second time (the row's value hasn't caught up with the first
 * write yet), sending the write and recording the undo entry twice. The guard resets when
 * editing starts.
 */
export const useEditSessionCommit = <TArgs extends unknown[]>(
  isEditing: boolean,
  commit: (...args: TArgs) => void,
) => {
  const committedRef = React.useRef(false);

  React.useEffect(() => {
    if (isEditing) {
      committedRef.current = false;
    }
  }, [isEditing]);

  return React.useCallback(
    (...args: TArgs) => {
      if (committedRef.current) {
        return;
      }
      committedRef.current = true;
      commit(...args);
    },
    [commit],
  );
};
