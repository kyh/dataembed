"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import type { DataSource } from "@repo/contract/data-source/data-source-schema";
import type { SavedQuery } from "@repo/contract/saved-query/saved-query-schema";
import { SAVED_QUERY_PARAM, settingsHref, sqlHref } from "@repo/contract/workspace/workspace-paths";
import { buttonVariants } from "@repo/ui/components/button";
import { Label } from "@repo/ui/components/label";
import { Skeleton } from "@repo/ui/components/skeleton";
import { Switch } from "@repo/ui/components/switch";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { SquareTerminalIcon } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app/page-header.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { orpc } from "#/orpc/client.ts";

import { SqlLogSheet } from "./sql-log-sheet.tsx";
import { SqlTabBar } from "./sql-tab-bar.tsx";
import { EDITOR_HEIGHT, SqlTabBody } from "./sql-tab-body.tsx";
import type { SqlHistoryEntry } from "./use-sql-history.ts";
import { useSqlHistory } from "./use-sql-history.ts";
import { useSqlLog } from "./use-sql-log.ts";
import type { SqlTab } from "./use-sql-tabs.ts";
import { useSqlTabs } from "./use-sql-tabs.ts";

const TITLE = "SQL console";

const TAB = { icon: "square-terminal", title: TITLE };
const ICON = <SquareTerminalIcon />;
const GHOST_KEY = "dataembed:sql-ghost-text";

const NoSources = ({ workspace }: { workspace: string }) => (
  <div className="flex flex-col items-start gap-3 p-8 text-sm">
    <p className="text-muted-foreground">Connect a database to query it here.</p>
    <Link
      href={settingsHref(workspace, "data-sources")}
      className={buttonVariants({ size: "sm", variant: "outline" })}
    >
      Data sources
    </Link>
  </div>
);

const useGhostSetting = () => {
  const hydrated = useIsHydrated();
  const [chosen, setChosen] = useState<boolean | null>(null);
  const on = chosen ?? (hydrated ? readStored(GHOST_KEY) !== "off" : false);

  const set = (next: boolean) => {
    setChosen(next);
    writeStored(GHOST_KEY, next ? null : "off");
  };

  return { on, set };
};

