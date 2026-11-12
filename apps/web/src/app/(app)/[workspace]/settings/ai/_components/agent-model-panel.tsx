"use client";

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckIcon, ChevronsUpDownIcon, GlobeIcon } from "lucide-react";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Skeleton } from "@repo/ui/components/skeleton";
import { toast } from "@repo/ui/components/sonner";
import { cn } from "cn";

import type { AgentModel } from "@repo/contract/ai/ai-schema";
import { useMayCall } from "@repo/plugin-sdk/app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { ReadFallback } from "@/components/app/read-fallback";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { AdminOnlyNote } from "@/components/settings/admin-only-note";
import { orpc } from "@/orpc/client";

/** The gateway prices in US dollars, whoever reads it. */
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
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            className="w-full max-w-md justify-between font-normal"
            loading={setModel.isPending}
          />
        }
      >
        <span className="truncate">
          {choice === null ? `Default: ${nameOf(models, defaultId)}` : nameOf(models, choice)}
        </span>
        <ChevronsUpDownIcon className="size-4 shrink-0 opacity-50" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--anchor-width) min-w-80 p-0">
        <Command>
          <CommandInput placeholder="Search models…" />
          <CommandList>
            <CommandEmpty>No model matches.</CommandEmpty>
            {defaultModel ? (
              <CommandGroup heading="The deployment's default">
                <CommandItem
                  value="default"
                  keywords={[defaultModel.name, defaultModel.id]}
                  onSelect={() => choose(null)}
                >
                  <ModelOption chosen={choice === null} model={defaultModel} />
                </CommandItem>
              </CommandGroup>
            ) : null}
            <CommandGroup heading="AI Gateway">
              {models.map((model) => (
                <CommandItem
                  key={model.id}
                  value={model.id}
                  keywords={[model.name]}
                  onSelect={() => choose(model.id)}
                >
                  <ModelOption chosen={choice === model.id} model={model} />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
};

/** What agents can do on it, or why they fail: a model the gateway dropped answers nothing. */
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

export const AgentModelPanel = () => {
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
