"use client";

import { createElement, useState } from "react";
import type { KeyboardEvent } from "react";
import { ChevronDownIcon, LockIcon } from "lucide-react";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { cn } from "cn";
import { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isCoreAttributeType } from "@repo/contract/crm/attribute-schema";
import type { CellMeta, JsonValue } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";
import { SelectOptionBadge } from "@repo/datagrid/components/data-grid/select-option-badge";
import { GenericOverlayValue } from "@/components/records/grid-cells";
import { RecordPicker } from "@/components/records/record-picker";
import { ReferenceChip, referenceIdOf } from "@/components/records/reference-chip";
import { referenceLabelOf } from "@/components/records/records-context";
import { canEditAttribute } from "@/lib/attribute-types";
import { formatAttributeValue } from "@/lib/format-value";
import { valueText } from "@/lib/record-values";
import { getFieldTypeApp } from "@/plugins/registry";

const SURFACE =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 py-1 text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:border-ring focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/30";
const EMPTY = <span className="text-muted-foreground/60">Empty</span>;

const stringListSchema = z.array(z.string());

type InputKind = "text" | "email" | "tel" | "url" | "number" | "date" | "datetime-local";

const inputKindOf = (type: string): InputKind => {
  switch (type) {
    case "email": {
      return "email";
    }
    case "phone": {
      return "tel";
    }
    case "url": {
      return "url";
    }
    case "number":
    case "currency":
    case "rating": {
      return "number";
    }
    case "date": {
      return "date";
    }
    case "timestamp": {
      return "datetime-local";
    }
    default: {
      return "text";
    }
  }
};

/** The stored value as an input's text (timestamps as local `YYYY-MM-DDTHH:mm` in UTC). */
const toInputText = (kind: InputKind, value: JsonValue | undefined): string => {
  const text = valueText(value);
  if (kind === "date") {
    return text.slice(0, 10);
  }
  if (kind === "datetime-local") {
    return text === "" ? "" : new Date(text).toISOString().slice(0, 16);
  }
  return text;
};

/** An input's text as the value to store; null clears the field. */
const fromInputText = (kind: InputKind, text: string): JsonValue => {
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  if (kind === "number") {
    return Number(trimmed);
  }
  if (kind === "datetime-local") {
    return new Date(`${trimmed}:00.000Z`).toISOString();
  }
  return kind === "text" ? text : trimmed;
};

/** A borderless input that saves on blur or Enter and reverts on Escape. */
const InlineInput = ({
  display,
  label,
  multiline,
  onCommit,
  type,
  value,
}: {
  /** Formatted text shown while a number field isn't being edited ("$12,500,000.00"). */
  display: string;
  label: string;
  multiline: boolean;
  onCommit: (value: JsonValue) => void;
  type: string;
  value: JsonValue | undefined;
}) => {
  const kind = inputKindOf(type);
  const initial = toInputText(kind, value);
  const [text, setText] = useState(initial);
  const [focused, setFocused] = useState(false);
  const [baseline, setBaseline] = useState(initial);
  if (baseline !== initial) {
    // The saved value changed underneath (a save landed, or someone else edited): follow it.
    setBaseline(initial);
    setText(initial);
  }

  const commit = () => {
    if (text !== initial) {
      onCommit(fromInputText(kind, text));
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Escape") {
      setText(initial);
      event.currentTarget.blur();
    } else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.blur();
    }
  };

  if (kind === "number" && !focused && display !== "") {
    return (
      <input
        aria-label={label}
        readOnly
        className={cn(SURFACE, "h-8 cursor-text")}
        value={display}
        onFocus={() => setFocused(true)}
      />
    );
  }

  return multiline ? (
    <textarea
      aria-label={label}
      className={cn(SURFACE, "field-sizing-content min-h-8 resize-none")}
      value={text}
      placeholder="Empty"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  ) : (
    <input
      aria-label={label}
      type={kind}
      step={kind === "number" ? "any" : undefined}
      className={cn(SURFACE, "h-8 placeholder:text-muted-foreground/60")}
      value={text}
      placeholder="Empty"
      onChange={(event) => setText(event.target.value)}
      autoFocus={kind === "number" && focused}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={onKeyDown}
    />
  );
};

