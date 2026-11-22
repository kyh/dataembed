"use client";

import { useState } from "react";
import { KeyRoundIcon, LaptopIcon } from "lucide-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@repo/ui/components/button";
import { FieldError, FieldGroup } from "@repo/ui/components/field";
import { FormDialog } from "@repo/ui/components/form/form-dialog";
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group";
import { toast } from "@repo/ui/components/sonner";
import { useAppForm } from "@repo/ui/lib/form";

import type { Bridge } from "@repo/contract/bridge/bridge-schema";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import type { DesktopBridge, DesktopBridgeState, DesktopDiscovered } from "@/lib/desktop-bridge";
import { desktopBridge } from "@/lib/desktop-bridge";
import { orpc } from "@/orpc/client";

const LOOK_MS = 3000;

type Found = DesktopDiscovered["found"][number];

const targetOf = (found: Found) => `${found.host}:${found.port}`;

const nameFor = (computer: string, found: Found, bridges: readonly Bridge[]) =>
  bridges.some((bridge) => bridge.name.toLowerCase() === computer.toLowerCase())
    ? `${computer} (${targetOf(found)})`
    : computer;

const stateLine = (state: DesktopBridgeState | null) => {
  if (state === null) {
    return "This version of the Mac app can't serve a database: update it.";
  }

  switch (state.status) {
    case "unpaired": {
      return "Not serving a database yet.";
    }

    case "running": {
      return `Serves ${state.target} for ${state.workspace}: online while the app is open.`;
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

const UseThisMacDialog = ({
  bridges,
  desktop,
  onOpenChange,
  open,
}: {
  bridges: readonly Bridge[];
  desktop: DesktopBridge;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const workspace = useWorkspaceSlug();

  const discovered = useQuery({
    enabled: open,
    queryFn: () => desktop.discoverDatabases(),
    queryKey: ["desktop", "discover-databases"],
    staleTime: 0,
  });

  const found = discovered.data?.found ?? [];
  const computer = discovered.data?.computer ?? "This Mac";
  const [picked, setPicked] = useState<string | null>(null);
  const chosen = found.find((entry) => targetOf(entry) === picked) ?? found.at(0) ?? null;

  const create = useMutation(
    orpc.bridges.create.mutationOptions({
      meta: { errorToast: false },
      onSuccess: async ({ bridge, pairing }) => {
        const paired = await desktop.pairBridge(pairing.code);

        if (paired.status === "error") {
          toast.error(paired.message);

          return;
        }

        toast.success(`${bridge.name} serves ${bridge.target.host}:${bridge.target.port}`);
        onOpenChange(false);
      },
    }),
  );

  const form = useAppForm({
    defaultValues: {},
    onSubmit: () => {
      if (chosen !== null) {
        create.mutate({
          host: chosen.host,
          name: nameFor(computer, chosen, bridges),
          port: chosen.port,
          workspace,
        });
      }
    },
  });

  return (
    <FormDialog
      className="sm:max-w-lg"
      open={open}
      onOpenChange={onOpenChange}
      busy={create.isPending}
      onClose={() => create.reset()}
      onSubmit={() => form.handleSubmit()}
      title="Use this Mac"
      description="This Mac serves a database only it reaches: while the app is open, the database's statements run here, signed in with the password you save in its Keychain. Nothing to copy, no code: your click pairs it."
      submit={
        <Button type="submit" loading={create.isPending} disabled={chosen === null}>
          Use this Mac
        </Button>
      }
    >
      <FieldGroup>
        {discovered.isPending ? (
          <p className="text-sm text-muted-foreground">Looking for Postgres on this Mac…</p>
        ) : null}
        {discovered.isSuccess && found.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No Postgres found on ports 5432–5439, in ~/.pgpass, pg_service.conf or sdm status. Start
            it, then open this again.
          </p>
        ) : null}
        {discovered.data === null ? (
          <p className="text-sm text-muted-foreground">
            This version of the Mac app can&rsquo;t look for databases: update it.
          </p>
        ) : null}
        <RadioGroup<string>
          className="gap-1.5"
          value={chosen === null ? "" : targetOf(chosen)}
          onValueChange={(next) => setPicked(next)}
        >
          {found.map((entry) => (
            <label
              key={`${entry.source}:${targetOf(entry)}:${entry.database ?? ""}:${entry.user ?? ""}`}
              className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <RadioGroupItem value={targetOf(entry)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{entry.name}</span>
                <span className="block truncate font-mono text-xs text-muted-foreground">
                  {targetOf(entry)}
                  {entry.database === null ? "" : `/${entry.database}`}
                  {entry.note === null ? "" : ` · ${entry.note}`}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
        {create.error ? <FieldError>{create.error.message}</FieldError> : null}
      </FieldGroup>
    </FormDialog>
  );
};

const SavePasswordDialog = ({
  desktop,
  onOpenChange,
  open,
}: {
  desktop: DesktopBridge;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const [failure, setFailure] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (login: { database: string; password: string; user: string }) =>
      desktop.saveBridgePassword(login),
    onSuccess: (outcome) => {
      if (outcome?.status === "saved") {
        toast.success("Saved in this Mac's Keychain");
        onOpenChange(false);

        return;
      }

      setFailure(
        outcome === null ? "Update the Mac app to save passwords in it." : outcome.message,
      );
    },
  });

  const form = useAppForm({
    defaultValues: { database: "", password: "", user: "" },
    onSubmit: ({ value }) => {
      setFailure(null);
      save.mutate({
        database: value.database.trim(),
        password: value.password,
        user: value.user.trim(),
      });
    },
  });

  return (
    <FormDialog
      className="sm:max-w-md"
      open={open}
      onOpenChange={onOpenChange}
      busy={save.isPending}
      onClose={() => form.reset()}
      onSubmit={() => form.handleSubmit()}
      title="Save a password on this Mac"
      description="Kept in this Mac's Keychain, for the database this Mac serves. dataembed's server never sees it."
      submit={
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
      }
    >
      <FieldGroup>
        <form.AppField name="database">
          {(field) => (
            <field.TextField label="Database" placeholder="postgres" spellCheck={false} />
          )}
        </form.AppField>
        <form.AppField name="user">
          {(field) => <field.TextField label="User" placeholder="postgres" spellCheck={false} />}
        </form.AppField>
        <form.AppField name="password">
          {(field) => <field.TextField label="Password" type="password" />}
        </form.AppField>
        {failure === null ? null : <FieldError>{failure}</FieldError>}
      </FieldGroup>
    </FormDialog>
  );
};

/**
 * In the Mac app: this Mac as a computer that serves a local database, paired by one click of an
 * owner or admin, and the Keychain its passwords are saved in. Nothing in a browser tab.
 */
export const ThisMacSection = ({ bridges }: { bridges: readonly Bridge[] }) => {
  const desktop = desktopBridge();
  const [using, setUsing] = useState(false);
  const [saving, setSaving] = useState(false);

  const state = useQuery({
    enabled: desktop !== null,
    queryFn: () => desktop?.bridgeState() ?? Promise.resolve(null),
    queryKey: ["desktop", "bridge-state"],
    refetchInterval: LOOK_MS,
  });

  if (desktop === null) {
    return null;
  }

  const shown = state.data ?? null;

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-4">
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
        <span className="flex gap-1">
          {shown?.status === "running" || shown?.status === "reconnecting" ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setSaving(true)}>
              <KeyRoundIcon />
              Save a password
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={() => setUsing(true)}>
            <LaptopIcon />
            {shown?.status === "running" ? "Serve another database" : "Use this Mac"}
          </Button>
        </span>
      </div>
      <UseThisMacDialog bridges={bridges} desktop={desktop} open={using} onOpenChange={setUsing} />
      <SavePasswordDialog desktop={desktop} open={saving} onOpenChange={setSaving} />
    </section>
  );
};
