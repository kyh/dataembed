import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject } from "@repo/contract/object/object-schema";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { PlaceId } from "@repo/contract/plugin/places";
import type { DataRecord, ReferenceLabels } from "@repo/contract/record/record-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import type { ComponentType, ReactNode } from "react";
import type { z } from "zod";

import type { ComponentBinding } from "./base.ts";

/** Shares its declaration with workspace plugins'; without a `default` place it sorts at 100. */
export type PanelContribution<O extends z.ZodObject = z.ZodObject<Record<string, z.ZodType>>> =
  PanelDeclaration & {
    /** Must parse {} (a section is placed without options) and convert to JSON Schema. */
    options?: O;
  };

/** How a field's save ended. Here, not in field-type-app, because the service compiles this file. */
export type FieldSaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "refused"; readonly reason: string };

export interface RecordPlaceContext {
  fields: readonly Field[];
  object: DataObject;
  record: DataRecord;
  recordId: string;
  referenceLabels: ReferenceLabels;
  /**
   * Saves one field as the page does: optimistic, then its write's invalidations. Resolves once
   * those reads land and never rejects; `refused` carries the message people and agents read (the
   * error toast still shows it).
   */
  save: (field: Field, value: JsonValue) => Promise<FieldSaveResult>;
}

/**
 * How much of the chat bar shows: `folded` the row people type in, `peek` the end of the
 * conversation above it, `full` the conversation with its header.
 */
export type BarSize = "folded" | "full" | "peek";

/** A section may move only between additive places of one surface, so a moved section's context type never changes. */
export interface PlaceContexts {
  home: object;
  "record.side": RecordPlaceContext;
  "record.tabs": RecordPlaceContext;
  bar: {
    /** What `askCopilot` put in a new thread's box, or null; each ask mounts the panel afresh. */
    asked: string | null;
    /** The host's button for the views and data, which the panel draws first in the bar's row. */
    menu: ReactNode;
    /** The host folds it too, when the page is pressed or by the shortcut. */
    onSizeChange: (size: BarSize) => void;
    size: BarSize;
  };
  rail: object;
  sidebar: object;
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
