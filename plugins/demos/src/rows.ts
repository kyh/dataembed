type Rows = readonly Readonly<Record<string, boolean | number | string | null>>[];

/** Fills each table, in the order given, from its rows: the columns the first one names. */
export const insertRows = (tables: Readonly<Record<string, Rows>>) =>
  Object.entries(tables)
    .map(([table, rows]) => {
      const columns = Object.keys(rows[0] ?? {}).join(", ");
      const json = JSON.stringify(rows).replaceAll("'", "''");

      return `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, '${json}');`;
    })
    .join("\n");
