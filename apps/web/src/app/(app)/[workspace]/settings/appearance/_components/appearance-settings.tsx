"use client";

import type {
  Frame,
  LayoutOp,
  ResolvedTemplate,
  ResolvedTheme,
} from "@repo/contract/layout/layout-schema";
import type { ThemeSummary } from "@repo/contract/theme/theme-schema";
import { themePreviewStyleOf } from "@repo/contract/theme/theme-style";
import { useMayCall } from "@repo/plugin-sdk/app";
import { useMutation } from "@tanstack/react-query";
import { cn } from "cn";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { JustMeChip } from "#/components/layout/just-me-chip.tsx";
import { useLayout } from "#/components/layout/layout-editor.tsx";
import { SettingsCard, SettingsPage } from "#/components/settings/settings-page.tsx";
import { orpc } from "#/orpc/client.ts";

const SHELL = { surface: "shell" } as const;

const EMPTY_THEME = { theme: {} } as const;

const Preview = ({
  frame,
  id,
  theme,
}: {
  frame: Frame;
  id: string;
  theme: Pick<ThemeSummary, "theme">;
}) => (
  <div
    data-theme-preview={id}
    aria-hidden="true"
    className="flex h-[112px] overflow-hidden rounded-lg border bg-background font-sans text-foreground"
  >
    <style>{themePreviewStyleOf(theme.theme, id)}</style>
    {frame === "rail" ? <div className="w-[32px] shrink-0 bg-shell-frame" /> : null}
    {frame === "sidebar" ? <div className="w-[40px] shrink-0 bg-sidebar" /> : null}
    <div className="flex min-w-0 flex-1 flex-col gap-[8px] p-[12px]">
      {frame === "tabs" ? (
        <div className="flex justify-center gap-1">
          <span className="h-2 w-6 rounded-full bg-foreground/70" />
          <span className="h-2 w-6 rounded-full bg-muted" />
          <span className="h-2 w-6 rounded-full bg-muted" />
        </div>
      ) : null}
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
  default: "The workspace's default",
  everyone: "Picked for everyone",
  me: "Picked just for you",
} as const satisfies Record<ResolvedTemplate["setBy"], string>;

const THEME_SOURCE_LABELS = {
  ...SOURCE_LABELS,
  default: "The template's own",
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

  const chipFor = (
    picked: { id: string; setBy: ResolvedTemplate["setBy"]; title: string } | null,
  ) =>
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
  const themeOf = (id: string | null) => layout.themes.find((theme) => theme.id === id);
  const frame = layout.template?.frame ?? "sidebar";

  return (
    <SettingsPage
      title="Appearance"
      description="How the app is laid out and how it looks. Picking changes it for you; any plugin, your workspace's own too, can add templates and themes."
    >
      <SettingsCard
        title="Template"
        description={
          <>
            A template is a frame, a theme, and the sidebar and home page as it lays them out: the
            defaults your workspace&apos;s changes and yours apply over. {chipFor(layout.template)}
          </>
        }
      >
        <ul className={GRID}>
          {layout.templates.map((template) => (
            <Choice
              key={template.id}
              title={template.title}
              description={template.description}
              disabled={pending}
              note={layout.template === null ? null : SOURCE_LABELS[layout.template.setBy]}
              worn={template.id === layout.template?.id}
              onPick={() => {
                write({ id: template.id, op: "template" }, `Template changed to ${template.title}`);
              }}
            >
              <Preview
                frame={template.frame}
                id={template.id}
                theme={themeOf(template.theme) ?? EMPTY_THEME}
              />
            </Choice>
          ))}
        </ul>
      </SettingsCard>
      <SettingsCard
        title="Theme"
        description={
          <>
            Colors, fonts and sizes. The template wears its own; pick another to wear it over the
            template. {chipFor(layout.theme)}
          </>
        }
      >
        <ul className={GRID}>
          {layout.themes.map((theme) => (
            <Choice
              key={theme.id}
              title={theme.title}
              description={theme.description}
              disabled={pending}
              note={layout.theme === null ? null : THEME_SOURCE_LABELS[layout.theme.setBy]}
              worn={theme.id === layout.theme?.id}
              onPick={() => {
                write({ id: theme.id, op: "theme" }, `Theme set to ${theme.title}`);
              }}
            >
              <Preview frame={frame} id={theme.id} theme={theme} />
            </Choice>
          ))}
        </ul>
      </SettingsCard>
    </SettingsPage>
  );
};
