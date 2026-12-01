import { defineRelations } from "drizzle-orm";

import * as schemaAuth from "./drizzle-schema-auth.ts";
import * as schema from "./drizzle-schema.ts";

export const relations = defineRelations({ ...schemaAuth, ...schema });
