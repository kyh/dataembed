/**
 * What a record write books in our database, worked out without touching it (see
 * `bookkeeping.ts` for how and when it is booked). A write's **plan** lists, per record, the
 * column changes the source made and the overlay cells to write. Booking reads a little state
 * under the write's locks (which attributes still exist, which records a later delete removed,
 * the cells as stored) and `resolvePlan` turns plan, `seq` and state into the exact rows to write:
 *
 * - **Order.** Every write has a `seq` (`record_write_seq`): taken in its source transaction for
 *   a write with a source part, when it books for one without. A cell is only written over a cell
 *   a write with a lower `seq` set (`write_seq` below it); a higher one's value is left as it is
 *   and out of this write's event (the cell never held this write's value).
 * - **Floor.** Every write also has a floor: a `seq` taken before it proved its records exist
 *   (its own `seq` for a write with a source part, whose row lock proves it; one taken before its
 *   lookup of the source for a write without).
 * - **Tombstones.** A record a delete with a `seq` above the write's floor removed gets none of
 *   this write's cells; they are reported as dropped. Its `created` or `updated` event still lands
 *   with the column changes the source did make.
 * - **Clears.** A create removes what an earlier record of its id left behind (cells booked below
 *   its `seq`), and a delete its records' cells (cells whose write's floor is below its `seq`).
 * - **Events.** One per record and write, at the write's `seq`: `created` always, `deleted`
 *   always, `updated` when a change remains, `enriched` for cells that reached `done` with a new
 *   value or status.
 */
import type { Actor, CellStatus, JsonValue } from "@repo/contract/crm/value-schema";
import type { RecordChange } from "@repo/contract/record/record-schema";

import type { AdapterRow, UpdatedRows } from "../datasource/adapter";
import type { OverlayWrite } from "./overlay";
import { toStorableJson } from "./storable-text";

/** The kind of event a write books, one per record. */
export type PlanKind = "created" | "updated" | "deleted" | "enriched";

/** A `seq` taken from `record_write_seq`, and when (ISO-8601 UTC, microseconds). */
export interface WriteSeq {
  at: string;
  seq: number;
}

/** One record's share of a write. */
export interface PlanRecord {
  /** What the source changed, before → after (cleaned to what our database can store). */
  columnChanges: RecordChange[];
  /** Overlay cells to write, at most one per attribute. */
  cells: OverlayWrite[];
  /** The record's canonical id. */
  recordId: string;
}

export interface BookkeepingPlan {
  actor: Actor;
  kind: PlanKind;
  objectId: string;
  organizationId: string;
  /**
   * A `seq` taken before the write proved its records exist: `sourceSeq`'s for a write with a
   * source part, one taken before its lookup of the source for a write without. A delete with a
   * higher `seq` may have removed its records since (see `bookkeeping.ts`).
   */
  floorSeq: number;
  records: PlanRecord[];
  /**
   * The `seq` a write with a source part took in its source transaction, under its row locks.
   * Null for a write without one (overlay values only): it takes its `seq` when it books.
   */
  sourceSeq: WriteSeq | null;
  /** Identifies the write across booking attempts: its events carry it (`record_event.write_id`). */
  writeId: string;
}

/** What every plan of one write shares. */
export type PlanBase = Pick<
  BookkeepingPlan,
  "actor" | "floorSeq" | "objectId" | "organizationId" | "sourceSeq" | "writeId"
>;

const sameValue = (a: JsonValue, b: JsonValue) => JSON.stringify(a) === JSON.stringify(b);

const cellKey = (recordId: string, attributeId: string) => `${recordId}\u0000${attributeId}`;

/**
 * One write per cell: a later write for the same cell overrides the fields it sets (`undefined`
 * value or provenance keeps the earlier write's).
 */
