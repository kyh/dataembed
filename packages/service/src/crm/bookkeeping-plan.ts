/**
 * What a record write books in our database, worked out without touching it (see
 * `bookkeeping.ts` for how and when it is booked). A write's **plan** lists, per record, the
 * column changes the source made and the overlay cells to write. Booking reads a little state
 * under the write's locks (which attributes still exist, which records a later clearing event
 * ended, the cells as stored) and `resolvePlan` turns plan, `seq` and state into the exact rows to
 * write:
 *
 * - **Order.** Every write has a `seq` (`record_write_seq`), taken where it proved its records.
 *   A cell has two parts, each written only over a lower `seq`: its value (value and provenance,
 *   `value_seq`) and its status (status and error, `status_seq`). A write of a value sets both;
 *   a status-only write sets the status part. A part a higher `seq` set is left as it is and out
 *   of this write's event (the cell never held this write's value).
 * - **Tombstones.** A record with a clearing event above the write's `seq` (a delete, or a create
 *   that made a new row, after this write proved an earlier record of the id) gets none of its
 *   cells; they are reported as dropped. Its `created` or `updated` event still lands with the
 *   column changes the source did make.
 * - **Clears.** A delete, and a create that made a new row (`fresh`), end the record's earlier
 *   incarnation: at its `seq` x they remove the cells whose status part is below x and the value
 *   part of the others below x, and their events are clearing ones (`record_event.clears`).
 * - **Events.** One per record and write, at the write's `seq`: `created`, `deleted` and `comment`
 *   always, `updated` when a change remains, `enriched` for cells this write brought to `done`
 *   (newly, or with a new value). A change's before is the cell as the record held it right
 *   before this write in `seq` order: what is stored, as a clearing write with a lower `seq` that
 *   hasn't booked yet (its intent is pending) will leave it.
 */
