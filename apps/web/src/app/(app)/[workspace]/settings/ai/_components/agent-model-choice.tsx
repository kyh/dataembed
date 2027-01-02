"use client";

import type { AgentModel } from "@repo/contract/ai/ai-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandCollection,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/lib/toast";
import { useMutation, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { CheckIcon, ChevronsUpDownIcon, GlobeIcon } from "lucide-react";
import { useState } from "react";

import { ReadFallback } from "#/components/app/read-fallback.tsx";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { AdminOnlyNote } from "#/components/settings/admin-only-note.tsx";
import { orpc } from "#/orpc/client.ts";

const usd = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 4,
  minimumFractionDigits: 2,
  style: "currency",
  trailingZeroDisplay: "stripIfInteger",
});

const priceOf = ({ pricing }: AgentModel) =>
  pricing === null
    ? "No listed price"
    : `${usd.format(pricing.input)} in · ${usd.format(pricing.output)} out per million tokens`;

interface ModelChoice {
  id: string | null;
  model: AgentModel;
}

const ModelOption = ({ chosen, model }: { chosen: boolean; model: AgentModel }) => (
  <>
    <CheckIcon className={cn("size-4 shrink-0", !chosen && "invisible")} aria-hidden="true" />
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex items-center gap-1.5">
        <span className="truncate">{model.name}</span>
        {model.searches ? (
          <GlobeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Searches" />
        ) : null}
      </span>
      <span className="truncate text-xs text-muted-foreground">{priceOf(model)}</span>
    </span>
  </>
);

const nameOf = (models: readonly AgentModel[], id: string) =>
  models.find((model) => model.id === id)?.name ?? id;

const ModelPicker = ({
  choice,
  defaultId,
  models,
}: {
  choice: string | null;
  defaultId: string;
  models: AgentModel[];
}) => {
  const workspace = useWorkspaceSlug();
  const [open, setOpen] = useState(false);

  const setModel = useMutation(
    orpc.ai.setModel.mutationOptions({
      onSuccess: ({ defaultModel, model }) => {
        toast.success(
          `Agents run on ${nameOf(models, model ?? defaultModel)} from their next step`,
        );
      },
    }),
  );

  const choose = (model: string | null) => {
    setOpen(false);

    if (model !== choice) {
      setModel.mutate({ model, workspace });
    }
  };

  const defaultModel = models.find(({ id }) => id === defaultId);

  const groups = [
    ...(defaultModel
      ? [{ items: [{ id: null, model: defaultModel }], title: "The deployment's default" }]
      : []),
    { items: models.map((model) => ({ id: model.id, model })), title: "AI Gateway" },
  ] satisfies { items: ModelChoice[]; title: string }[];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="field"
            className="w-full max-w-md justify-between"
            loading={setModel.isPending}
          />
        }
      >
        <span className="truncate">
          {choice === null ? `Default: ${nameOf(models, defaultId)}` : nameOf(models, choice)}
        </span>
        <ChevronsUpDownIcon
          data-icon="inline-end"
          className="size-4 shrink-0 opacity-50"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverContent align="start" padding="none" className="w-(--anchor-width) min-w-80">
        <Command
          label="Models"
          groups={groups}
          itemToStringValue={({ model }: ModelChoice) => `${model.name} ${model.id}`}
        >
          <CommandInput placeholder="Search models…" />
          <CommandEmpty>No model matches.</CommandEmpty>
          <CommandList>
            {(group: (typeof groups)[number]) => (
              <CommandGroup key={group.title} items={group.items}>
                <CommandGroupLabel>{group.title}</CommandGroupLabel>
                <CommandCollection>
                  {(offered: ModelChoice) => (
                    <CommandItem
                      key={offered.id ?? "default"}
                      value={offered}
                      checked={choice === offered.id}
                      onClick={() => {
                        choose(offered.id);
                      }}
                    >
                      <ModelOption chosen={choice === offered.id} model={offered.model} />
                    </CommandItem>
                  )}
                </CommandCollection>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

const ModelNote = ({ model }: { model: AgentModel | undefined }) => {
  if (model === undefined) {
    return (
      <p className="text-sm text-destructive">
        The AI Gateway no longer serves this model: agents fail until an admin picks another.
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      {model.searches
        ? `${model.name} can search the web. ${priceOf(model)}.`
        : `${model.name} can't search the web, so agents won't look anything up online. ${priceOf(model)}.`}
    </p>
  );
};

export const AgentModelChoice = () => {
  const workspace = useWorkspaceSlug();
  const mayChoose = useMayCall(["ai", "setModel"]);
  const read = readStateOf(useQuery(orpc.ai.models.queryOptions({ input: { workspace } })));

  if (read.kind !== "ready") {
    return <ReadFallback read={read} loading={<Skeleton className="h-9 max-w-md" />} />;
  }

  const { defaultModel, model, models, unavailable } = read.data;

  if (unavailable !== null) {
    return <p className="text-sm text-muted-foreground">{unavailable}</p>;
  }

  const runs = models.find(({ id }) => id === (model ?? defaultModel));

  return (
    <div className="flex flex-col gap-3">
      {mayChoose ? (
        <ModelPicker choice={model} defaultId={defaultModel} models={models} />
      ) : (
        <p className="text-sm font-medium">{nameOf(models, model ?? defaultModel)}</p>
      )}
      <ModelNote model={runs} />
      {mayChoose ? null : (
        <AdminOnlyNote>Only workspace admins can choose the model.</AdminOnlyNote>
      )}
    </div>
  );
};