export const mergeCellWrites = (writes: readonly OverlayWrite[]) => {
  const merged = new Map<string, OverlayWrite>();
  for (const write of writes) {
    const key = cellKey(write.recordId, write.attributeId);
    const earlier = merged.get(key);
    merged.set(
      key,
      earlier
        ? {
            ...write,
            provenance: write.provenance === undefined ? earlier.provenance : write.provenance,
            value: write.value === undefined ? earlier.value : write.value,
          }
        : write,
    );
  }
  return [...merged.values()];
};

/** A source change as booked: values cleaned, dropped when nothing changed. */
const columnChange = (attributeId: string, before: JsonValue, after: JsonValue) => {
  const change = { after: toStorableJson(after), attributeId, before: toStorableJson(before) };
  return sameValue(change.before, change.after) ? [] : [change];
};

/** A create of `recordId`: the columns it set (`after`, keyed by attribute id) and its cells. */
export const createdPlan = (
  base: PlanBase,
  recordId: string,
  columns: readonly { after: JsonValue; attributeId: string }[],
  cells: readonly OverlayWrite[],
): BookkeepingPlan => ({
  ...base,
  kind: "created",
  records: [
    {
      cells: mergeCellWrites(cells),
      columnChanges: columns.map(({ after, attributeId }) => ({
        after: toStorableJson(after),
        attributeId,
        before: null,
      })),
      recordId,
    },
  ],
});

/** One validated update of a record, addressed by its canonical id. */
export interface PlannedRecordUpdate {
  cells: readonly OverlayWrite[];
  /** The column attributes it writes, with their columns. */
  columns: readonly { attributeId: string; column: string }[];
  recordId: string;
}

/**
 * Updates of one object. `source` is what the source's `updateMany` returned for exactly these
 * updates, in order (null when none of them wrote a column). Repeated updates of a record become
 * one: per attribute, the value before the first and after the last, left out when equal.
 */
export const updatedPlan = (
  base: PlanBase,
  updates: readonly PlannedRecordUpdate[],
  source: UpdatedRows | null,
): BookkeepingPlan => {
  const byRecord = new Map<
    string,
    { after: AdapterRow | undefined; cells: OverlayWrite[]; columns: Map<string, string> }
  >();
  for (const [index, update] of updates.entries()) {
    const entry = byRecord.get(update.recordId) ?? {
      after: undefined,
      cells: [],
      columns: new Map<string, string>(),
    };
    entry.after = source?.rows[index] ?? entry.after;
    for (const { attributeId, column } of update.columns) {
      if (!entry.columns.has(attributeId)) {
        entry.columns.set(attributeId, column);
      }
    }
    entry.cells.push(...update.cells);
    byRecord.set(update.recordId, entry);
  }
  return {
    ...base,
    kind: "updated",
    records: [...byRecord].map(([recordId, entry]) => ({
      cells: mergeCellWrites(entry.cells),
      columnChanges: [...entry.columns].flatMap(([attributeId, column]) =>
        columnChange(
          attributeId,
          source?.before.get(recordId)?.values[column] ?? null,
          entry.after?.values[column] ?? null,
        ),
      ),
      recordId,
    })),
  };
};

/** Records a delete removed. */
export const deletedPlan = (base: PlanBase, recordIds: readonly string[]): BookkeepingPlan => ({
  ...base,
  kind: "deleted",
  records: [...new Set(recordIds)].map((recordId) => ({ cells: [], columnChanges: [], recordId })),
});

/** Cell writes (`setCells`), grouped by record in the order they first appear. */
export const enrichedPlan = (base: PlanBase, writes: readonly OverlayWrite[]): BookkeepingPlan => {
  const byRecord = new Map<string, OverlayWrite[]>();
  for (const write of mergeCellWrites(writes)) {
    byRecord.set(write.recordId, [...(byRecord.get(write.recordId) ?? []), write]);
  }
  return {
    ...base,
    kind: "enriched",
    records: [...byRecord].map(([recordId, cells]) => ({ cells, columnChanges: [], recordId })),
  };
};