const SelectEditor = ({
  attribute,
  onCommit,
  value,
}: {
  attribute: Attribute;
  onCommit: (value: JsonValue) => void;
  value: JsonValue | undefined;
}) => {
  const options = attribute.config.options ?? [];
  const current = valueText(value);
  const option = options.find((candidate) => candidate.value === current);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cn(SURFACE, "flex h-8 items-center justify-between gap-2")}>
        {current === "" ? (
          EMPTY
        ) : (
          <SelectOptionBadge color={option?.color}>{option?.label ?? current}</SelectOptionBadge>
        )}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={current} onValueChange={(next) => onCommit(next)}>
          {options.map((candidate) => (
            <DropdownMenuRadioItem key={candidate.value} value={candidate.value}>
              <SelectOptionBadge color={candidate.color}>{candidate.label}</SelectOptionBadge>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {current === "" ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onCommit(null)}>Clear</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const MultiSelectEditor = ({
  attribute,
  onCommit,
  value,
}: {
  attribute: Attribute;
  onCommit: (value: JsonValue) => void;
  value: JsonValue | undefined;
}) => {
  const options = attribute.config.options ?? [];
  const parsed = stringListSchema.safeParse(value);
  const selected = parsed.success ? parsed.data : [];
  const toggle = (optionValue: string, checked: boolean) =>
    onCommit(
      checked
        ? [...selected, optionValue]
        : selected.filter((candidate) => candidate !== optionValue),
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(SURFACE, "flex min-h-8 flex-wrap items-center gap-1 text-left")}
      >
        {selected.length === 0
          ? EMPTY
          : selected.map((item) => {
              const option = options.find((candidate) => candidate.value === item);
              return (
                <SelectOptionBadge key={item} color={option?.color}>
                  {option?.label ?? item}
                </SelectOptionBadge>
              );
            })}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={selected.includes(option.value)}
            onCheckedChange={(checked) => toggle(option.value, checked)}
            closeOnClick={false}
          >
            <SelectOptionBadge color={option.color}>{option.label}</SelectOptionBadge>
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const ReferenceEditor = ({
  attribute,
  editable,
  objectsById,
  onCommit,
  referenceLabels,
  value,
}: {
  attribute: Attribute;
  editable: boolean;
  objectsById: ReadonlyMap<string, CrmObject>;
  onCommit: (value: JsonValue, label?: string) => void;
  referenceLabels: ReferenceLabels;
  value: JsonValue | undefined;
}) => {
  const [open, setOpen] = useState(false);
  const targetId = attribute.config.reference?.targetObjectId ?? "";
  const target = objectsById.get(targetId) ?? null;
  const recordId = referenceIdOf(value);
  const chip =
    recordId === null ? null : (
      <ReferenceChip
        target={target}
        recordId={recordId}
        label={referenceLabelOf(referenceLabels, targetId, recordId)}
      />
    );
  if (!editable || !target) {
    return <div className="px-2 py-1">{chip ?? EMPTY}</div>;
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
            targetObject={target.id}
            targetLabel={target.labelPlural}
            selectedId={recordId}
            onSelect={(id, label) => {
              setOpen(false);
              onCommit(id, label);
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

export interface FieldValueEditorProps {
  attribute: Attribute;
  meta: CellMeta | null;
  object: CrmObject;
  objectsById: ReadonlyMap<string, CrmObject>;
  /** Saves a new value; `label` names a newly linked record for references. */
  onCommit: (value: JsonValue, label?: string) => void;
  /** Runs the plugin cell action for this field; null when it has none. */
  onRun: (() => void) | null;
  recordId: string;
  referenceLabels: ReferenceLabels;
  value: JsonValue | undefined;
}

/**
 * One field of a record, editable in place by type: text-like inputs save on blur, selects and
 * checkboxes on change, references through a record picker. Plugin fields render their plugin's
 * cell (e.g. AI values with run/rerun and evidence); read-only fields render as text.
 */
export const FieldValueEditor = (props: FieldValueEditorProps) => {
  const {
    attribute,
    meta,
    object,
    objectsById,
    onCommit,
    onRun,
    recordId,
    referenceLabels,
    value,
  } = props;
  const editable = canEditAttribute(attribute, object);

  if (!isCoreAttributeType(attribute.type)) {
    const plugin = getFieldTypeApp(attribute.type);
    return (
      <div className="flex min-h-8 items-center px-2 text-sm">
        {plugin?.Cell ? (
          createElement(plugin.Cell, {
            attribute,
            meta,
            objectId: object.id,
            onRun,
            recordId,
            value: value ?? null,
          })
        ) : (
          <GenericOverlayValue meta={meta} value={value} />
        )}
      </div>
    );
  }
  if (attribute.type === "record_reference") {
    return (
      <ReferenceEditor
        attribute={attribute}
        editable={editable}
        objectsById={objectsById}
        referenceLabels={referenceLabels}
        value={value}
        onCommit={onCommit}
      />
    );
  }
  if (!editable) {
    const text = formatAttributeValue(attribute, value);
    return (
      <div className="flex min-h-8 items-start gap-1.5 px-2 py-1.5 text-sm" title="Read-only">
        <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
          {text === "" ? EMPTY : text}
        </span>
        <LockIcon
          className="mt-0.5 size-3 shrink-0 text-muted-foreground/60"
          aria-label="Read-only"
        />
      </div>
    );
  }
  if (attribute.type === "checkbox") {
    return (
      <div className="flex h-8 items-center px-2">
        <Checkbox
          aria-label={attribute.label}
          checked={value === true}
          onCheckedChange={(checked) => onCommit(checked)}
        />
      </div>
    );
  }
  if (attribute.type === "select") {
    return <SelectEditor attribute={attribute} value={value} onCommit={onCommit} />;
  }
  if (attribute.type === "multi_select") {
    return <MultiSelectEditor attribute={attribute} value={value} onCommit={onCommit} />;
  }
  return (
    <InlineInput
      display={formatAttributeValue(attribute, value)}
      label={attribute.label}
      type={attribute.type}
      multiline={attribute.type === "long_text"}
      value={value}
      onCommit={onCommit}
    />
  );
};
