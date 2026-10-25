import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CellWrite, PluginContext, RunHandle } from "@repo/plugin-sdk/server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));

/**
 * Records and overlay cell writes kept in memory: `list` pages through the rows two at a time
 * (so tests cross page boundaries), `setCells` records every write in order and applies its
 * value and status (read back through `cells`, like the record service's rows).
 */
export const makeCellStore = (initial: RecordRow[]) => {
  const rows = initial.map((row) => ({
    ...row,
    cells: { ...row.cells },
    values: { ...row.values },
  }));
  const writes: CellWrite[] = [];
  const pageSize = 2;
  const records: PluginContext["records"] = {
    create: unavailable,
    get: unavailable,
    getMany: ({ recordIds }) => Promise.resolve(rows.filter((row) => recordIds.includes(row.id))),
    list: ({ cursor }) => {
      const start = cursor ? Number(cursor) : 0;
      const end = start + pageSize;
      return Promise.resolve({
        nextCursor: end < rows.length ? String(end) : null,
        referenceLabels: {},
        rows: rows.slice(start, end),
        total: { count: rows.length, exact: true },
      });
    },
    setCells: ({ cells }) => {
      for (const cell of cells) {
        writes.push(cell);
        const row = rows.find((candidate) => candidate.id === cell.recordId);
        if (row && cell.value !== undefined) {
          row.values[cell.attributeId] = cell.value;
        }
        if (row) {
          const previous = row.cells[cell.attributeId];
          row.cells[cell.attributeId] = {
            error: cell.error === undefined ? (previous?.error ?? null) : cell.error,
            provenance: cell.provenance ?? previous?.provenance ?? null,
            status: cell.status,
            updatedAt: new Date().toISOString(),
          };
        }
      }
      return Promise.resolve();
    },
    update: unavailable,
  };
  /** The last status written to each cell, keyed `recordId:attributeId`. */
  const statuses = () =>
    Object.fromEntries(
      writes.map((write) => [`${write.recordId}:${write.attributeId}`, write.status]),
    );
  return { records, rows, statuses, writes };
};

/** A run handle that is cancelled once `cancelAfter` checks have passed (never by default). */
export const makeRun = (cancelAfter = Number.POSITIVE_INFINITY) => {
  const log: string[] = [];
  let checks = 0;
  const run: RunHandle = {
    id: "run-1",
    isCancelled: () => {
      checks += 1;
      return Promise.resolve(checks > cancelAfter);
    },
    log: (level, message) => {
      log.push(`${level}: ${message}`);
      return Promise.resolve();
    },
  };
  return { log, run };
};