/** Every attribute a plan names (its cells' and its column changes'), sorted. */
export const planAttributeIds = (plan: BookkeepingPlan) =>
  [
    ...new Set(
      plan.records.flatMap((record) => [
        ...record.cells.map((cell) => cell.attributeId),
        ...record.columnChanges.map((change) => change.attributeId),
      ]),
    ),
  ].toSorted();

/** The overlay attributes a plan writes values of (for warnings and logs), sorted. */
export const planValueAttributeIds = (plan: BookkeepingPlan) =>
  [
    ...new Set(
      plan.records.flatMap((record) =>
        record.cells.flatMap((cell) => (cell.value === undefined ? [] : [cell.attributeId])),
      ),
    ),
  ].toSorted();

/** More locked records than this and a plan locks its whole object instead (see `planLocks`). */
export const MAX_RECORD_LOCKS = 64;

/**
 * The records a plan locks: the records it writes cells of, every record of a create (it clears
 * stale cells) and of a delete. Records with only column changes just get their event.
 */
export const lockedRecordIds = (plan: BookkeepingPlan) =>
  plan.records
    .filter(
      (record) => plan.kind === "created" || plan.kind === "deleted" || record.cells.length > 0,
    )
    .map((record) => record.recordId);

/**
 * The advisory locks a write of these records' cells takes: the object's key, then (shared
 * object key only) one key per record. A write of more than `MAX_RECORD_LOCKS` records takes the
 * object's key exclusively instead, so no write holds more than 65 advisory locks and bulk writes
 * can't exhaust the server's lock table.
 */
export const recordLocks = (recordIds: readonly string[]) => {
  const distinct = [...new Set(recordIds)];
  return distinct.length > MAX_RECORD_LOCKS
    ? { object: "exclusive" as const, recordIds: [] }
    : { object: "shared" as const, recordIds: distinct };
};

/** The advisory locks a plan takes, after its parent rows (see `recordLocks`). */
export const planLocks = (plan: BookkeepingPlan) => recordLocks(lockedRecordIds(plan));

/** A cell as stored, as far as booking a write over it is concerned. */
export interface StoredCell {
  status: CellStatus;
  value: JsonValue | null;
  writeSeq: number;
}

/** What booking a plan read under its locks. */
export interface BookkeepingState {
  /** The plan's attributes that still exist. */
  liveAttributeIds: ReadonlySet<string>;
  /** Cells of the plan's records as stored: record id → attribute id → cell. */
  stored: ReadonlyMap<string, ReadonlyMap<string, StoredCell>>;
  /** Locked records a delete with a `seq` above the write's floor removed (see `bookkeeping.ts`). */
  tombstoned: ReadonlySet<string>;
}

/** A record's changes as booked (for its event and `record.updated`). */
export interface ChangedRecord {
  changes: RecordChange[];
  recordId: string;
}

/** A cell a write didn't keep because a concurrent delete removed its record. */
export interface DroppedCell {
  attributeId: string;
  recordId: string;
}

/** The rows booking a plan writes. */
export interface ResolvedPlan {
  /**
   * Records whose earlier cells are removed (`clearOverlayRowsBefore`): a create's (unless
   * tombstoned), so a reused id inherits nothing, and a delete's.
   */
  cleared: string[];
  /** Cells to write, sorted by attribute, then record. */
  cells: OverlayWrite[];
  /** Records with an event, and its changes. */
  changed: ChangedRecord[];
  dropped: DroppedCell[];
  /** The events, one per record listed, all at the write's `seq`. */
  events: ChangedRecord[];
}

