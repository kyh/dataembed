"use client";

import { useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import type { CrmObject } from "@repo/contract/object/object-schema";
import { referenceIdOf } from "@repo/contract/record/record-schema";
import { ReadFallback, RecordLink, useHost } from "@repo/plugin-sdk/app";
import type {
  FieldCellProps,
  FieldEditorProps,
  FieldValueContext,
} from "@repo/plugin-sdk/contributions/field-type-app";
import { readStateOf } from "@repo/plugin-sdk/read-state";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Spinner } from "@repo/ui/components/spinner";
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

const CHIP_CLASS =
  "inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs font-medium";

const ReferenceChip = ({
  label,
  recordId,
  target,
}: {
  label: string;
  recordId: string;
  target: CrmObject | null;
}) => {
  if (!target || target.primaryKey === null) {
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
      className={`${CHIP_CLASS} outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50`}
    >
      <Icon name={target.icon} className="size-3 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </RecordLink>
  );
};

/** A record picked is named to the field's context first: the chip that shows next reads it. */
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
  target: CrmObject;
}) => {
  const { orpc, slug } = useHost();
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 200);
  const results = readStateOf(
    useQuery({
      ...orpc.records.search.queryOptions({
        input: { limit: 20, object: target.id, query: debounced, workspace: slug },
      }),
      placeholderData: keepPreviousData,
    }),
  );
  const plural = target.labelPlural.toLowerCase();
  const found = results.kind === "ready" ? results.data.results : [];

  return (
    <Command shouldFilter={false} className="w-72">
      <CommandInput value={query} onValueChange={setQuery} placeholder={`Search ${plural}…`} />
      <CommandList>
        {selectedId === null ? null : (
          <CommandGroup>
            <CommandItem value="__clear__" onSelect={onClear} className="text-muted-foreground">
              <XIcon />
              Clear
            </CommandItem>
          </CommandGroup>
        )}
        {/* Not cmdk's Empty: it counts Clear as an item, so it would never show. */}
        {found.length === 0 ? (
          <div className="flex justify-center px-3 py-6 text-center text-sm">
            {results.kind === "ready" ? (
              `No ${plural} found.`
            ) : (
              <ReadFallback read={results} loading={<Spinner />} />
            )}
          </div>
        ) : (
          <CommandGroup>
            {found.map((result) => (
              <CommandItem
                key={result.id}
                value={result.id}
                data-checked={result.id === selectedId}
                onSelect={() => {
                  remember(target.id, result.id, result.label);
                  onSelect(result.id);
                }}
              >
                <span className="truncate">{result.label}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
};

const referencedOf = ({
  attribute,
  context,
  value,
}: Pick<FieldCellProps, "attribute" | "context" | "value">) => {
  const targetId = attribute.config.reference?.targetObjectId ?? "";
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
          <PopoverContent anchor={anchorRef} align="start" className="w-auto p-0">
            {target ? (
              <RecordPicker
                target={target}
                selectedId={recordId}
                remember={context.remember}
                onSelect={(id) => editing.commit(id)}
                onClear={() => editing.commit(null)}
              />
            ) : (
              <p className="px-3 py-2 text-sm text-muted-foreground">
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
        <PopoverTrigger className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
          {recordId === null ? `Link a ${target.labelSingular.toLowerCase()}` : "Change"}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <RecordPicker
            target={target}
            selectedId={recordId}
            remember={context.remember}
            onSelect={(id) => {
              setOpen(false);
              onCommit(id);
            }}
            onClear={() => {
              setOpen(false);
              onCommit(null);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
};