const ConsoleBody = ({ sources }: { sources: readonly [DataSource, ...DataSource[]] }) => {
  const workspace = useWorkspaceSlug();
  const { dispatch, state } = useSqlTabs(workspace);
  const { history, record } = useSqlHistory(workspace);
  const sqlLog = useSqlLog(workspace);
  const [logOpen, setLogOpen] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const ghost = useGhostSetting();
  const { set: setGhost } = ghost;
  const { clear: clearLog } = sqlLog;

  const aiOn =
    useQuery(orpc.threads.list.queryOptions({ input: { workspace } })).data?.unavailable === null;

  const activeTab = state.tabs.find((tab) => tab.id === state.active);

  const newTab = () => dispatch({ id: crypto.randomUUID(), kind: "open", tab: {} });

  const closeTab = (tab: SqlTab) => {
    const index = state.tabs.findIndex((each) => each.id === tab.id);
    dispatch({ id: tab.id, kind: "close" });

    if (tab.sql.trim() !== "") {
      toast(`Closed “${tab.name}”`, {
        action: {
          label: "Undo",
          onClick: () => {
            dispatch({ index, kind: "restore", tab });
          },
        },
      });
    }
  };

  useHotkey(
    SHORTCUTS.newQueryTab,
    () => {
      newTab();
    },
    { ignoreInputs: false },
  );

  useHotkey(
    SHORTCUTS.closeQueryTab,
    () => {
      if (activeTab) {
        closeTab(activeTab);
      }
    },
    {
      ignoreInputs: false,
    },
  );

  useHotkey(
    SHORTCUTS.queryLog,
    () => {
      setLogOpen((open) => !open);
    },
    { ignoreInputs: false },
  );

  const openSaved = (query: SavedQuery) =>
    dispatch({
      id: crypto.randomUUID(),
      kind: "open",
      tab: {
        dataSource: sources.some((source) => source.id === query.dataSource)
          ? query.dataSource
          : null,
        name: query.name,
        savedQueryId: query.id,
        sql: query.sql,
      },
    });

  const router = useRouter();

  const linkedId = useSearchParams().get(SAVED_QUERY_PARAM);

  const savedQueries = useQuery(orpc.savedQueries.list.queryOptions({ input: { workspace } })).data
    ?.queries;

  const openLinked = useEffectEvent((id: string, queries: readonly SavedQuery[]) => {
    const linked = queries.find((query) => query.id === id);
    const tab = linked ? state.tabs.find((each) => each.savedQueryId === linked.id) : undefined;

    if (tab) {
      dispatch({ id: tab.id, kind: "select" });
    } else if (linked) {
      openSaved(linked);
    }

    router.replace(sqlHref(workspace));
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the address: a saved query's link (the SQL sidebar's) opens it in a tab or goes to the tab that has it, then leaves the URL so a reload doesn't open it again
  useEffect(() => {
    if (linkedId !== null && savedQueries !== undefined) {
      openLinked(linkedId, savedQueries);
    }
  }, [linkedId, savedQueries]);

  const openHistory = (entry: SqlHistoryEntry) =>
    dispatch({
      change: {
        dataSource: sources.some((source) => source.id === entry.dataSource)
          ? entry.dataSource
          : null,
        savedQueryId: null,
        sql: entry.sql,
      },
      id: state.active,
      kind: "change",
    });

  const busyFor = (id: string) => (running: boolean) => {
    setBusy((before) => {
      const next = new Set(before);

      if (running) {
        next.add(id);
      } else {
        next.delete(id);
      }

      return next;
    });
  };

  return (
    <>
      <PageHeader
        icon={ICON}
        tab={TAB}
        title={TITLE}
        actions={
          aiOn ? (
            <div className="flex items-center gap-1.5 pe-1.5">
              <Switch id="sql-ghost-text" checked={ghost.on} onCheckedChange={setGhost} />
              <Label htmlFor="sql-ghost-text" className="text-xs font-normal max-md:sr-only">
                AI suggestions as you type
              </Label>
            </div>
          ) : null
        }
      >
        <SqlTabBar
          busy={busy}
          dispatch={(action) => {
            dispatch(action);
          }}
          state={state}
          onClose={closeTab}
          onNew={() => {
            newTab();
          }}
        />
      </PageHeader>
      {state.tabs.map((tab) => (
        <SqlTabBody
          key={tab.id}
          active={tab.id === state.active}
          aiOn={aiOn}
          dispatch={(action) => {
            dispatch(action);
          }}
          ghostOn={ghost.on}
          history={history}
          sources={sources}
          tab={tab}
          onBusy={busyFor(tab.id)}
          onLog={() => {
            setLogOpen(true);
          }}
          onOpenHistory={(entry) => {
            openHistory(entry);
          }}
          onOpenSaved={(query) => {
            openSaved(query);
          }}
          onSent={(entry) => {
            sqlLog.record(entry);

            if (entry.via !== "explain") {
              record({
                dataSource: tab.dataSource ?? sources[0].id,
                ranAt: entry.at,
                sql: entry.sql,
              });
            }
          }}
        />
      ))}
      <SqlLogSheet log={sqlLog.log} open={logOpen} onClear={clearLog} onOpenChange={setLogOpen} />
    </>
  );
};

export const SqlConsole = () => {
  const workspace = useWorkspaceSlug();

  const { dataSources } = useSuspenseQuery(
    orpc.dataSources.list.queryOptions({ input: { workspace } }),
  ).data;

  const [first, ...rest] = dataSources;

  return first ? (
    <ConsoleBody sources={[first, ...rest]} />
  ) : (
    <>
      <PageHeader icon={ICON} tab={TAB} title={TITLE} />
      <NoSources workspace={workspace} />
    </>
  );
};

export const SqlConsoleSkeleton = () => (
  <>
    <PageHeader icon={ICON} tab={TAB} title={TITLE} />
    <div className="flex flex-col gap-2 px-4 py-3">
      <Skeleton className="h-9 w-56" />
      <Skeleton className={`${EDITOR_HEIGHT} w-full`} />
    </div>
  </>
);
