import { z } from "zod";

import { layoutDocSchema, layoutSectionsSchema, themeIdSchema } from "../layout/layout-schema.ts";
import { updateFieldInput, updateObjectInput } from "../object/object-schema.ts";
import { layoutSurfaceSchema } from "../plugin/places.ts";
import { formatReader } from "../plugin/workspace-plugin-format.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";
import { createViewInput } from "../view/view-schema.ts";

/** The workspace document format this build writes, as `format`. */
export const WORKSPACE_DOCUMENT_FORMAT = 1;

const MAX_DOCUMENT_OBJECTS = 200;
const MAX_DOCUMENT_FIELDS = 5000;
const MAX_DOCUMENT_VIEWS = 500;
const MAX_DOCUMENT_LAYOUTS = 200;
const MAX_DOCUMENT_PLUGINS = 50;

const documentObjectSchema = z.strictObject(updateObjectInput.shape);

const documentFieldSchema = z.strictObject(updateFieldInput.shape);

const documentViewSchema = z.strictObject(createViewInput.shape);

const documentLayoutSchema = z.strictObject({
  object: updateObjectInput.shape.object
    .optional()
    .describe("The object whose record page it is (surface record only)"),
  sections: layoutSectionsSchema,
  surface: layoutSurfaceSchema,
});

export type DocumentLayout = z.infer<typeof documentLayoutSchema>;

/**
 * A workspace's config as one JSON document: what export writes and install applies, objects and
 * fields by slug. A template is one written over slots, its bindings given at install.
 */
export const workspaceDocumentSchema = z.strictObject({
  fields: z
    .array(documentFieldSchema)
    .max(MAX_DOCUMENT_FIELDS)
    .optional()
    .describe("Field names and displays; each object's listed fields go in this order"),
  format: z
    .literal(WORKSPACE_DOCUMENT_FORMAT)
    .describe("The document format it was written in: this build reads only its own and older"),
  frame: layoutDocSchema.shape.frame.describe("What shows around the page, for everyone"),
  layouts: z
    .array(documentLayoutSchema)
    .max(MAX_DOCUMENT_LAYOUTS)
    .optional()
    .describe("Everyone's arrangement of the shell, home and record pages: what each changes"),
  objects: z
    .array(documentObjectSchema)
    .max(MAX_DOCUMENT_OBJECTS)
    .optional()
    .describe("Object names, icons and labels, in sidebar order"),
  plugins: z
    .array(jsonObjectSchema)
    .max(MAX_DOCUMENT_PLUGINS)
    .optional()
    .describe("Workspace plugins, each a manifest as plugins_create takes it"),
  theme: themeIdSchema.optional().describe("The theme the app wears for everyone"),
  views: z
    .array(documentViewSchema)
    .max(MAX_DOCUMENT_VIEWS)
    .optional()
    .describe("Views every member gets; one of the same name on the same object is replaced"),
});

export type WorkspaceDocument = z.infer<typeof workspaceDocumentSchema>;

/** A document, exported or pasted, in this build's format. */
export const documentInCurrentFormat = formatReader(WORKSPACE_DOCUMENT_FORMAT, []);

export const installDocumentInput = z.object({
  bindings: z
    .record(z.string(), z.string().trim().min(1).max(200))
    .optional()
    .describe(
      'What its slots name: {"deal":"opportunities","deal.amount":"value"} binds {"$object":"deal"} and {"$field":"deal.amount"}',
    ),
  document: jsonObjectSchema.describe(
    "A workspace document, as workspaces_export writes it or a template is written",
  ),
});

export type InstallDocumentInput = z.infer<typeof installDocumentInput>;
