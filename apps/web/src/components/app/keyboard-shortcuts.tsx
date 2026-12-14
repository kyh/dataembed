"use client";

import { isListedPage } from "@repo/contract/plugin/workspace-plugin-schema";
import { pageHref } from "@repo/contract/workspace/workspace-paths";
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
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";

export const useCommandPages = () => {
  const slug = useWorkspaceSlug();
  const plugins = useQuery(orpc.plugins.list.queryOptions({ input: { workspace: slug } }));

  return (plugins.data?.plugins ?? []).flatMap((plugin) =>
    plugin.origin === "workspace"
      ? plugin.pages.filter(isListedPage).map(({ icon, id, title, shortcut }) => ({
          icon,
          id,
          pluginId: plugin.id,
          title,
          shortcut,
        }))
      : [],
  );
};

const PageShortcut = ({
  hotkey,
  pluginId,
  id,
}: {
  hotkey: HotkeyChord;
  pluginId: string;
  id: string;
}) => {
  const slug = useWorkspaceSlug();
  const router = useRouter();
  useHotkey(
    hotkey,
    () => {
      router.push(pageHref(slug, pluginId, id));
    },
    { ignoreInputs: true },
  );

  return null;
};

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

  const pages = useCommandPages();

  const keys = [...Map.groupBy(pages, (page) => page.shortcut)].flatMap(([hotkey, matches]) => {
    const [page] = matches;

    return hotkey && page && matches.length === 1 ? [{ hotkey, page }] : [];
  });

  const dialog = (
    <>
      {keys.map(({ hotkey, page }) => (
        <PageShortcut key={hotkey} hotkey={hotkey} pluginId={page.pluginId} id={page.id} />
      ))}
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
          {keys.length > 0 && (
            <section>
              <h3 className="text-xs font-medium text-muted-foreground">Pages</h3>
              <dl>
                {keys.map(({ hotkey, page }) => (
                  <ShortcutRow key={hotkey} hotkey={hotkey} name={page.title} />
                ))}
              </dl>
            </section>
          )}
        </DialogContent>
      </Dialog>
    </>
  );

  return {
    dialog,
    show: () => {
      setOpen(true);
    },
  };
};
