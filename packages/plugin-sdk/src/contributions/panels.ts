import type { ComponentType } from "react";
import type { z } from "zod";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { JsonObject, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { SlotId } from "@repo/contract/plugin/slots";
import type { ReferenceLabels } from "@repo/contract/record/record-schema";

import type { ComponentBinding } from "./base";

/** Shares its declaration with workspace plugins'; without a `default` place it sorts at 100. */
export type PanelContribution<O extends z.ZodObject = z.ZodObject> = PanelDeclaration & {
  /** Must parse {} (a section is placed without options) and convert to JSON Schema. */
  options?: O;
};

/** How a field's save ended. Here, not in field-type-app, because the service compiles this file. */
export type FieldSaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "refused"; readonly reason: string };

export interface RecordSlotContext {
  attributes: readonly Attribute[];
  object: CrmObject;
  record: RecordRow;
  recordId: string;
  referenceLabels: ReferenceLabels;
  /**
   * Saves one field as the page does: optimistic, then its write's invalidations. Resolves once
   * those reads land and never rejects; `refused` carries the message people and agents read (the
   * error toast still shows it).
   */
  save: (attribute: Attribute, value: JsonValue) => Promise<FieldSaveResult>;
}

/** A section may move only between additive slots of one surface, so a moved section's context type never changes. */
export interface SlotContexts {
  "home.main": Record<never, never>;
  "record.aside": RecordSlotContext;
  "record.tabs": RecordSlotContext;
  "shell.aside": {
    /** What `askCopilot` put in a new thread's box, or null; each ask mounts the dock afresh. */
    asked: string | null;
    /** The dock closes itself through this (the host's side-panel store). */
    close: () => void;
  };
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

export type HostPanelProps = { [S in SlotId]: PanelProps<S> }[SlotId];

export type HostPanelOptionsFormProps = {
  [S in SlotId]: PanelOptionsFormProps<S, JsonObject>;
}[SlotId];
