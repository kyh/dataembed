"use client";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import { uniqueComputerName } from "@repo/contract/bridge/bridge-schema";
import { postgresUrlOf } from "@repo/contract/data-source/postgres-connection";
import { refusalReasonOf } from "@repo/contract/error-data";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/lib/toast";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LaptopIcon, PlusIcon } from "lucide-react";
import { useEffect } from "react";

import { pastedConnection } from "#/components/app/desktop-connection-link.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { useDesktopBridge } from "#/hooks/use-desktop-bridge.ts";
import type { DesktopBridge, DesktopDiscovered } from "#/lib/desktop-bridge.ts";
import { orpc } from "#/orpc/client.ts";

import type { ThisMac } from "./this-mac.ts";
import { thisMacOf } from "./this-mac.ts";

const bridgeStateOptions = (desktop: DesktopBridge) =>
  queryOptions({
    queryFn: async () => await desktop.bridgeState(),
    queryKey: ["desktop", "bridge-state"],
    staleTime: 0,
  });

const discoveryOptions = (desktop: DesktopBridge) =>
  queryOptions({
    queryFn: async () => await desktop.discoverDatabases(),
    queryKey: ["desktop", "discover-databases"],
    staleTime: 30_000,
  });

type Found = DesktopDiscovered["found"][number];

const lineOf = (mac: ThisMac) => {
  switch (mac.kind) {
    case "loading": {
      return null;
    }

    case "unsupported": {
      return "This version of the Mac app can't serve a database: update it.";
    }

    case "unpaired": {
      return "Not paired: use this Mac to serve the databases only it reaches.";
    }

    case "serving":
    case "elsewhere": {
      return mac.state.status === "running"
        ? `Serves ${mac.state.workspace}'s databases on this Mac while the app is open.`
        : mac.state.message;
    }

    case "stopped": {
      return mac.message;
    }

    default: {
      return mac satisfies never;
    }
  }
};

const listedOf = (mac: ThisMac) => {
  switch (mac.kind) {
    case "serving": {
      return mac.bridge;
    }

    case "stopped": {
      return mac.again;
    }

    default: {
      return null;
    }
  }
};

const served = () => {
  toast.success("This Mac serves this workspace’s local databases while the app is open");
};

const pairedWithOf = (mac: ThisMac) => {
  if (mac.kind !== "elsewhere") {
    return "";
  }

  const other = mac.state.status === "running" ? mac.state.workspace : "another workspace";

  return ` It's paired with ${other}, whose databases on this Mac can't be read or changed until another computer serves them.`;
};

const stopNote = (mac: ThisMac) => {
  const forgets = `This Mac stops serving databases, and forgets its pairing and the passwords kept on it.${pairedWithOf(mac)}`;

  const sources = (listedOf(mac)?.dataSources ?? []).map(({ name }) => name).join(", ");

  return sources === ""
    ? forgets
    : `${forgets} ${sources} can't be read or changed until another computer serves them, and this Mac pairs as a new computer next time.`;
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
    <Button type="button" size="xs" variant="secondary" onClick={onAdd}>
      <PlusIcon data-icon="inline-start" />
      Add<span className="sr-only"> {found.name}</span>
    </Button>
  </li>
);

const FoundList = ({ desktop }: { desktop: DesktopBridge }) => {
  const discovered = useQuery(discoveryOptions(desktop));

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
    <ul className="divide-y raised">
      {found.map((entry) => (
        <FoundRow
          key={`${entry.source}:${urlOf(entry)}`}
          found={entry}
          onAdd={() => {
            pastedConnection.set(urlOf(entry));
          }}
        />
      ))}
    </ul>
  );
};

