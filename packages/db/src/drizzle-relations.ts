// Every table, though none has relations: better-auth's drizzle adapter resolves models through it.
import { defineRelations } from "drizzle-orm";

import * as schema from "./drizzle-schema";
import * as schemaAuth from "./drizzle-schema-auth";

export const relations = defineRelations({ ...schemaAuth, ...schema });
