"use client";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import {
  BRIDGE_COMMAND,
  createBridgeInput,
  pairingCodeOfKey,
  uniqueComputerName,
} from "@repo/contract/bridge/bridge-schema";
import { nameKey } from "@repo/contract/workspace/display-name";
import { useMayCall } from "@repo/plugin-sdk/app";
import { alertDialog } from "@repo/ui/components/alert-dialog";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { useAppForm } from "@repo/ui/lib/form";
import { toast } from "@repo/ui/lib/toast";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CableIcon, PlusIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

import { CodeSnippet } from "#/components/app/code-snippet.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { contractRule } from "#/components/forms/contract-rule.ts";
import { EmptyNote } from "#/components/settings/settings-table.tsx";
import { orpc } from "#/orpc/client.ts";

import { BridgeStatusLine } from "./bridge-state.tsx";
import { ThisMacBridge } from "./this-mac-bridge.tsx";

const WATCHING_MS = 15_000;
const WAITING_MS = 2000;
const DEFAULT_ORIGIN = "https://www.dataembed.com";
const KEY_PATTERN = /^[\da-f]{64}$/u;

const useBridges = () => {
  const workspace = useWorkspaceSlug();

  return useQuery({
    ...orpc.bridges.list.queryOptions({ input: { workspace } }),
    refetchInterval: (query) =>
      query.state.data?.bridges.some(({ status }) => status.state === "pairing") === true
        ? WAITING_MS
        : WATCHING_MS,
  });
};

const commandFor = (origin: string, name: string | null) =>
  [
    BRIDGE_COMMAND,
    origin === DEFAULT_ORIGIN ? null : `--url ${origin}`,
    name === null ? null : `--name ${JSON.stringify(name)}`,
  ]
    .filter((part) => part !== null)
    .join(" ");

