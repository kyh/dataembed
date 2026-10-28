/**
 * Relational graph for `db.query.*`, keyed by schema export name. Every table from both schema
 * files is included even when it declares no relation, since better-auth's drizzle adapter also
 * resolves its models through this graph. No relation edges are declared: every query filters on
 * columns.
 */
import { defineRelations } from "drizzle-orm";

import * as schema from "./drizzle-schema";
import * as schemaAuth from "./drizzle-schema-auth";

export const relations = defineRelations({ ...schemaAuth, ...schema });
