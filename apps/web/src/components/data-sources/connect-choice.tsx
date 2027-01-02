"use client";

import type { DataSource, DemoSummary } from "@repo/contract/data-source/data-source-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import { dataSourceSettingsHref } from "@repo/contract/workspace/workspace-paths";
import { useMayCall } from "@repo/plugin-sdk/app";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Icon } from "@repo/ui/components/icon";
import { InputGroupInput } from "@repo/ui/components/input-group";
import { OnboardingField, OnboardingSubmit } from "@repo/ui/components/onboarding";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { CHOICE_ROW, ChoiceFace, ChoiceItem, ChoiceList } from "#/components/views/choice-list.tsx";
import { startingHref } from "#/components/views/data-param.ts";
import { orpc } from "#/orpc/client.ts";

import { useSourceForms } from "./connect-source-dialog.tsx";

const sourceHref = (workspace: string, objects: readonly DataObject[], source: DataSource) => {
  const first = objects.find((object) => object.dataSourceId === source.id && isListed(object));

  return first ? startingHref(workspace, first.slug) : dataSourceSettingsHref(workspace, source.id);
};

/** Opens a source just connected: the views of its first object, else its page in settings. */
export const useOpenConnectedSource = () => {
  const workspace = useWorkspaceSlug();
  const router = useRouter();
  const queryClient = useQueryClient();

  return async (source: DataSource) => {
    const listed = await queryClient
      .query(orpc.objects.list.queryOptions({ input: { workspace } }))
      .catch(() => null);

    const objects: DataObject[] = listed?.objects ?? [];

    router.push(sourceHref(workspace, objects, source));
  };
};

const useConnectDemo = () => {
  const open = useOpenConnectedSource();

  return useMutation(
    orpc.dataSources.connectDemo.mutationOptions({
      onSettled: async (connected) => {
        if (connected) {
          await open(connected.dataSource);
        }
      },
    }),
  );
};

/** A menu of the server's demos: each builds a database of the workspace's own, with its template. */
export const TryDemoMenu = ({
  demos,
  size,
}: Pick<React.ComponentProps<typeof Button>, "size"> & { demos: readonly DemoSummary[] }) => {
  const workspace = useWorkspaceSlug();
  const mayUse = useMayCall(["dataSources", "connectDemo"]);
  const connect = useConnectDemo();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={!mayUse}
        render={<Button variant="secondary" size={size} loading={connect.isPending} />}
      >
        Try a demo
        <ChevronDownIcon data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {demos.map((demo) => (
          <DropdownMenuItem
            key={demo.id}
            className="items-start"
            onClick={() => {
              connect.mutate({ demo: demo.id, workspace });
            }}
          >
            <Icon name={demo.icon} className="mt-0.5" />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{demo.title}</span>
              <span className="text-xs text-muted-foreground">{demo.description}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const firstSentence = (description: string) =>
  description.split(". ")[0]?.replace(/\.$/u, "") ?? "";

const ConnectionField = ({
  lit,
  onConnect,
}: {
  lit: boolean;
  onConnect: (pasted: string | null) => void;
}) => {
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const { choices } = useSourceForms();
  const [typed, setTyped] = useState("");
  const connection = typed.trim();
  const off = !mayConnect || choices.length === 0;

  return (
    <form
      className={cn("flex w-full flex-col gap-2.5", lit ? "items-center" : "items-start")}
      onSubmit={(event) => {
        event.preventDefault();
        onConnect(connection === "" ? null : connection);
      }}
    >
      <OnboardingField lit={lit} data-disabled={off}>
        <InputGroupInput
          aria-label="Connection string"
          autoCapitalize="none"
          autoComplete="off"
          disabled={off}
          placeholder="postgresql://user:password@host/db"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <OnboardingSubmit aria-label="Connect" disabled={off || connection === ""} />
      </OnboardingField>
      <Button
        variant="ghost"
        size="sm"
        disabled={off}
        onClick={() => {
          onConnect(null);
        }}
      >
        Enter the details by hand
      </Button>
    </form>
  );
};

/**
 * A workspace's first source, offered while it has none: its own database, or a demo, which stays
 * when one is connected later. `onConnect`: opens the connect dialog, on the string typed here if
 * any. `onLook`: a demo is pointed at or focused. `step`: it stands alone in the middle of a page,
 * not in settings.
 */
export const ConnectChoice = ({
  onConnect,
  onLook,
  step = false,
}: {
  onConnect: (pasted: string | null) => void;
  onLook?: (demo: DemoSummary) => void;
  step?: boolean;
}) => {
  const workspace = useWorkspaceSlug();
  const sources = useSuspenseQuery(orpc.dataSources.list.queryOptions({ input: { workspace } }));
  const mayConnect = useMayCall(["dataSources", "connect"]);
  const mayUseDemo = useMayCall(["dataSources", "connectDemo"]);
  const connect = useConnectDemo();
  const { demos } = sources.data;
  const [looked, setLooked] = useState<string | null>(null);

  return (
    <div className="flex w-full flex-col gap-5">
      <ConnectionField lit={step} onConnect={onConnect} />
      {demos.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className={cn("text-xs text-muted-foreground", step && "text-center")}>
            Or start with a demo
          </h2>
          <ChoiceList label="Demos">
            {demos.map((demo) => {
              const pending = connect.isPending && connect.variables.demo === demo.id;

              return (
                <ChoiceItem
                  key={demo.id}
                  looked={looked === demo.id}
                  onLook={() => {
                    setLooked(demo.id);
                    onLook?.(demo);
                  }}
                >
                  <button
                    type="button"
                    aria-busy={pending}
                    aria-disabled={connect.isPending}
                    disabled={!mayUseDemo}
                    className={CHOICE_ROW}
                    onClick={() => {
                      if (!connect.isPending) {
                        connect.mutate({ demo: demo.id, workspace });
                      }
                    }}
                  >
                    <ChoiceFace
                      description={firstSentence(demo.description)}
                      icon={demo.icon}
                      pending={pending}
                      title={demo.title}
                    />
                  </button>
                </ChoiceItem>
              );
            })}
          </ChoiceList>
        </section>
      ) : null}
      {mayConnect ? null : (
        <AdminOnlyNote>Only workspace owners and admins can connect a database.</AdminOnlyNote>
      )}
    </div>
  );
};
