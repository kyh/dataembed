"use client";

import type { LayoutOp, ResolvedTheme } from "@repo/contract/layout/layout-schema";
import type { ThemeSummary } from "@repo/contract/theme/theme-schema";
import { themePreviewStyleOf } from "@repo/contract/theme/theme-style";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { SHELL } from "#/components/app/shell-layout.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { useLayout } from "#/components/layout/layout-editor.tsx";
import { SettingsCard, SettingsPage } from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";

const Preview = ({ id, theme }: { id: string; theme: Pick<ThemeSummary, "theme"> }) => (
  <div
    data-theme-preview={id}
    aria-hidden="true"
    className="flex h-[112px] overflow-hidden rounded-lg border bg-background font-sans text-foreground"
  >
    <style>{themePreviewStyleOf(theme.theme, id)}</style>
    <div className="flex w-[52px] shrink-0 bg-sidebar">
      <div className="w-[14px] bg-fill-hover" />
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-[8px] p-[12px]">
      <span className="font-heading text-lg leading-none">Aa</span>
      <div className="flex gap-1.5">
        <span className="h-4 w-10 rounded-md bg-primary" />
        <span className="h-4 w-8 rounded-md bg-muted" />
        <span className="h-4 w-6 rounded-md border bg-card" />
      </div>
      <span className="truncate text-(length:--ui-text) text-muted-foreground">
        Records and views
      </span>
    </div>
  </div>
);

const SOURCE_LABELS = {
  default: "The app's default",
  everyone: "Set for everyone",
  me: "Your pick",
} as const satisfies Record<ResolvedTheme["setBy"], string>;

const Choice = ({
  children,
  description,
  disabled,
  note,
  onPick,
  title,
  worn,
}: {
  children: ReactNode;
  description: string | null;
  disabled: boolean;
  note: string | null;
  onPick: () => void;
  title: string;
  worn: boolean;
}) => (
  <li>
    <button
      type="button"
      aria-pressed={worn}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex h-full w-full flex-col gap-3 rounded-card border p-3 text-start outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50",
        worn && "border-foreground/25 bg-fill-selected hover:bg-fill-selected",
      )}
    >
      {children}
      <span className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          {title}
          {worn ? <CheckIcon className="size-3.5" /> : null}
        </span>
        {description === null ? null : (
          <span className="text-xs text-muted-foreground">{description}</span>
        )}
        {worn && note !== null ? (
          <span className="text-xs text-muted-foreground">{note}</span>
        ) : null}
      </span>
    </button>
  </li>
);

const GRID = "grid gap-3 sm:grid-cols-2 lg:grid-cols-3";

const usePick = () => {
  const workspace = useWorkspaceSlug();
  const offerUndo = useUndo();
  const mayShare = useMayCall(["layouts", "saveForEveryone"]);
  const pick = useMutation(orpc.layouts.update.mutationOptions());
  const share = useMutation(orpc.layouts.saveForEveryone.mutationOptions());

  const write = (op: LayoutOp, announced: string) => {
    pick.mutate(
      { ...SHELL, ops: [op], workspace },
      {
        onSuccess: ({ activityIds }) => {
          offerUndo(announced, activityIds);
        },
      },
    );
  };

  const chipFor = (picked: { id: string; setBy: ResolvedTheme["setBy"]; title: string } | null) =>
    picked?.setBy === "me" ? (
      <JustMeChip
        pending={pick.isPending || share.isPending}
        onReset={() => {
          write({ id: picked.id, op: "reset" }, `${picked.title} reset`);
        }}
        onSaveForEveryone={
          mayShare
            ? () => {
                share.mutate(
                  { ...SHELL, promote: [picked.id], workspace },
                  {
                    onSuccess: ({ activityIds }) => {
                      offerUndo(`${picked.title} saved for everyone`, activityIds);
                    },
                  },
                );
              }
            : undefined
        }
      />
    ) : null;

  return { chipFor, pending: pick.isPending || share.isPending, write };
};

export const AppearanceSettings = () => {
  const layout = useLayout(SHELL);
  const { chipFor, pending, write } = usePick();

  return (
    <SettingsPage
      title="Appearance"
      description="Choose how the app looks: colors, fonts and sizes. Your choice applies only to you. Plugins can add more themes."
    >
      <SettingsCard title="Theme" actions={chipFor(layout.theme)}>
        <ul className={GRID}>
          {layout.themes.map((theme) => (
            <Choice
              key={theme.id}
              title={theme.title}
              description={theme.description}
              disabled={pending}
              note={layout.theme === null ? null : SOURCE_LABELS[layout.theme.setBy]}
              worn={theme.id === layout.theme?.id}
              onPick={() => {
                write({ id: theme.id, op: "theme" }, `Theme set to ${theme.title}`);
              }}
            >
              <Preview id={theme.id} theme={theme} />
            </Choice>
          ))}
        </ul>
      </SettingsCard>
    </SettingsPage>
  );
};
