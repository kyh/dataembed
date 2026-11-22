"use client";

import { useState } from "react";
import { CableIcon, KeyRoundIcon, PlusIcon } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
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
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";
import { z } from "zod";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import {
  bridgeTargetSchema,
  createBridgeInput,
  formatPairingCode,
  pairCommand,
} from "@repo/contract/bridge/bridge-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { CodeSnippet } from "@/components/app/code-snippet";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { contractRule } from "@/components/forms/contract-rule";
import { EmptyNote } from "@/components/settings/settings-table";
import { orpc } from "@/orpc/client";

import { BridgeStatusLine } from "./bridge-state";
import { DesktopPairButton } from "./desktop-pair-button";
import { ThisMacSection } from "./this-mac-section";

const WAITING_MS = 2000;
const WATCHING_MS = 15_000;

interface Pairing {
  bridgeId: string;
  code: string;
}

const useBridges = (watching: boolean) => {
  const workspace = useWorkspaceSlug();

  return useQuery({
    ...orpc.bridges.list.queryOptions({ input: { workspace } }),
    refetchInterval: watching ? WAITING_MS : WATCHING_MS,
  });
};

const PairingSteps = ({
  bridge,
  origin,
  pairing,
}: {
  bridge: Bridge | null;
  origin: string;
  pairing: Pairing;
}) => (
  <div className="flex min-w-0 flex-col gap-4 text-sm">
    <p className="text-muted-foreground">
      On the computer that reaches the database, from a checkout of dataembed, run this once (the
      code works once, for 15 minutes), then <code className="font-mono">pnpm bridge run</code>:
    </p>
    <CodeSnippet code={pairCommand(pairing.code, origin)} label="Copy the pairing command" />
    <p className="text-muted-foreground">
      Code: <span className="font-mono font-medium">{formatPairingCode(pairing.code)}</span>
    </p>
    <DesktopPairButton code={pairing.code} />
    <p aria-live="polite" className="rounded-md border px-3 py-2">
      {bridge === null ? "…" : <BridgeStatusLine status={bridge.status} />}
    </p>
  </div>
);

const bridgeName = contractRule(createBridgeInput.shape.name, "Name the computer it runs on.");

const hostRule = contractRule(
  bridgeTargetSchema.shape.host,
  "A bare host name or IP address, as that computer reaches it.",
);

const portRule = contractRule(
  z.coerce.number().pipe(bridgeTargetSchema.shape.port),
  "A port from 1 to 65535.",
);

const NO_BRIDGE = { host: "localhost", name: "", port: "5432" };