/** The cells of `record` that are written, and those dropped (see `resolvePlan`). */
const cellsToWrite = (
  seq: number,
  record: PlanRecord,
  state: BookkeepingState,
  tombstoned: boolean,
) => {
  const stored = state.stored.get(record.recordId);
  const written: OverlayWrite[] = [];
  const dropped: DroppedCell[] = [];
  for (const cell of record.cells) {
    if (!state.liveAttributeIds.has(cell.attributeId)) {
      continue;
    }
    if (tombstoned) {
      dropped.push({ attributeId: cell.attributeId, recordId: record.recordId });
    } else if ((stored?.get(cell.attributeId)?.writeSeq ?? 0) <= seq) {
      // Otherwise a write with a higher seq already set the cell: it stays, and is in that
      // write's event.
      written.push(cell);
    }
  }
  return { dropped, written };
};

/** The changes a record's event lists: live column changes, then the cells written. */
const changesOf = (
  kind: PlanKind,
  columnChanges: readonly RecordChange[],
  written: readonly OverlayWrite[],
  stored: ReadonlyMap<string, StoredCell> | undefined,
): RecordChange[] => {
  const beforeOf = (attributeId: string) => stored?.get(attributeId)?.value ?? null;
  switch (kind) {
    case "created": {
      return [
        ...columnChanges,
        ...written.flatMap((cell) =>
          cell.value === undefined
            ? []
            : [{ after: cell.value, attributeId: cell.attributeId, before: null }],
        ),
      ];
    }
    case "updated": {
      return [
        ...columnChanges,
        ...written.flatMap((cell) => {
          const before = beforeOf(cell.attributeId);
          return cell.value === undefined || sameValue(before, cell.value)
            ? []
            : [{ after: cell.value, attributeId: cell.attributeId, before }];
        }),
      ];
    }
    case "enriched": {
      // A cell that reached `done`: newly, or with a new value. Its before is as stored.
      return written.flatMap((cell) => {
        const before = beforeOf(cell.attributeId);
        const after = cell.value === undefined ? before : cell.value;
        const finished =
          cell.status === "done" &&
          (stored?.get(cell.attributeId)?.status !== "done" || !sameValue(before, after));
        return finished ? [{ after, attributeId: cell.attributeId, before }] : [];
      });
    }
    case "deleted": {
      return [];
    }
    default: {
      const unknownKind: never = kind;
      return unknownKind;
    }
  }
};

const byAttributeThenRecord = (a: OverlayWrite, b: OverlayWrite) => {
  if (a.attributeId !== b.attributeId) {
    return a.attributeId < b.attributeId ? -1 : 1;
  }
  if (a.recordId === b.recordId) {
    return 0;
  }
  return a.recordId < b.recordId ? -1 : 1;
};

/**
 * The rows booking `plan` at `seq` writes, given what it read under its locks. A cell is written
 * unless its attribute is gone, its record is tombstoned (it is then reported as dropped), or a
 * write with a higher `seq` already set it. Events list the column changes of live attributes
 * and the cells written, each from the value stored before.
 */
export const resolvePlan = (
  plan: BookkeepingPlan,
  seq: number,
  state: BookkeepingState,
): ResolvedPlan => {
  const resolved: ResolvedPlan = { cells: [], changed: [], cleared: [], dropped: [], events: [] };
  for (const record of plan.records) {
    const tombstoned = plan.kind !== "deleted" && state.tombstoned.has(record.recordId);
    const { dropped, written } = cellsToWrite(seq, record, state, tombstoned);
    resolved.cells.push(...written);
    resolved.dropped.push(...dropped);
    if ((plan.kind === "created" && !tombstoned) || plan.kind === "deleted") {
      resolved.cleared.push(record.recordId);
    }
    const changes = changesOf(
      plan.kind,
      record.columnChanges.filter((change) => state.liveAttributeIds.has(change.attributeId)),
      written,
      state.stored.get(record.recordId),
    );
    if (plan.kind === "created" || plan.kind === "deleted" || changes.length > 0) {
      resolved.events.push({ changes, recordId: record.recordId });
    }
    if (changes.length > 0) {
      resolved.changed.push({ changes, recordId: record.recordId });
    }
  }
  resolved.cells.sort(byAttributeThenRecord);
  return resolved;
};
