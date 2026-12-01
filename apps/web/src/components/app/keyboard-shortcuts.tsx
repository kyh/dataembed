"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Kbd } from "@repo/ui/components/kbd";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import { useState } from "react";

import { SHORTCUTS } from "#/lib/shortcuts.ts";

const GROUPS = [
  ...Map.groupBy(Object.values(SHORTCUTS), (shortcut) => shortcut.meta?.group ?? "Anywhere"),
];

const ShortcutRow = ({ hotkey, name }: { hotkey: HotkeyChord; name: string }) => (
  <div className="flex items-center justify-between gap-4 py-1.5 text-sm">
    <dt>{name}</dt>
    <dd>
      <Kbd>{useHotkeyLabel(hotkey)}</Kbd>
    </dd>
  </div>
);

/** The list of the app's shortcuts, opened with `?` (outside a field) or by `show`. */
export const useKeyboardShortcuts = () => {
  const [open, setOpen] = useState(false);
  useHotkey(SHORTCUTS.shortcuts, () => {
    setOpen((before) => !before);
  });

  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            A single key works while you aren&apos;t typing in a field.
          </DialogDescription>
        </DialogHeader>
        {GROUPS.map(([group, shortcuts]) => (
          <section key={group} className="flex flex-col">
            <h3 className="text-xs font-medium text-muted-foreground">{group}</h3>
            <dl className="divide-y">
              {shortcuts.map((shortcut) => (
                <ShortcutRow
                  key={shortcut.id}
                  hotkey={shortcut.defaultHotkey}
                  name={shortcut.meta?.name ?? shortcut.id}
                />
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  );

  return {
    dialog,
    show: () => {
      setOpen(true);
    },
  };
};
