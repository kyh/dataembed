import type { Found } from "./found";
import { portOf } from "./found";

const POSTGRES_TYPES =
  /postgres|citus|cockroach|redshift|greenplum|timescale|alloydb|yugabyte|crunchy/iu;

interface Column {
  name: string;
  start: number;
}

const HEADER_WORDS = /\S+(?: \S+)*/gu;

const columnsOf = (line: string) =>
  [...line.matchAll(HEADER_WORDS)].map(
    (match) => ({ name: match[0].toUpperCase(), start: match.index }) satisfies Column,
  );

const isHeader = (columns: readonly Column[]) => {
  const names = columns.map(({ name }) => name);

  return (
    names.includes("STATUS") &&
    names.includes("PORT") &&
    names.includes("TYPE") &&
    names.some((name) => name.endsWith("NAME"))
  );
};

const cellsByPosition = (line: string, columns: readonly Column[]) =>
  new Map(
    columns.map((column, index) => [
      column.name,
      line.slice(column.start, columns[index + 1]?.start ?? line.length).trim(),
    ]),
  );

const cellsOf = (line: string, columns: readonly Column[]) => {
  const parts = line.trim().split(/\s{2,}/u);

  return parts.length === columns.length
    ? new Map(columns.map((column, index) => [column.name, parts[index] ?? ""]))
    : cellsByPosition(line, columns);
};

const ADDRESS = /^(?:(?<host>[^\s:]+|\[[^\]]+\]):)?(?<port>\d+)$/u;

const addressOf = (text: string) => {
  const groups = ADDRESS.exec(text)?.groups;
  const port = portOf(groups?.port);

  return port === null
    ? null
    : { host: groups?.host?.replaceAll(/^\[|\]$/gu, "") ?? "localhost", port };
};

/**
 * `sdm status`: tables of resources (datasources, servers, clusters), each under a header naming
 * its columns, of which the Postgres-speaking datasources are kept, connected or not. Columns are
 * found by the header's words: a row splits where two spaces part its cells, else where the
 * header's words start, so their order and widths may change and a value may hold a space; PORT is a port on localhost or a `host:port`. A row that doesn't fit is skipped.
 */
export const parseSdmStatus = (text: string) => {
  const found: Found[] = [];
  let columns: Column[] | null = null;

  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();

    if (trimmed === "") {
      columns = null;
      continue;
    }

    const asHeader = columnsOf(line);

    if (isHeader(asHeader)) {
      columns = asHeader;
      continue;
    }

    if (columns === null) {
      continue;
    }

    const cells = cellsOf(line, columns);
    const nameColumn = columns.find(({ name }) => name.endsWith("NAME"))?.name ?? "NAME";
    const name = cells.get(nameColumn) ?? "";
    const type = cells.get("TYPE") ?? "";
    const status = cells.get("STATUS") ?? "";
    const address = addressOf(cells.get("PORT") ?? "");

    if (name === "" || address === null || !POSTGRES_TYPES.test(type)) {
      continue;
    }

    const connected = /^connected$/iu.test(status);

    found.push({
      database: null,
      host: address.host,
      name,
      note: connected ? null : `${status || "not connected"}: run sdm connect ${name}`,
      password: null,
      port: address.port,
      source: "sdm",
      user: null,
    });
  }

  return found;
};
