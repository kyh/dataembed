import type { WorkspaceDocument } from "@repo/contract/workspace/workspace-document";
import type { DbExecutor } from "@repo/db/drizzle-client";

import { loadObjectSchema } from "../object/metadata.ts";

/** The objects a document's entries name, each with its fields, looked up as the document names it. */
export const loadDocumentSchemas = async (
  executor: DbExecutor,
  workspaceId: string,
  document: Pick<WorkspaceDocument, "fields" | "objects">,
) => {
  const refs = new Set(
    [...(document.objects ?? []), ...(document.fields ?? [])].map(({ object }) => object),
  );

  const schemas = new Map(
    await Promise.all(
      [...refs].map(
        async (ref) => [ref, await loadObjectSchema(executor, workspaceId, ref)] as const,
      ),
    ),
  );

  return (ref: string) => {
    const schema = schemas.get(ref);

    if (!schema) {
      throw new Error(`The document's object ${ref} wasn't loaded.`);
    }

    return schema;
  };
};

export type DocumentSchemas = Awaited<ReturnType<typeof loadDocumentSchemas>>;
