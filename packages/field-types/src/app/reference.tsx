"use client";

import type { DataObject } from "@repo/contract/object/object-schema";
import { referenceIdOf } from "@repo/contract/record/record-schema";
import { ReadFallback, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type {
  FieldCellProps,
  FieldEditorProps,
  FieldValueContext,
} from "@repo/plugin-sdk/contributions/field-type-app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import { Button } from "@repo/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandItemCheck,
  CommandList,
  CommandSeparator,
  CommandStatus,
} from "@repo/ui/components/command";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Spinner } from "@repo/ui/components/spinner";
import { matchesWords } from "@repo/ui/lib/match-words";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Fragment, useRef, useState } from "react";

const CHIP_CLASS =
  "inline-flex h-6 max-w-full min-w-0 items-center gap-1 rounded-md bg-fill-selected px-2 text-xs font-medium";

const ReferenceChip = ({
  label,
  recordId,
  target,
}: {
  label: string;
  recordId: string;
  target: DataObject | null;
}) => {
  if (!target || target.keyColumns === null) {
    return (
      <span className={CHIP_CLASS}>
        <span className="truncate">{label}</span>
      </span>
    );
  }

  return (
    <RecordLink
      object={target}
      recordId={recordId}
      className={cn(
        CHIP_CLASS,
        "outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50",
      )}
    >
      <Icon name={target.icon} className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </RecordLink>
  );
};

const CLEAR = { id: null, label: "Clear" };

const RecordPicker = ({
  onClear,
  onSelect,
  remember,
  selectedId,
  target,
}: {
  onClear: () => void;
  onSelect: (recordId: string) => void;
  remember: FieldValueContext["remember"];
  selectedId: string | null;
  target: DataObject;
}) => {
  const { orpc, slug } = useHost();
  const [query, setQuery] = useState("");
  const [debounced] = useDebouncedValue(query, { wait: 200 });

  const search = useQuery({
    ...orpc.records.search.queryOptions({
      input: { limit: 20, object: target.id, query: debounced, workspace: slug },
    }),
    placeholderData: keepPreviousData,
  });

  const results = readStateOf(search);
  const searching = query !== debounced || search.isPlaceholderData;

  const plural = target.labelPlural.toLowerCase();

  const found = (results.kind === "ready" ? results.data.results : []).filter(
    ({ label }) => !searching || matchesWords(query, label),
  );

  const clearable = selectedId !== null && query === "" && results.kind === "ready";

  return (
    <Command
      className="w-72"
      label={target.labelPlural}
      items={clearable ? [...found, CLEAR] : found}
      itemToStringValue={({ label }) => label}
      mode="none"
      value={query}
      onValueChange={setQuery}
    >
      <CommandInput placeholder={`Search ${plural}…`} />
      <CommandList>
        {(result: { id: string; label: string } | typeof CLEAR) => {
          const { id, label } = result;

          return id === null ? (
            <Fragment key="clear">
              {found.length > 0 ? <CommandSeparator /> : null}
              <CommandItem value={result} onClick={onClear}>
                <XIcon />
                {label}
              </CommandItem>
            </Fragment>
          ) : (
            <CommandItem
              key={id}
              value={result}
              checked={id === selectedId}
              onClick={() => {
                remember(target.id, id, label);
                onSelect(id);
              }}
            >
              <span className="truncate">{label}</span>
              <CommandItemCheck />
            </CommandItem>
          );
        }}
      </CommandList>
      <CommandStatus className="justify-center">
        {found.length === 0 && results.kind === "ready" && searching ? <Spinner /> : null}
      </CommandStatus>
      {results.kind === "ready" ? null : (
        <div className="flex justify-center px-3 py-6 text-center text-sm">
          <ReadFallback read={results} loading={<Spinner />} />
        </div>
      )}
      <CommandEmpty>
        {results.kind === "ready" && !searching ? `No ${plural} found.` : null}
      </CommandEmpty>
    </Command>
  );
};

const referencedOf = ({
  field,
  context,
  value,
}: Pick<FieldCellProps, "field" | "context" | "value">) => {
  const targetId = field.config.reference?.targetObjectId ?? "";
  const recordId = referenceIdOf(value);

  return {
    label: recordId === null ? "" : context.labelOf(targetId, recordId),
    recordId,
    target: context.objects.get(targetId) ?? null,
  };
};

export const ReferenceCell = (props: FieldCellProps) => {
  const { context, editing } = props;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const { label, recordId, target } = referencedOf(props);

  return (
    <span ref={anchorRef} className="flex h-full min-w-0 items-center">
      {recordId === null ? null : (
        <ReferenceChip target={target} recordId={recordId} label={label} />
      )}
      {editing ? (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) {
              editing.cancel();
            }
          }}
        >
          <PopoverContent anchor={anchorRef} align="start" padding="none" className="w-auto">
            {target ? (
              <RecordPicker
                target={target}
                selectedId={recordId}
                remember={context.remember}
                onSelect={(id) => {
                  editing.commit(id);
                }}
                onClear={() => {
                  editing.commit(null);
                }}
              />
            ) : (
              <p className="px-3 py-2 text-sm text-pretty text-muted-foreground">
                The linked object isn’t available.
              </p>
            )}
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  );
};

export const ReferenceEditor = (props: FieldEditorProps) => {
  const { context, onCommit } = props;
  const [open, setOpen] = useState(false);
  const { label, recordId, target } = referencedOf(props);

  const chip =
    recordId === null ? null : <ReferenceChip target={target} recordId={recordId} label={label} />;

  if (!target) {
    return (
      <div className="px-2 py-1">
        {chip ?? <span className="text-muted-foreground/60">Empty</span>}
      </div>
    );
  }

  return (
    <div className="flex min-h-8 items-center gap-1 px-2">
      {chip}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="tag" />}>
          {recordId === null ? `Link a ${target.labelSingular.toLowerCase()}` : "Change"}
        </PopoverTrigger>
        <PopoverContent align="start" padding="none" className="w-auto">
          <RecordPicker
            target={target}
            selectedId={recordId}
            remember={context.remember}
            onSelect={(id) => {
              setOpen(false);
              void onCommit(id);
            }}
            onClear={() => {
              setOpen(false);
              void onCommit(null);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
};
