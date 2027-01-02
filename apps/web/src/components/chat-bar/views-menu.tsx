"use client";

import { isListed } from "@repo/contract/object/object-schema";
import { settingsHref, sqlHref, workspacePath } from "@repo/contract/workspace/workspace-paths";
import { usePageContext } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Spinner } from "@repo/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { LayoutGridIcon, SearchIcon, SettingsIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import { useOpenCommandMenu } from "#/components/app/command-menu.tsx";
import { usePickShellFrame } from "#/components/app/shell-frame.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { DATA_PARAM } from "#/components/views/data-param.ts";
import type { ViewChoice } from "#/components/views/use-views.ts";
import { useViews } from "#/components/views/use-views.ts";
import { ViewPick } from "#/components/views/view-pick.tsx";
import { orpc } from "#/orpc/client.ts";

const ROW =
  "flex h-8 shrink-0 items-center gap-2.25 rounded-(--control-radius) px-2 text-start text-(length:--ui-text) outline-none touch:h-10 hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-[current]:bg-fill-selected aria-[current]:font-medium [&>svg]:size-3.75 [&>svg]:shrink-0 [&>svg]:text-muted-foreground";

const Column = ({ children, title }: { children: ReactNode; title: string }) => {
  const id = useId();

  return (
    <section
      aria-labelledby={id}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-px overflow-y-auto p-1.5"
    >
      <h2 id={id} className="truncate px-2 py-1.5 text-xs font-medium text-muted-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
};

const useListedObjects = () => {
  const workspace = useWorkspaceSlug();
  const objects = useQuery(orpc.objects.list.queryOptions({ input: { workspace } }));

  return (objects.data?.objects ?? []).filter(isListed);
};

const useShownView = () => {
  const workspace = useWorkspaceSlug();
  const page = usePageContext();
  const pathname = usePathname();

  const detail = useQuery({
    ...orpc.objects.get.queryOptions({
      input: { object: page.page === "object" ? page.objectSlug : "", workspace },
    }),
    enabled: page.page === "object",
  });

  if (page.page === "object") {
    const view = detail.data?.views.find(({ id }) => id === page.viewId);

    return { id: page.viewId, name: view?.name ?? "Views", type: view?.type ?? null };
  }

  if (page.page === "plugin") {
    return { id: `${page.pluginId}/${page.pageId}`, name: page.title, type: null };
  }

  return pathname === sqlHref(workspace)
    ? { id: "sql", name: "SQL editor", type: null }
    : { id: null, name: "Views", type: null };
};

const useShownData = () => {
  const workspace = useWorkspaceSlug();
  const page = usePageContext();
  const home = usePathname() === workspacePath(workspace);
  const onHome = useSearchParams().get(DATA_PARAM);
  const listed = useListedObjects();
  const onPage = "objectSlug" in page ? page.objectSlug : null;
  const shown = listed.find(({ slug }) => slug === (home ? onHome : onPage));

  return { first: listed[0] ?? null, listed, shown: shown ?? (home ? listed[0] : null) ?? null };
};

const ViewsPanel = ({
  onDone,
  user,
  view,
}: {
  onDone: () => void;
  user: ReactNode;
  view: ReturnType<typeof useShownView>;
}) => {
  const workspace = useWorkspaceSlug();
  const openCommandMenu = useOpenCommandMenu();
  const pickFrame = usePickShellFrame();
  const { first, listed, shown } = useShownData();
  const object = shown ?? first;
  const { choices, creating, editor, showData } = useViews(object?.slug ?? null);

  const viewRow = (choice: ViewChoice) => (
    <ViewPick
      key={choice.id}
      choice={choice}
      className={ROW}
      current={choice.id === view.id}
      disabled={creating}
      onPick={onDone}
    >
      {"making" in choice && choice.making ? <Spinner /> : <Icon name={choice.icon} />}
      <span className="truncate">{choice.title}</span>
    </ViewPick>
  );

  return (
    <>
      <div className="flex max-h-[min(50dvh,24rem)] min-h-0 divide-x">
        <Column title={object ? `View ${object.labelPlural.toLowerCase()} as` : "View"}>
          {choices === null && object !== null ? <Skeleton className="mx-2 h-6" /> : null}
          {(choices ?? []).map((choice) => viewRow(choice))}
          {editor ? viewRow(editor) : null}
        </Column>
        <Column title="Data">
          {listed.map(({ icon, id, labelPlural, slug }) => (
            <button
              key={id}
              type="button"
              aria-current={slug === shown?.slug ? "true" : undefined}
              className={ROW}
              onClick={() => {
                void showData(slug, view.type);
              }}
            >
              <Icon name={icon} />
              <span className="truncate">{labelPlural}</span>
            </button>
          ))}
        </Column>
      </div>
      <div className="flex items-center border-t p-1.5">
        <Link
          href={workspacePath(workspace)}
          className={ROW}
          onNavigate={() => {
            pickFrame("page");
            onDone();
          }}
        >
          <LayoutGridIcon />
          All views
        </Link>
        <button
          type="button"
          className={ROW}
          onClick={() => {
            onDone();
            openCommandMenu();
          }}
        >
          <SearchIcon />
          Search
        </button>
        <Link href={settingsHref(workspace, "general")} onNavigate={onDone} className={ROW}>
          <SettingsIcon />
          Settings
        </Link>
        <span className="ms-auto">{user}</span>
      </div>
    </>
  );
};

/**
 * The chat bar's first button, named for the view that shows: the view and the data, each picked
 * without the other, and the way to everything else while nothing but the page shows. `user`: the
 * workspace and account menu.
 */
export const ViewsMenu = ({ user }: { user: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const view = useShownView();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="soft"
            size="pill"
            aria-label={`Views and data: ${view.name}`}
          />
        }
      >
        <LayoutGridIcon />
        <span className="max-w-18 truncate sm:max-w-40">{view.name}</span>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Views and data"
        side="top"
        align="start"
        padding="none"
        sideOffset={14}
        alignOffset={-8}
        className="w-[min(30rem,calc(100vw-1rem))] gap-0"
      >
        <ViewsPanel
          view={view}
          user={user}
          onDone={() => {
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
};