import type { Actor, CellStatus, JsonValue } from "@repo/contract/crm/value-schema";
import { actorSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { RecordChange } from "@repo/contract/record/record-schema";
import { z } from "zod";

import type { AdapterRow, UpdatedRows } from "../datasource/adapter";
import type { OverlayWrite } from "./overlay";
import { overlayWriteSchema } from "./overlay";
import { toStorableJson } from "./storable-text";

/** The kind of event a write books, one per record. */
export type PlanKind = "comment" | "created" | "deleted" | "enriched" | "updated";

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

/** What every plan of one write shares. */
export interface PlanBase {
  actor: Actor;
  /**
   * The object's key (its columns) the write's record ids are in: a write booking after the key
   * changed books nothing (its ids name other records now).
   */
  key: string[];
  objectId: string;
  organizationId: string;
  /** Identifies the write across booking attempts: its events carry it (`record_event.write_id`). */
  writeId: string;
}

/** What a plan books, by kind. */
export type PlanContent =
  /**
   * `fresh`: every INSERT provably made a new row, so the create clears (see the module comment).
   */
  | { fresh: boolean; kind: "created" }
  /**
   * `sourcePart`: the update wrote columns (its seq taken in its source transaction). One
   * without books nothing for a record a delete ended after it proved it (`gone`).
   */
  | { kind: "updated"; sourcePart: boolean }
  | { kind: "deleted" }
  | { kind: "enriched" }
  | { kind: "comment"; message: string };

/** A write's plan before it has its `seq`: what a source write's intent holds. */
export type WritePlan = PlanBase & PlanContent & { records: PlanRecord[] };

/** A write's plan, ordered: what booking takes. */
export type BookkeepingPlan = WritePlan & { seq: WriteSeq };

const recordChangeSchema = z.object({
  after: jsonValueSchema,
  attributeId: z.string(),
  before: jsonValueSchema,
});

const planRecordSchema = z.object({
  cells: z.array(overlayWriteSchema),
  columnChanges: z.array(recordChangeSchema),
  recordId: z.string(),
});

const sharedPlanFields = {
  actor: actorSchema,
  key: z.array(z.string()).min(1),
  objectId: z.uuid(),
  organizationId: z.string().min(1),
  records: z.array(planRecordSchema),
  writeId: z.uuid(),
};

/**
 * A source write's plan as its intent stores it (`record_write_intent.plan`): the writes that
 * leave one, a create, an update of columns and a delete.
 */
export const intentPlanSchema = z.discriminatedUnion("kind", [
  z.object({ ...sharedPlanFields, fresh: z.boolean(), kind: z.literal("created") }),
  z.object({ ...sharedPlanFields, kind: z.literal("updated"), sourcePart: z.literal(true) }),
  z.object({ ...sharedPlanFields, kind: z.literal("deleted") }),
]);

/** Whether a plan's write changed its source (and so left an intent). */
export const hasSourcePart = (plan: WritePlan) =>
  plan.kind === "created" ||
  plan.kind === "deleted" ||
  (plan.kind === "updated" && plan.sourcePart);

/** Whether a plan's events end the records' earlier incarnation (see the module comment). */
export const clearsRecords = (plan: WritePlan) =>
  plan.kind === "deleted" || (plan.kind === "created" && plan.fresh);

const sameValue = (a: JsonValue, b: JsonValue) => JSON.stringify(a) === JSON.stringify(b);

const cellKey = (recordId: string, attributeId: string) => `${recordId}\u0000${attributeId}`;

/**
 * One write per cell: a later write for the same cell sets the status part; it sets the value
 * part too when it carries a value, and otherwise keeps the earlier write's value and provenance.
 */
export const mergeCellWrites = (writes: readonly OverlayWrite[]) => {
  const merged = new Map<string, OverlayWrite>();
  for (const write of writes) {
    const key = cellKey(write.recordId, write.attributeId);
    const earlier = merged.get(key);
    merged.set(
      key,
      earlier && earlier.value !== undefined && write.value === undefined
        ? {
            attributeId: write.attributeId,
            error: write.error,
            provenance: earlier.provenance,
            recordId: write.recordId,
            status: write.status,
            value: earlier.value,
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

/** One record a create made: the columns it set (`after`, keyed by attribute id) and its cells. */
export interface PlannedRecordCreate {
  cells: readonly OverlayWrite[];
  columns: readonly { after: JsonValue; attributeId: string }[];
  recordId: string;
}

/**
 * A create of records (one INSERT each, in one source transaction). `fresh` when every INSERT
 * provably made a new row (`InsertedRow.fresh`).
 */
export const createdPlan = (
  base: PlanBase,
  records: readonly PlannedRecordCreate[],
  fresh: boolean,
): WritePlan => ({
  ...base,
  fresh,
  kind: "created",
  records: records.map(({ cells, columns, recordId }) => ({
    cells: mergeCellWrites(cells),
    columnChanges: columns.map(({ after, attributeId }) => ({
      after: toStorableJson(after),
      attributeId,
      before: null,
    })),
    recordId,
  })),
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
 * updates, in order (null for an update without a source part, of overlay values only).
 * Repeated updates of a record become one: per attribute, the value before the first and after
 * the last, left out when equal.
 */
export const updatedPlan = (
  base: PlanBase,
  updates: readonly PlannedRecordUpdate[],
  source: UpdatedRows | null,
): WritePlan => {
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
    sourcePart: source !== null,
  };
};

/** Records a delete removed. */
export const deletedPlan = (base: PlanBase, recordIds: readonly string[]): WritePlan => ({
  ...base,
  kind: "deleted",
  records: [...new Set(recordIds)].map((recordId) => ({ cells: [], columnChanges: [], recordId })),
});

/** Cell writes (`setCells`), grouped by record in the order they first appear. */
export const enrichedPlan = (base: PlanBase, writes: readonly OverlayWrite[]): WritePlan => {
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

/** A comment on a record: one event carrying the message, no cells. */
export const commentPlan = (base: PlanBase, recordId: string, message: string): WritePlan => ({
  ...base,
  kind: "comment",
  message,
  records: [{ cells: [], columnChanges: [], recordId }],
});

/** Whether a plan has nothing to write: an update or cell write that changed nothing. */
export const isEmptyPlan = (plan: WritePlan) =>
  (plan.kind === "updated" || plan.kind === "enriched") &&
  plan.records.every((record) => record.cells.length === 0 && record.columnChanges.length === 0);

/** Every attribute a plan names (its cells' and its column changes'), sorted. */
export const planAttributeIds = (plan: WritePlan) =>
  [
    ...new Set(
      plan.records.flatMap((record) => [
        ...record.cells.map((cell) => cell.attributeId),
        ...record.columnChanges.map((change) => change.attributeId),
      ]),
    ),
  ].toSorted();

/** The overlay attributes a plan writes values of (for warnings and logs), sorted. */
export const planValueAttributeIds = (plan: WritePlan) =>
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
 * The advisory locks a write of these records' cells takes in our database: the object's key,
 * then (shared object key only) one key per record. A write of more than `MAX_RECORD_LOCKS`
 * records takes the object's key exclusively instead, so no write holds more than 65 advisory
 * locks and bulk writes can't exhaust the server's lock table.
 */
export const recordLocks = (recordIds: readonly string[]) => {
  const distinct = [...new Set(recordIds)];
  return distinct.length > MAX_RECORD_LOCKS
    ? { object: "exclusive" as const, recordIds: [] }
    : { object: "shared" as const, recordIds: distinct };
};

/**
 * The advisory locks a plan takes, after its parent rows (see `recordLocks`): every record it
 * books an event for, so two bookings of one record (one of them clearing) never interleave.
 */
export const planLocks = (plan: WritePlan) =>
  recordLocks(plan.records.map((record) => record.recordId));

/** A cell as stored, as far as booking a write over it is concerned. */
export interface StoredCell {
  status: CellStatus;
  statusSeq: number;
  value: JsonValue | null;
  valueSeq: number;
}

/** What booking a plan read under its locks. */
export interface BookkeepingState {
  /** The plan's attributes that still exist. */
  liveAttributeIds: ReadonlySet<string>;
  /**
   * Records a clearing write ordered before this one will clear once it books (its intent is
   * pending): record id → the highest such `seq` (see the module comment).
   */
  pendingClears: ReadonlyMap<string, number>;
  /** Cells of the plan's records as stored: record id → attribute id → cell. */
  stored: ReadonlyMap<string, ReadonlyMap<string, StoredCell>>;
  /** Records with a clearing event above the write's `seq` (see the module comment). */
  tombstoned: ReadonlySet<string>;
}

/** A record's changes as booked (for its event and `record.updated`). */
export interface ChangedRecord {
  changes: RecordChange[];
  recordId: string;
}

/** A cell a write didn't keep because a concurrent delete ended its record. */
export interface DroppedCell {
  attributeId: string;
  recordId: string;
}

/** The rows booking a plan writes. */
export interface ResolvedPlan {
  /** Records whose earlier incarnation's cells are removed: a delete's, a fresh create's. */
  cleared: string[];
  /** Cells to write, sorted by attribute, then record. */
  cells: OverlayWrite[];
  /** Records whose event lists changes, and the changes. */
  changed: ChangedRecord[];
  dropped: DroppedCell[];
  /** The events, one per record listed, all at the write's `seq`. */
  events: ChangedRecord[];
}

/** Which parts of a cell a write at `seq` sets over what is stored. */
const appliedParts = (seq: number, cell: OverlayWrite, stored: StoredCell | undefined) => ({
  status: (stored?.statusSeq ?? 0) < seq,
  value: cell.value !== undefined && (stored?.valueSeq ?? 0) < seq,
});

/**
 * A record's cells as a write that clears at `seq` leaves them, before it writes its own: rows
 * whose status part is below `seq` are gone, and the value part below `seq` of the others.
 */
const afterClear = (
  seq: number,
  stored: ReadonlyMap<string, StoredCell> | undefined,
): ReadonlyMap<string, StoredCell> =>
  new Map(
    [...(stored ?? [])].flatMap(([attributeId, cell]): [string, StoredCell][] => {
      if (cell.statusSeq < seq) {
        return [];
      }
      return [[attributeId, cell.valueSeq < seq ? { ...cell, value: null, valueSeq: 0 } : cell]];
    }),
  );

/**
 * The changes a record's event lists: live column changes, then the cell parts written, each from
 * the cell as `before` holds it (`stored`, as a pending clear will leave it).
 */
const changesOf = (
  plan: BookkeepingPlan,
  columnChanges: readonly RecordChange[],
  written: readonly OverlayWrite[],
  cells: {
    before: ReadonlyMap<string, StoredCell> | undefined;
    stored: ReadonlyMap<string, StoredCell> | undefined;
  },
): RecordChange[] => {
  const { stored } = cells;
  const beforeOf = (attributeId: string) => cells.before?.get(attributeId)?.value ?? null;
  const valueWritten = (cell: OverlayWrite) =>
    appliedParts(plan.seq.seq, cell, stored?.get(cell.attributeId)).value;
  switch (plan.kind) {
    case "created": {
      return [
        ...columnChanges,
        ...written.flatMap((cell) =>
          cell.value !== undefined && valueWritten(cell)
            ? [{ after: cell.value, attributeId: cell.attributeId, before: null }]
            : [],
        ),
      ];
    }
    case "updated": {
      return [
        ...columnChanges,
        ...written.flatMap((cell) => {
          const before = beforeOf(cell.attributeId);
          return cell.value !== undefined && valueWritten(cell) && !sameValue(before, cell.value)
            ? [{ after: cell.value, attributeId: cell.attributeId, before }]
            : [];
        }),
      ];
    }
    case "enriched": {
      // A cell this write brought to `done`: newly (its status part), or with a new value (its
      // value part). Its before is as stored.
      return written.flatMap((cell) => {
        if (cell.status !== "done") {
          return [];
        }
        const before = beforeOf(cell.attributeId);
        const parts = appliedParts(plan.seq.seq, cell, stored?.get(cell.attributeId));
        const after = cell.value !== undefined && parts.value ? cell.value : before;
        const newlyDone = parts.status && cells.before?.get(cell.attributeId)?.status !== "done";
        return newlyDone || !sameValue(before, after)
          ? [{ after, attributeId: cell.attributeId, before }]
          : [];
      });
    }
    case "comment":
    case "deleted": {
      return [];
    }
    default: {
      const unknownPlan: never = plan;
      return unknownPlan;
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
 * The rows booking `plan` writes, given what it read under its locks. A cell is written unless
 * its attribute is gone, its record is tombstoned (it is then reported as dropped), or writes
 * with a higher `seq` already set both its parts. Events list the column changes of live
 * attributes and the cell parts written, each from the value the record held before this write
 * (stored, as a pending clear will leave it).
 */
export const resolvePlan = (plan: BookkeepingPlan, state: BookkeepingState): ResolvedPlan => {
  const { seq } = plan.seq;
  const clears = clearsRecords(plan);
  const resolved: ResolvedPlan = { cells: [], changed: [], cleared: [], dropped: [], events: [] };
  for (const record of plan.records) {
    const tombstoned =
      plan.kind !== "deleted" && plan.kind !== "comment" && state.tombstoned.has(record.recordId);
    if (clears) {
      resolved.cleared.push(record.recordId);
    }
    const stored = clears
      ? afterClear(seq, state.stored.get(record.recordId))
      : state.stored.get(record.recordId);
    const pendingClear = state.pendingClears.get(record.recordId);
    const written: OverlayWrite[] = [];
    for (const cell of record.cells) {
      if (!state.liveAttributeIds.has(cell.attributeId)) {
        continue;
      }
      const parts = appliedParts(seq, cell, stored?.get(cell.attributeId));
      if (tombstoned) {
        resolved.dropped.push({ attributeId: cell.attributeId, recordId: record.recordId });
      } else if (parts.status || parts.value) {
        written.push(cell);
      }
    }
    resolved.cells.push(...written);
    const changes = changesOf(
      plan,
      record.columnChanges.filter((change) => state.liveAttributeIds.has(change.attributeId)),
      written,
      { before: pendingClear === undefined ? stored : afterClear(pendingClear, stored), stored },
    );
    if (
      plan.kind === "created" ||
      plan.kind === "deleted" ||
      plan.kind === "comment" ||
      changes.length > 0
    ) {
      resolved.events.push({ changes, recordId: record.recordId });
    }
    if (changes.length > 0) {
      resolved.changed.push({ changes, recordId: record.recordId });
    }
  }
  resolved.cells.sort(byAttributeThenRecord);
  return resolved;
};
