"use client";

import { useRef, useState } from "react";
import { XIcon } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";

import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { RecordLink, useHost } from "@repo/plugin-sdk/app";
import type {
  FieldCellProps,
  FieldEditorProps,
} from "@repo/plugin-sdk/contributions/field-type-app";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@repo/ui/components/command";
import { Icon } from "@repo/ui/components/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { Spinner } from "@repo/ui/components/spinner";
import { useDebouncedValue } from "@repo/ui/hooks/use-debounced-value";

const referenceValueSchema = z.union([z.string().min(1), z.number()]);

/** A reference attribute's value is the target record's id (text or a number key). */
const referenceIdOf = (value: JsonValue | undefined): string | null => {
  const parsed = referenceValueSchema.safeParse(value);
  return parsed.success ? String(parsed.data) : null;
};

const CHIP_CLASS =
  "inline-flex h-5 max-w-full min-w-0 items-center gap-1 rounded-md border bg-muted/40 px-1.5 text-xs font-medium";

/**
 * A link to a referenced record, shown as a compact chip with the target object's icon; plain
 * text when the target isn't known to this page or has no record pages (no key).
 */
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

/** Search-as-you-type list of an object's records by label, for reference fields. */
const RecordPicker = ({
  onClear,
  onSelect,
  selectedId,
  target,
}: {
  /** Clears the reference. */
  onClear: () => void;
  onSelect: (recordId: string, label: string) => void;
  selectedId: string | null;
  /** The object whose records are offered. */
  target: CrmObject;
}) => {
  const { orpc, slug } = useHost();
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 200);
  const results = useQuery({
    ...orpc.records.search.queryOptions({
      input: { limit: 20, object: target.id, query: debounced, workspace: slug },
    }),
    placeholderData: keepPreviousData,
  });
  const plural = target.labelPlural.toLowerCase();

  return (
    <Command shouldFilter={false} className="w-72">
      <CommandInput value={query} onValueChange={setQuery} placeholder={`Search ${plural}…`} />
      <CommandList>
        {results.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : (
          <CommandEmpty>
            {results.isError ? results.error.message : `No ${plural} found.`}
          </CommandEmpty>
        )}
        {selectedId === null ? null : (
          <CommandGroup>
            <CommandItem value="__clear__" onSelect={onClear} className="text-muted-foreground">
              <XIcon />
              Clear
            </CommandItem>
          </CommandGroup>
        )}
        <CommandGroup>
          {(results.data?.results ?? []).map((result) => (
            <CommandItem
              key={result.id}
              value={result.id}
              data-checked={result.id === selectedId}
              onSelect={() => onSelect(result.id, result.label)}
            >
              <span className="truncate">{result.label}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
};

/** The referenced record of a value: its id, the object it is of, and its label. */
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

/**
 * A reference: the referenced record as a chip linking to its page. In a grid cell that edits in
 * place, editing (Enter, or a double-click) opens a record picker; the choice is written like any
 * cell edit.
 */
export const ReferenceCell = (props: FieldCellProps) => {
  const { editing } = props;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const { label, recordId, target } = referencedOf(props);
  return (
    <span ref={anchorRef} className="flex h-full min-w-0 items-center">
      {recordId === null ? null : (
        <ReferenceChip target={target} recordId={recordId} label={label} />
      )}
      {editing?.active && target ? (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) {
              editing.cancel();
            }
          }}
        >
          <PopoverContent
            data-grid-cell-editor=""
            anchor={anchorRef}
            align="start"
            className="w-auto p-0"
          >
            <RecordPicker
              target={target}
              selectedId={recordId}
              onSelect={(id, picked) => editing.commit(id, picked)}
              onClear={() => editing.commit(null)}
            />
          </PopoverContent>
        </Popover>
      ) : null}
    </span>
  );
};

/** A record page's reference: the chip, and a picker to link a record or change the one linked. */
export const ReferenceEditor = (props: FieldEditorProps) => {
  const { onCommit } = props;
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
            onSelect={(id, picked) => {
              setOpen(false);
              onCommit(id, picked);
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