const PairBridgeDialog = ({
  onOpenChange,
  open,
  origin,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
  origin: string;
}) => {
  const workspace = useWorkspaceSlug();
  const create = useMutation(orpc.bridges.create.mutationOptions({ meta: { errorToast: false } }));

  const pairing = create.data
    ? { bridgeId: create.data.bridge.id, code: create.data.pairing.code }
    : null;

  const bridges = useBridges(pairing !== null);
  const bridge = bridges.data?.bridges.find(({ id }) => id === pairing?.bridgeId) ?? null;

  const form = useAppForm({
    defaultValues: NO_BRIDGE,
    onSubmit: ({ value }) => {
      create.mutate({
        host: value.host.trim(),
        name: value.name.trim(),
        port: Number(value.port),
        workspace,
      });
    },
  });

  return (
    <FormDialog
      className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] sm:max-w-lg"
      formClassName="flex min-h-0 flex-col"
      open={open}
      onOpenChange={onOpenChange}
      busy={create.isPending}
      onClose={() => {
        form.reset();
        create.reset();
      }}
      onSubmit={() => form.handleSubmit()}
      title="Pair a bridge"
      description="For a database only one computer reaches: localhost, a StrongDM listener, a private or Tailscale address. That computer relays the connection while its bridge runs; rows are never stored on the way."
      submit={
        <Button type="submit" loading={create.isPending}>
          Make a pairing code
        </Button>
      }
      done={
        pairing === null ? null : (
          <div className="flex min-h-0 min-w-0 flex-col gap-6">
            <DialogHeader>
              <DialogTitle>Pair “{create.data?.bridge.name}”</DialogTitle>
              <DialogDescription>
                It will connect only to {create.data?.bridge.target.host}:
                {create.data?.bridge.target.port} on that computer.
              </DialogDescription>
            </DialogHeader>
            <PairingSteps bridge={bridge} origin={origin} pairing={pairing} />
            <DialogFooter>
              <DialogClose render={<Button type="button" />}>Done</DialogClose>
            </DialogFooter>
          </div>
        )
      }
    >
      <FieldGroup>
        <form.AppField name="name" validators={{ onChange: bridgeName }}>
          {(field) => <field.TextField label="Name" maxLength={80} placeholder="Kim's MacBook" />}
        </form.AppField>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <form.AppField name="host" validators={{ onChange: hostRule }}>
            {(field) => (
              <field.TextField
                label="Host"
                description="As that computer reaches it: localhost for sdm, a 100.x or MagicDNS name for Tailscale."
                spellCheck={false}
              />
            )}
          </form.AppField>
          <form.AppField name="port" validators={{ onChange: portRule }}>
            {(field) => <field.TextField label="Port" inputMode="numeric" />}
          </form.AppField>
        </div>
        {create.error ? <FieldError>{create.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};

const NewCodeDialog = ({
  onClose,
  origin,
  pairing,
}: {
  onClose: () => void;
  origin: string;
  pairing: (Pairing & { name: string }) | null;
}) => {
  const bridges = useBridges(pairing !== null);
  const bridge = bridges.data?.bridges.find(({ id }) => id === pairing?.bridgeId) ?? null;

  return (
    <Dialog open={pairing !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Pair “{pairing?.name}” again</DialogTitle>
          <DialogDescription>Its old credential stopped working.</DialogDescription>
        </DialogHeader>
        {pairing === null ? null : (
          <PairingSteps bridge={bridge} origin={origin} pairing={pairing} />
        )}
        <DialogFooter>
          <DialogClose render={<Button type="button" />}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-muted/40">
      <CableIcon className="size-4 text-muted-foreground" />
    </span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm font-medium">{bridge.name}</span>
      <span className="block truncate font-mono text-xs text-muted-foreground">
        {bridge.target.host}:{bridge.target.port}
      </span>
      <span className="block text-xs text-muted-foreground">
        <BridgeStatusLine status={bridge.status} />
        {bridge.owner === null ? null : ` · paired by ${bridge.owner.name}`}
        {bridge.dataSources.length === 0
          ? " · no data source yet"
          : ` · ${bridge.dataSources.map(({ name }) => name).join(", ")}`}
      </span>
    </span>
    <span className="flex gap-1">
      <Button type="button" variant="outline" size="xs" onClick={onPair}>
        <KeyRoundIcon />
        New code<span className="sr-only"> for {bridge.name}</span>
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
 * The computers that relay databases only they reach: each one's target, state and sources, with
 * pairing and revoking for owners and admins.
 */
export const BridgesSection = ({ origin }: { origin: string }) => {
  const workspace = useWorkspaceSlug();
  const mayManage = useMayCall(["bridges", "create"]);
  const [pairingNew, setPairingNew] = useState(false);
  const [again, setAgain] = useState<(Pairing & { name: string }) | null>(null);
  const bridges = useBridges(false);

  const pair = useMutation(
    orpc.bridges.pair.mutationOptions({
      onSuccess: ({ bridge, pairing }) =>
        setAgain({ bridgeId: bridge.id, code: pairing.code, name: bridge.name }),
    }),
  );

  const revoke = useMutation(
    orpc.bridges.revoke.mutationOptions({
      onSuccess: ({ bridge }) => {
        toast.success(bridge === null ? "Bridge removed" : `“${bridge.name}” revoked`);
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
          ? "Its computer stops relaying at once, and the bridge is removed."
          : `Its computer stops relaying at once. ${bridge.dataSources.map(({ name }) => name).join(", ")} can't be read or changed until it's paired again.`,
    });
  };

  const list = bridges.data?.bridges ?? [];

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Bridges</h3>
          <p className="text-xs text-muted-foreground">
            The computers that serve databases only they reach: while a bridge runs, the statements
            of its databases run there, signed in with the passwords saved on it.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setPairingNew(true)}>
          <PlusIcon />
          Pair a bridge
        </Button>
      </div>
      <ThisMacSection bridges={list} />
      {list.length === 0 ? (
        <EmptyNote icon={CableIcon}>
          No computers yet. In the Mac app, Use this Mac; on another computer or a server, pair a
          bridge and run pnpm bridge there. Then connect a data source on it.
        </EmptyNote>
      ) : (
        <ul className="divide-y rounded-lg border">
          {list.map((bridge) => (
            <BridgeRow
              key={bridge.id}
              bridge={bridge}
              onPair={() => pair.mutate({ bridge: bridge.id, workspace })}
              onRevoke={() => confirmRevoke(bridge)}
            />
          ))}
        </ul>
      )}
      <PairBridgeDialog open={pairingNew} onOpenChange={setPairingNew} origin={origin} />
      <NewCodeDialog origin={origin} pairing={again} onClose={() => setAgain(null)} />
    </section>
  );
};