const AddComputerDialog = ({
  again,
  onOpenChange,
  origin,
}: {
  again: Bridge | null;
  onOpenChange: (open: boolean) => void;
  origin: string | null;
}) => (
  <Dialog open={origin !== null} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>
          {again === null ? "Add a computer" : `Pair “${again.name}” again`}
        </DialogTitle>
        <DialogDescription>
          A computer serves the databases only it reaches: localhost, a private or VPN address, a
          Tailscale name, a tunnel&rsquo;s local port. Their statements run there while its bridge
          runs.
        </DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 flex-col gap-3 text-sm">
        <p className="text-muted-foreground">
          On a Mac, open the Mac app here and choose <strong>Use this Mac</strong>. On any other
          computer or a server, from a checkout of dataembed, run:
        </p>
        <CodeSnippet
          code={commandFor(origin ?? DEFAULT_ORIGIN, again === null ? null : again.name)}
          label="Copy the command"
        />
        <p className="text-muted-foreground">
          It shows a code and opens this page to confirm it: check the code matches, then pair. It
          keeps running, serving this workspace&rsquo;s databases on that computer.
        </p>
      </div>
      <DialogFooter>
        <DialogClose render={<Button type="button" />}>Done</DialogClose>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

const computerName = contractRule(
  createBridgeInput.shape.name,
  "Name the computer, at most 80 characters.",
);

const namesOf = (bridges: readonly Bridge[]) => bridges.map(({ name }) => name);

const namedLike = (bridges: readonly Bridge[], name: string) =>
  bridges.find((bridge) => nameKey(bridge.name) === nameKey(name));

const replaceNote = (known: Bridge, unique: string) => {
  const sources = known.dataSources.map(({ name }) => name).join(", ");
  const moving = sources === "" ? "" : ` ${sources} move to this computer.`;
  const left = `Left unchecked, this computer pairs as “${unique}”.`;

  return known.status.state === "online"
    ? `${known.name} is online now: replacing it stops that computer.${moving} ${left}`
    : `Its old pairing stops.${moving} ${left}`;
};

const ConfirmPairingDialog = ({
  bridges,
  computer,
  onDone,
  pairingKey,
}: {
  bridges: readonly Bridge[];
  computer: string;
  onDone: () => void;
  pairingKey: string;
}) => {
  const workspace = useWorkspaceSlug();

  const paired = (name: string) => {
    toast.success(`${name} is paired: it serves this workspace’s databases while pnpm bridge runs`);
    onDone();
  };

  const create = useMutation(
    orpc.bridges.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ bridge }) => {
        paired(bridge.name);
      },
    }),
  );

  const pair = useMutation(
    orpc.bridges.pair.mutationOptions({
      meta: { errorToast: false },
      onSuccess: ({ bridge }) => {
        paired(bridge.name);
      },
    }),
  );

  const form = useAppForm({
    defaultValues: { name: computer.slice(0, 80), replace: false },
    onSubmit: ({ value }) => {
      const name = value.name.trim();
      const known = namedLike(bridges, name);

      if (known !== undefined && value.replace) {
        pair.mutate({ bridge: known.id, key: pairingKey, replaceOnline: true, workspace });
      } else {
        create.mutate({
          key: pairingKey,
          name: uniqueComputerName(name, namesOf(bridges)),
          workspace,
        });
      }
    },
  });

  const busy = create.isPending || pair.isPending;
  const failure = (create.submittedAt > pair.submittedAt ? create : pair).error;

  return (
    <FormDialog
      className="sm:max-w-md"
      open
      onOpenChange={(open) => {
        if (!open) {
          onDone();
        }
      }}
      busy={busy}
      onClose={() => {
        form.reset();
      }}
      onSubmit={async () => {
        await form.handleSubmit();
      }}
      title="Pair this computer?"
      description="A computer ran pnpm bridge and asked to serve this workspace’s databases. Pair it only if it’s yours, and its terminal shows this code."
      submit={
        <Button type="submit" loading={busy}>
          Pair
        </Button>
      }
    >
      <FieldGroup>
        <p className="rounded-md bg-fill-hover px-3 py-3 text-center font-mono text-2xl font-semibold tracking-widest">
          {pairingCodeOfKey(pairingKey)}
        </p>
        <form.AppField name="name" validators={{ onChange: computerName }}>
          {(field) => (
            <field.TextField
              label="Computer"
              description="What this workspace calls it."
              maxLength={80}
            />
          )}
        </form.AppField>
        <form.Subscribe selector={(state) => state.values.name.trim()}>
          {(name) => {
            const known = namedLike(bridges, name);

            return known === undefined ? null : (
              <form.AppField name="replace">
                {(field) => (
                  <field.CheckboxField
                    label={`Replace “${known.name}”`}
                    description={replaceNote(known, uniqueComputerName(name, namesOf(bridges)))}
                  />
                )}
              </form.AppField>
            );
          }}
        </form.Subscribe>
        {failure ? <FieldError>{failure.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};

const AskedPairing = ({ bridges }: { bridges: readonly Bridge[] }) => {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const pairingKey = params.get("pair") ?? "";

  if (!KEY_PATTERN.test(pairingKey)) {
    return null;
  }

  return (
    <ConfirmPairingDialog
      bridges={bridges}
      computer={params.get("computer") ?? "This computer"}
      pairingKey={pairingKey}
      onDone={() => {
        router.replace(pathname);
      }}
    />
  );
};

const BridgeRow = ({
  bridge,
  onPair,
  onRevoke,
}: {
  bridge: Bridge;
  onPair: () => void;
  onRevoke: () => void;
}) => (
  <li className="flex flex-wrap items-center gap-3 px-4 py-3">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-fill-hover">
      <CableIcon className="size-4 text-muted-foreground" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{bridge.name}</span>
      <span className="block text-xs text-muted-foreground">
        <BridgeStatusLine status={bridge.status} />
        {bridge.owner === null ? null : ` · paired by ${bridge.owner.name}`}
      </span>
      <span className="block truncate text-xs text-muted-foreground">
        {bridge.dataSources.length === 0
          ? "Serves no data source yet"
          : `Serves ${bridge.dataSources.map(({ name }) => name).join(", ")}`}
      </span>
    </span>
    <span className="flex gap-1">
      <Button type="button" variant="secondary" size="xs" onClick={onPair}>
        Pair again<span className="sr-only"> {bridge.name}</span>
      </Button>
      {bridge.status.state === "revoked" && bridge.dataSources.length > 0 ? null : (
        <Button type="button" variant="ghost" size="xs" onClick={onRevoke}>
          Revoke<span className="sr-only"> {bridge.name}</span>
        </Button>
      )}
    </span>
  </li>
);

/**
 * The computers that serve the databases only they reach: each one's state and sources, with
 * pairing (the Mac app's click, or a pairing `pnpm bridge` asked for) and revoking for owners and
 * admins.
 */
export const BridgeList = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const mayManage = useMayCall(["bridges", "create"]);
  const [adding, setAdding] = useState<{ again: Bridge | null } | null>(null);
  const bridges = useBridges();

  const revoke = useMutation(
    orpc.bridges.revoke.mutationOptions({
      onSuccess: ({ bridge }) => {
        toast.success(bridge === null ? "Computer removed" : `“${bridge.name}” revoked`);
      },
    }),
  );

  if (!mayManage) {
    return null;
  }

  const confirmRevoke = (bridge: Bridge) => {
    alertDialog.open(`Revoke “${bridge.name}”?`, {
      action: {
        label: "Revoke",
        onClick: async () => {
          await revoke.mutateAsync({ bridge: bridge.id, workspace });
        },
        variant: "destructive",
      },
      description:
        bridge.dataSources.length === 0
          ? "It stops serving this workspace at once, and is removed."
          : `It stops serving this workspace at once. ${bridge.dataSources.map(({ name }) => name).join(", ")} can't be read or changed until it's paired again.`,
    });
  };

  const list = bridges.data?.bridges ?? [];

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Computers</h3>
          <p className="text-xs text-muted-foreground">
            The computers that serve databases only they reach, each as many as it reaches: while
            its bridge runs, their statements run there, signed in with the passwords kept on it.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            setAdding({ again: null });
          }}
        >
          <PlusIcon data-icon="inline-start" />
          Add a computer
        </Button>
      </div>
      <ThisMacBridge bridges={bridges.isError ? list : bridges.data?.bridges} />
      {list.length === 0 ? (
        <EmptyNote icon={CableIcon}>
          No computers yet. In the Mac app, Use this Mac; on any other computer or a server, run
          pnpm bridge there. Then connect a database it reaches: paste its URL, On a computer.
        </EmptyNote>
      ) : (
        <ul className="divide-y raised">
          {list.map((bridge) => (
            <BridgeRow
              key={bridge.id}
              bridge={bridge}
              onPair={() => {
                setAdding({ again: bridge });
              }}
              onRevoke={() => {
                confirmRevoke(bridge);
              }}
            />
          ))}
        </ul>
      )}
      <AddComputerDialog
        again={adding?.again ?? null}
        origin={adding === null ? null : origin}
        onOpenChange={(open) => {
          if (!open) {
            setAdding(null);
          }
        }}
      />
      <Suspense fallback={null}>
        <AskedPairing bridges={list} />
      </Suspense>
    </section>
  );
};
