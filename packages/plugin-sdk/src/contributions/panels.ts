/**
 * Panels: the sections a slot of a page shows (the sidebar's, the home page's, a record page's
 * aside and tabs, the side panel). Declared in the manifest with their slot, default place and
 * options; the app binds the component, which gets its slot's context and its options.
 */
import type { ComponentType } from "react";
import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { RecordSlotId, SlotId } from "@repo/contract/plugin/slots";
import type { ContributionWhen } from "@repo/contract/plugin/when";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";

import type { ComponentBinding, ContributionBase } from "./base";

interface PanelBase<O extends z.ZodObject> extends ContributionBase {
  /** Placed by default at this order. Omitted: offered in "Add section", not placed (sorts at 100). */
  default?: { order: number };
  /** Must parse {} (a section is placed without options) and convert to JSON Schema. */
  options?: O;
}

/** A panel; `when` exists only on record-slot panels (no object elsewhere): a type error, not a load error. */
export type PanelContribution<O extends z.ZodObject = z.ZodObject> =
  | (PanelBase<O> & { slot: RecordSlotId; when?: ContributionWhen })
  | (PanelBase<O> & { slot: Exclude<SlotId, RecordSlotId>; when?: never });

export interface RecordSlotContext {
  attributes: readonly Attribute[];
  object: CrmObject;
  record: RecordRow;
  recordId: string;
  referenceLabels: ReferenceLabels;
  /** Runs a cell's action (an AI field); null when its type has none. */
  runCell: (attribute: Attribute) => (() => void) | null;
  /** Saves one field as the page does: optimistic, effects from mutation-effects.ts. */
  save: (attribute: Attribute, value: JsonValue, label?: string) => void;
}

/** A section may move only between additive slots of one surface, so a moved section's context type never changes. */
export interface SlotContexts {
  "home.main": Record<never, never>;
  "record.aside": RecordSlotContext;
  "record.tabs": RecordSlotContext;
  /** The dock closes itself through this (the host's side-panel store). */
  "shell.aside": { close: () => void };
  "shell.sidebar": Record<never, never>;
}

export interface PanelProps<S extends SlotId, O extends JsonObject = JsonObject> {
  context: SlotContexts[S];
  options: O;
}

export interface PanelOptionsFormProps<S extends SlotId, O extends JsonObject> {
  context: SlotContexts[S];
  onChange: (next: O) => void;
  options: O;
}

export type PanelAppBinding<S extends SlotId, O extends JsonObject> = ComponentBinding<
  PanelProps<S, O>
> & {
  /** The Configure sheet's form; without it the options' JSON Schema form renders. */
  readonly OptionsForm?: ComponentType<PanelOptionsFormProps<S, O>>;
};

/** What the host renders a panel with (the erased form): its slot's context, its options as parsed. */
export type HostPanelProps = { [S in SlotId]: PanelProps<S> }[SlotId];
export type HostPanelOptionsFormProps = {
  [S in SlotId]: PanelOptionsFormProps<S, JsonObject>;
}[SlotId];
