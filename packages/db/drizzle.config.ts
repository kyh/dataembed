import type { Config } from "drizzle-kit";

// drizzle-kit introspection stalls forever on Supabase's transaction pooler.
const url = process.env.POSTGRES_URL_NON_POOLING ?? process.env.POSTGRES_URL;

if (!url) {
  throw new Error("Missing POSTGRES_URL");
}

/**
 * The push's session waits at most 5 s for a lock (a startup parameter, `options=-c …`): DDL that
 * meets a long or orphaned statement on its table fails instead of queueing every write behind
 * it, and the push can be run again.
 */
const withLockTimeout = (connectionUrl: string) => {
  const parsed = new URL(connectionUrl);
  const options = parsed.searchParams.get("options");
  parsed.searchParams.set("options", `${options ? `${options} ` : ""}-c lock_timeout=5s`);
  return parsed.toString();
};

export default {
  dbCredentials: {
    url: withLockTimeout(url),
  },
  dialect: "postgresql",
  out: "./migrations",
  schema: ["./src/drizzle-schema-auth.ts", "./src/drizzle-schema.ts"],
  schemaFilter: ["public"],
} satisfies Config;
