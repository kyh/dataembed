"use client";

import type { ResolvedTheme } from "@repo/contract/layout/layout-schema";
import type { ThemeSummary } from "@repo/contract/theme/theme-schema";
import { themePreviewStyleOf } from "@repo/contract/theme/theme-style";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { CheckIcon } from "lucide-react";

import { useUndo } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { JustMeChip } from "@/components/layout/just-me-chip";
import { useLayout } from "@/components/layout/layout-editor";
import { SettingsPage } from "@/components/settings/settings-page";
import { orpc } from "@/orpc/client";

const SHELL = { surface: "shell" } as const;

const ThemePreview = ({ theme }: { theme: ThemeSummary }) => (
  <div
    data-theme-preview={theme.id}
    aria-hidden="true"
    className="flex h-28 overflow-hidden rounded-lg border bg-background font-sans text-foreground"
  >
    <style>{themePreviewStyleOf(theme.theme, theme.id)}</style>
    {theme.theme.frame === "tabs" ? null : <div className="w-8 shrink-0 bg-shell-frame" />}
    <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
      <span className="font-heading text-lg leading-none">Aa</span>
      <div className="flex gap-1.5">
        <span className="h-4 w-10 rounded-md bg-primary" />
        <span className="h-4 w-8 rounded-md bg-muted" />
        <span className="h-4 w-6 rounded-md border bg-card" />
      </div>
      <span className="text-(length:--ui-text) text-muted-foreground">
        Records, views and people
      </span>
    </div>
  </div>
);

const SOURCE_LABELS = {
  default: "The workspace's default",
  everyone: "Picked for everyone",
  me: "Picked just for you",
} as const satisfies Record<ResolvedTheme["setBy"], string>;

export const AppearanceSettings = () => {
  const workspace = useWorkspaceSlug();
  const layout = useLayout(SHELL);
  const offerUndo = useUndo();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  const pick = useMutation(orpc.layouts.update.mutationOptions());
  const share = useMutation(orpc.layouts.saveForEveryone.mutationOptions());
  const current = layout.theme;
  const pending = pick.isPending || share.isPending;

  const choose = (theme: ThemeSummary) => {
    pick.mutate(
      { ...SHELL, ops: [{ id: theme.id, op: "theme" }], workspace },
      {
        onSuccess: ({ activityIds }) => {
          offerUndo(`Theme set to ${theme.title}`, activityIds);
        },
      },
    );
  };

  return (
    <SettingsPage
      title="Appearance"
      description="The theme the app wears: its colors, fonts, sizes and frame. Picking one changes it for you; any plugin, your workspace's own too, can add themes."
      actions={
        current?.setBy === "me" ? (
          <JustMeChip
            pending={pending}
            onReset={() => {
              pick.mutate(
                { ...SHELL, ops: [{ id: current.id, op: "reset" }], workspace },
                {
                  onSuccess: ({ activityIds }) => {
                    offerUndo("Theme reset", activityIds);
                  },
                },
              );
            }}
            onSaveForEveryone={
              mayShare
                ? () => {
                    share.mutate(
                      { ...SHELL, promote: [current.id], workspace },
                      {
                        onSuccess: ({ activityIds }) => {
                          offerUndo(`${current.title} saved for everyone`, activityIds);
                        },
                      },
                    );
                  }
                : undefined
            }
          />
        ) : null
      }
    >
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {layout.themes.map((theme) => {
          const worn = theme.id === current?.id;

          return (
            <li key={theme.id}>
              <button
                type="button"
                aria-pressed={worn}
                disabled={pending}
                onClick={() => {
                  choose(theme);
                }}
                className={cn(
                  "flex w-full flex-col gap-3 rounded-xl border bg-card p-3 text-start outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50",
                  worn && "ring-2 ring-foreground/80",
                )}
              >
                <ThemePreview theme={theme} />
                <span className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    {theme.title}
                    {worn ? <CheckIcon className="size-3.5" /> : null}
                  </span>
                  {theme.description === null ? null : (
                    <span className="text-xs text-muted-foreground">{theme.description}</span>
                  )}
                  {worn && current !== null ? (
                    <span className="text-xs text-muted-foreground">
                      {SOURCE_LABELS[current.setBy]}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </SettingsPage>
  );
};
