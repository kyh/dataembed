"use client";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import { uniqueComputerName } from "@repo/contract/bridge/bridge-schema";
import { postgresUrlOf } from "@repo/contract/data-source/postgres-connection";
import { refusalReasonOf } from "@repo/contract/error-data";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { LaptopIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import type { DesktopBridge, DesktopBridgeState, DesktopDiscovered } from "#/lib/desktop-bridge.ts";
import { desktopBridge } from "#/lib/desktop-bridge.ts";
import { orpc } from "#/orpc/client.ts";

import { ConnectSourceDialog } from "./connect-source-dialog.tsx";

const LOOK_MS = 3000;

type Found = DesktopDiscovered["found"][number];

const stateLine = (state: DesktopBridgeState | null) => {
  if (state === null) {
    return "This version of the Mac app can't serve a database: update it.";
  }

  switch (state.status) {
    case "unpaired": {
      return "Not paired: use this Mac to serve the databases only it reaches.";
    }

    case "running": {
      return `Serves ${state.workspace}'s databases on this Mac while the app is open.`;
    }

    case "reconnecting":
    case "error": {
      return state.message;
    }

    default: {
      return state satisfies never;
    }
  }
};

const urlOf = (found: Found) => postgresUrlOf(found);

const FoundRow = ({ found, onAdd }: { found: Found; onAdd: () => void }) => (
  <li className="flex items-center gap-3 px-3 py-2 text-sm">
    <span className="min-w-0 flex-1">
      <span className="block truncate font-medium">{found.name}</span>
      <span className="block truncate font-mono text-xs text-muted-foreground">
        {found.host}:{found.port}
        {found.database === null ? "" : `/${found.database}`}
        {found.hasPassword ? " · password in ~/.pgpass" : ""}
      </span>
    </span>
    <Button type="button" size="xs" variant="outline" onClick={onAdd}>
      <PlusIcon />
      Add<span className="sr-only"> {found.name}</span>
    </Button>
  </li>
);

const FoundList = ({
  desktop,
  onAdd,
}: {
  desktop: DesktopBridge;
  onAdd: (url: string) => void;
}) => {
  const discovered = useQuery({
    queryFn: async () => await desktop.discoverDatabases(),
    queryKey: ["desktop", "discover-databases"],
    staleTime: 30_000,
  });

  if (discovered.isPending) {
    return <p className="text-xs text-muted-foreground">Looking for Postgres on this Mac…</p>;
  }

  if (discovered.data === null || discovered.data === undefined) {
    return (
      <p className="text-xs text-muted-foreground">
        This version of the Mac app can&rsquo;t look for databases: update it.
      </p>
    );
  }

  const { found } = discovered.data;

  return found.length === 0 ? (
    <p className="text-xs text-muted-foreground">
      No Postgres on ports 5432–5439, in ~/.pgpass or pg_service.conf. Any URL this Mac reaches
      works: paste it in Connect.
    </p>
  ) : (
    <ul className="divide-y rounded-md border">
      {found.map((entry) => (
        <FoundRow
          key={`${entry.source}:${urlOf(entry)}`}
          found={entry}
          onAdd={() => {
            onAdd(urlOf(entry));
          }}
        />
      ))}
    </ul>
  );
};

const ownBridgeOf = (state: DesktopBridgeState | null) => {
  switch (state?.status) {
    case "running":
    case "reconnecting":
    case "error": {
      return state.bridge;
    }

    default: {
      return null;
    }
  }
};

/**
 * In the Mac app: this Mac as a computer that serves the databases only it reaches, paired by one
 * click of an owner or admin, and what Postgres's own conventions find on it, each with Add.
 * Nothing in a browser tab.
 */
export const ThisMacBridge = ({ bridges }: { bridges: readonly Bridge[] }) => {
  const desktop = desktopBridge();
  const workspace = useWorkspaceSlug();
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const [adding, setAdding] = useState<string | null>(null);

  const state = useQuery({
    enabled: desktop !== null,
    queryFn: async () => await (desktop?.bridgeState() ?? Promise.resolve(null)),
    queryKey: ["desktop", "bridge-state"],
    refetchInterval: LOOK_MS,
  });

  const claimHere = async (code: string) => {
    const paired = await desktop?.pairBridge(code);

    if (paired?.status === "error") {
      toast.error(paired.message);
    } else {
      toast.success("This Mac serves this workspace's local databases while the app is open");
    }
  };

  const create = useMutation(
    orpc.bridges.create.mutationOptions({
      onSuccess: async ({ pairing }) => {
        await claimHere(pairing.code);
      },
    }),
  );

  const pair = useMutation(
    orpc.bridges.pair.mutationOptions({
      meta: { errorToast: false },
      onError: (error, asked) => {
        if (refusalReasonOf(error) !== "bridge-online") {
          toast.error(error.message);

          return;
        }

        alertDialog.open("Replace the computer serving it?", {
          action: {
            label: "Replace",
            onClick: () => {
              pair.mutate({ ...asked, replaceOnline: true });
            },
            variant: "destructive",
          },
          description: error.message,
        });
      },
      onSuccess: async ({ pairing }) => {
        await claimHere(pairing.code);
      },
    }),
  );

  if (desktop === null) {
    return null;
  }

  const shown = state.data ?? null;
  const serving = shown?.status === "running" || shown?.status === "reconnecting";

  const pairThisMac = async () => {
    const own = ownBridgeOf(shown);
    const known = bridges.find((bridge) => bridge.id === own);

    if (known !== undefined) {
      pair.mutate({ bridge: known.id, workspace });

      return;
    }

    const discovered = await desktop.discoverDatabases();
    const computer = discovered?.computer ?? "This Mac";

    create.mutate({
      name: uniqueComputerName(
        computer,
        bridges.map(({ name }) => name),
      ),
      workspace,
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-card border bg-fill-hover p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
            <LaptopIcon className="size-4 text-muted-foreground" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">This Mac</h3>
            <p className="text-xs text-muted-foreground">{stateLine(shown)}</p>
          </div>
        </div>
        {serving ? null : (
          <Button
            type="button"
            size="sm"
            loading={create.isPending || pair.isPending}
            onClick={() => {
              void pairThisMac();
            }}
          >
            <LaptopIcon />
            Use this Mac
          </Button>
        )}
      </div>
      {serving && mayConnect ? (
        <FoundList
          desktop={desktop}
          onAdd={(url) => {
            setAdding(url);
          }}
        />
      ) : null}
      <ConnectSourceDialog
        open={adding !== null}
        pasted={adding ?? undefined}
        onOpenChange={(open) => {
          if (!open) {
            setAdding(null);
          }
        }}
      />
    </section>
  );
};
