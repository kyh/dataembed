import type { Field } from "@repo/contract/field/field-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { PlaceId } from "@repo/contract/plugin/places";
import type { CrmRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import type { ComponentType } from "react";
import type { z } from "zod";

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

export interface RecordPlaceContext {
  fields: readonly Field[];
  object: CrmObject;
  record: CrmRecord;
  recordId: string;
  referenceLabels: ReferenceLabels;
  /**
   * Saves one field as the page does: optimistic, then its write's invalidations. Resolves once
   * those reads land and never rejects; `refused` carries the message people and agents read (the
   * error toast still shows it).
   */
  save: (field: Field, value: JsonValue) => Promise<FieldSaveResult>;
}

/** A section may move only between additive places of one surface, so a moved section's context type never changes. */
export interface PlaceContexts {
  home: Record<never, never>;
  "record.side": RecordPlaceContext;
  "record.tabs": RecordPlaceContext;
  beside: {
    /** What `askCopilot` put in a new thread's box, or null; each ask mounts the dock afresh. */
    asked: string | null;
    /** The dock closes itself through this (the host's beside store). */
    close: () => void;
  };
  rail: Record<never, never>;
  sidebar: Record<never, never>;
}

export interface PanelProps<S extends PlaceId, O extends JsonObject = JsonObject> {
  context: PlaceContexts[S];
  options: O;
}

export interface PanelOptionsFormProps<S extends PlaceId, O extends JsonObject> {
  context: PlaceContexts[S];
  onChange: (next: O) => void;
  options: O;
}

export type PanelAppBinding<S extends PlaceId, O extends JsonObject> = ComponentBinding<
  PanelProps<S, O>
> & {
  /** The Configure sheet's form; without it the options' JSON Schema form renders. */
  readonly OptionsForm?: ComponentType<PanelOptionsFormProps<S, O>>;
  /**
   * In the sidebar place, the pages its sidebar opens by itself on (Settings on the settings
   * pages); a rail button opens it anywhere.
   */
  readonly opensAt?: (page: { pathname: string; slug: string }) => boolean;
};

export type HostPanelProps = { [S in PlaceId]: PanelProps<S> }[PlaceId];

export type HostPanelOptionsFormProps = {
  [S in PlaceId]: PanelOptionsFormProps<S, JsonObject>;
}[PlaceId];
