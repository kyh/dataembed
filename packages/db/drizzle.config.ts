import type { Config } from "drizzle-kit";

import { directPostgresUrl } from "./src/env.ts";

// WARNING: drizzle-kit introspection stalls forever on Supabase's transaction pooler: keep the non-pooling URL first.
const url = directPostgresUrl();

if (url === undefined) {
  throw new Error("Missing POSTGRES_URL");
}

const withLockTimeout = (connectionUrl: string) => {
  const parsed = new URL(connectionUrl);
  const options = parsed.searchParams.get("options");
  parsed.searchParams.set(
    "options",
    `${options !== null && options !== "" ? `${options} ` : ""}-c lock_timeout=5s`,
  );

  return parsed.toString();
};

export default {
  dbCredentials: {
    url: withLockTimeout(url),
  },
  dialect: "postgresql",
  schema: ["./src/drizzle-schema-auth.ts", "./src/drizzle-schema.ts"],
  schemaFilter: ["public"],
} satisfies Config;
