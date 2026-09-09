import type { Config } from "drizzle-kit";

if (!process.env.POSTGRES_URL) {
  throw new Error("Missing POSTGRES_URL");
}

export default {
  casing: "snake_case",
  dbCredentials: {
    url: process.env.POSTGRES_URL,
  },
  dialect: "postgresql",
  out: "./migrations",
  schema: ["./src/drizzle-schema-auth.ts", "./src/drizzle-schema.ts"],
  schemaFilter: ["public"],
} satisfies Config;
