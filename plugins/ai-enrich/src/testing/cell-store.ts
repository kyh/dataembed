import type { CellWrite, RecordRow } from "@repo/contract/crm/value-schema";
import type { PluginContext, RunHandle } from "@repo/plugin-sdk/server";

const unavailable = () => Promise.reject(new Error("Not available in this test"));

/** What the record service throws at a cell its field refuses. */
const fieldRefusal = (attributeId: string, message: string) =>
  Object.assign(new Error(message), { code: "BAD_REQUEST", data: { attributeId } });

/**
 * Records and overlay cell writes kept in memory: `list` pages through the rows two at a time
 * (so tests cross page boundaries), counting them on the first page only as the record service
 * does; `setCells` records every write in order and applies its value and status (read back
 * through `cells`, like the record service's rows) and, like it, answers how many cells it wrote:
 * a cell of a row that's gone (`rows` is the store's own list) is recorded but not counted. With
 * `onlyIfStatus` it behaves like the record service: status-only writes (a value is refused), and
 * a cell is written only if it is stored with one of those statuses; skipped cells aren't recorded
 * as writes. `refuses` says why a cell's field refuses a write (null when it doesn't): `setCells`
 * then rejects with `fieldRefusal`, nothing written.
 */
export const makeCellStore = (
  initial: RecordRow[],
  refuses: (cell: CellWrite) => string | null = () => null,
) => {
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
        total: cursor ? null : { count: rows.length, exact: true },
      });
    },
    setCells: ({ cells, onlyIfStatus }) => {
      if (onlyIfStatus && cells.some((cell) => cell.value !== undefined)) {
        return Promise.reject(new Error("onlyIfStatus only changes a cell's status"));
      }
      for (const cell of cells) {
        const refusal = refuses(cell);
        if (refusal !== null) {
          return Promise.reject(fieldRefusal(cell.attributeId, refusal));
        }
      }
      let written = 0;
      for (const cell of cells) {
        const row = rows.find((candidate) => candidate.id === cell.recordId);
        const stored = row?.cells[cell.attributeId]?.status;
        if (onlyIfStatus && (stored === undefined || !onlyIfStatus.includes(stored))) {
          continue;
        }
        writes.push(cell);
        if (row && cell.value !== undefined) {
          row.values[cell.attributeId] = cell.value;
        }
        if (row) {
          written += 1;
          const previous = row.cells[cell.attributeId];
          row.cells[cell.attributeId] = {
            error: cell.error === undefined ? (previous?.error ?? null) : cell.error,
            provenance: cell.provenance ?? previous?.provenance ?? null,
            status: cell.status,
            updatedAt: new Date().toISOString(),
          };
        }
      }
      return Promise.resolve({ written });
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
