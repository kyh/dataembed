import { formatDialect, postgresql } from "sql-formatter";

/** Postgres's SQL laid out a clause to a line, keywords in capitals; or why it can't be. */
export const formatSql = (sql: string) => {
  try {
    return {
      ok: true,
      sql: formatDialect(sql, { dialect: postgresql, keywordCase: "upper" }),
    } as const;
  } catch (error) {
    const [reason] = (error instanceof Error ? error.message : "").split("\n");

    return { ok: false, reason: reason?.trim() || "It doesn't parse as SQL." } as const;
  }
};