const ThisMacCard = ({
  bridges,
  desktop,
}: {
  bridges: readonly Bridge[] | undefined;
  desktop: DesktopBridge;
}) => {
  const workspace = useWorkspaceSlug();
  const mayConnect = useMayCall(["dataSources", "connect"]);

  const queryClient = useQueryClient();
  const state = useQuery(bridgeStateOptions(desktop));
  const { refetch } = state;

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the shell's bridge-state events: its relay runs outside the page and reports each change through them
  useEffect(
    () =>
      desktop.onBridgeState((shown) => {
        queryClient.setQueryData(bridgeStateOptions(desktop).queryKey, shown);
      }),
    [desktop, queryClient],
  );

  const claim = async (code: string) => {
    const paired = await desktop.pairBridge(code);
    await refetch();

    if (paired.status === "error") {
      throw new Error(paired.message);
    }
  };

  const create = useMutation({
    mutationFn: async (taken: readonly string[]) => {
      const discovered = await queryClient.query(discoveryOptions(desktop));

      const { bridge, pairing } = await orpc.bridges.create.call({
        name: uniqueComputerName(discovered?.computer ?? "This Mac", taken),
        workspace,
      });

      try {
        await claim(pairing.code);
      } catch (error) {
        await orpc.bridges.revoke.call({ bridge: bridge.id, workspace }).catch(() => null);

        throw error;
      }
    },
    mutationKey: orpc.bridges.create.mutationKey(),
    onSuccess: served,
  });

  const pair = useMutation({
    meta: { errorToast: false },
    mutationFn: async ({ bridge, replaceOnline }: { bridge: string; replaceOnline: boolean }) => {
      const { pairing } = await orpc.bridges.pair.call({ bridge, replaceOnline, workspace });
      await claim(pairing.code);
    },
    mutationKey: orpc.bridges.pair.mutationKey(),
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
    onSuccess: served,
  });

  const stop = useMutation({
    mutationFn: async () => {
      const left = await desktop.unpairBridge();
      await refetch();

      if (left.status === "error") {
        throw new Error(left.message);
      }
    },
    mutationKey: orpc.bridges.revoke.mutationKey(),
    onSuccess: () => {
      toast.success("This Mac no longer serves this workspace’s databases");
    },
  });

  const mac = thisMacOf(state.data, bridges);
  const line = lineOf(mac);
  const offersUse = mac.kind === "unpaired" || mac.kind === "stopped";

  const offersStop =
    mac.kind === "serving" || mac.kind === "elsewhere" || (mac.kind === "stopped" && mac.paired);

  const useThisMac = () => {
    const again = mac.kind === "stopped" ? mac.again : null;

    if (again === null) {
      create.mutate((bridges ?? []).map(({ name }) => name));
    } else {
      pair.mutate({ bridge: again.id, replaceOnline: false });
    }
  };

  const confirmStop = () => {
    alertDialog.open("Stop using this Mac?", {
      action: {
        label: "Stop",
        onClick: async () => {
          await stop.mutateAsync();
        },
        variant: "destructive",
      },
      description: stopNote(mac),
    });
  };

  return (
    <section className="flex flex-col gap-3 raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-fill-hover">
            <LaptopIcon className="size-4 text-muted-foreground" />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold">This Mac</h3>
            {line === null ? null : <p className="text-xs text-muted-foreground">{line}</p>}
          </div>
        </div>
        <span className="flex gap-1">
          {offersStop ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              loading={stop.isPending}
              disabled={create.isPending || pair.isPending}
              onClick={confirmStop}
            >
              Stop using this Mac
            </Button>
          ) : null}
          {offersUse ? (
            <Button
              type="button"
              size="sm"
              loading={create.isPending || pair.isPending}
              disabled={stop.isPending}
              onClick={useThisMac}
            >
              <LaptopIcon data-icon="inline-start" />
              Use this Mac
            </Button>
          ) : null}
        </span>
      </div>
      {mac.kind === "serving" && mayConnect ? <FoundList desktop={desktop} /> : null}
    </section>
  );
};

/**
 * In the Mac app: this Mac as a computer that serves the databases only it reaches, paired by one
 * click of an owner or admin and stopped by another, and what Postgres's own conventions find on
 * it, each with Add. `bridges`: the workspace's, undefined while they load. Nothing in a browser
 * tab.
 */
export const ThisMacBridge = ({ bridges }: { bridges: readonly Bridge[] | undefined }) => {
  const desktop = useDesktopBridge();

  return desktop === null ? null : <ThisMacCard bridges={bridges} desktop={desktop} />;
};
