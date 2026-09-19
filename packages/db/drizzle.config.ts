import type { Config } from "drizzle-kit";

// drizzle-kit introspection stalls forever on Supabase's transaction pooler.
const url = process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_URL;

if (!url) {
  throw new Error("Missing POSTGRES_URL");
}

export default {
  dbCredentials: {
    url,
  },
  dialect: "postgresql",
  out: "./migrations",
  schema: ["./src/drizzle-schema-auth.ts", "./src/drizzle-schema.ts"],
  schemaFilter: ["public"],
} satisfies Config;
