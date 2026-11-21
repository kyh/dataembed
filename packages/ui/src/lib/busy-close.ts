/**
 * How a dialog or sheet that saves closes. Idle, any close goes through. While `busy` (its save is
 * out) none does: not Escape, an outside press, its close button or Cancel, so it stays where the
 * person is to show the save's refusal, or its Undo once it lands. Spread `root` on the `Dialog` or
 * `Sheet` and `content` on its content; a Cancel of its own takes `cancel` and `closeDisabled`.
 */
export const busyClose = ({ busy, onClose }: { busy: boolean; onClose: () => void }) => {
  const cancel = () => {
    if (!busy) {
      onClose();
    }
  };

  return {
    cancel,
    closeDisabled: busy,
    content: { showCloseButton: !busy },
    root: {
      onOpenChange: (open: boolean) => {
        if (!open) {
          cancel();
        }
      },
    },
  };
};
