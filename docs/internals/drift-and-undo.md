# Tables, drift, activity and undo

Rules for the record path: what happens when a table changes under us, what is logged, what
undoes, and where counts come from.

An object is its table: hiding one (`isHidden`, write scope, as for a field) only declutters the
sidebar, home and command menu (`isListed`); it stays readable, writable and in `describe`. A source
re-reads its tables after the response (`syncSoon`) when listed over 5 minutes stale, or when a
call finds a table or column vanished (it is refused, or a search skips the object); a vanished
table's object is flagged
`missing`, never deleted, and a field is deleted only once its column is gone. `crm/drift.ts`
refuses a missing table's records up front, and a vanished table or column is PRECONDITION_FAILED
with the `table-changed` reason (`refusalReasonOf`). The sync is one state, never a guessed wait:
its claim on `sync_claimed_at` is taken before the answer that started it (`requireWorkspace`
claims after a `table-changed` refusal), `objects.list` says `syncing` while a claim is live, and
the query client reads it again until it lands, then everything a sync changes (`followTableSync`,
`query-client.ts`).
The claim is also the sync's version, from our database's clock: syncs of one source commit one
at a time on its row, and one commits its tables only while no sync claimed after it has
(`recordHealth`), so the later of two stands whichever reads its tables faster. The earlier one is
skipped, never refused: its caller asked for the tables as they were then or later. An object's
key changes only through `designateKey`.

Record, view, layout, field and object writes return the `activityIds` they logged (`activity`
table): config writes (views, layers, field and object settings) log in their own transaction,
record writes best effort after commit. Undo is `activity.undo`: it writes each entry's `before`
back, guarded by its `after` (changed since → CONFLICT); an entry's undo state comes only from
`verdictOf`. It covers record, layer, view, field and object updates and a view's delete; record
creates and deletes are final, and so are an import's inserts: `records.import` writes a batch
(≤500 rows, matched by the key or one field; a row matching several records fails) all or none,
logs each record it updated as a `record_updated` (the `activityIds` it returns, undoable) and one
`records_imported` entry of counts. A workspace plugin's delete is final: undo refuses a change to
it made before (`pluginDeletedSince`, checked again inside the undo's transaction). A page offers
undo with `useUndo()`'s toast (`components/activity/use-undo.ts`), never a hand-rolled inverse
write. A plain click on a link to a record (`RecordPeekLink`: `RecordLink`, the grid's open
column) peeks at it in a sheet over the page (`record-peek.tsx`, a stack of ≤10, closed by another
page); ⌘, Ctrl, Shift, Alt or middle click does what a link does.

Counts and totals are the source's: `records.aggregate` groups and measures in one read-only
statement (`datasource/compile-aggregate.ts`), and every chart or stat reads it (the chart view,
spec `chart`/`aggregateStat` nodes), never paging records to count. recharts lives only in
`packages/ui` (`series-chart.tsx`); the app loads it with `next/dynamic`
(`components/charts/series-chart.tsx`), since view types bind with the page.
