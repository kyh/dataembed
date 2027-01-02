# Tables, drift, activity and undo

Rules for the record path: what happens when a table changes under us, what is logged, what
undoes, and where counts come from.

An object is its table: hiding one (`hidden`, write scope, as for a field) only declutters the
sidebar, home and command menu (`isListed`); it stays readable, writable and in `describe`. A source
re-reads its tables after the response (`syncSoon`) when listed over 5 minutes stale, or when a call
finds a table or column vanished (it is refused, or a search skips the object); a vanished table's
object is flagged `missing`, never deleted, and a field is deleted only once its column is gone.
Past the 2,000-table cap introspection says it was cut (`truncated`), and a sync leaves an absent
table's object as it was: it may only sort past the cut. `data-source/drift.ts` refuses a missing
table's records up front, and a vanished table or column is PRECONDITION_FAILED with the
`table-changed` reason (`refusalReasonOf`). The sync is one state, never a guessed wait: its claim
on `sync_claimed_at` is taken before the answer that started it (`requireWorkspace` claims after a
`table-changed` refusal), `objects.list` says `syncing` while a claim is live, and the query client
reads it again until it lands, then everything a sync changes (`followTableSync`,
`query-client.ts`). The claim is also the sync's version, from our database's clock: syncs of one
source commit one at a time on its row, and one commits its tables only while no sync claimed after
it has (`saveHealth`), so the later of two stands whichever reads its tables faster. The earlier one
is skipped, never refused: its caller asked for the tables as they were then or later. An object's
key changes only through `designateKey`.

Record, view, layout, field and object writes return the `activityIds` they logged (`activity`
table): config writes (views, layers, field and object settings) log in their own transaction,
record writes best effort after commit. Undo is `activity.undo`: it writes each entry's `before`
back, guarded by its `after` (changed since → CONFLICT); an entry's undo state comes only from
`verdictOf`. It covers record, layer, view, field and object updates and a view's delete; record
creates and deletes are final, and so are an import's inserts: `records.import` writes a batch
(≤500 rows, matched by the key or one field; a row matching several records fails) all or none,
logs each record it updated as a `record_updated` (the `activityIds` it returns, undoable) and one
`records_imported` entry of counts. `records.seed` logs one `records_seeded` entry holding the ids
it added (batches of 500, waking no automation), and its undo deletes them unless one has an entry
since (`undoSeed`). A workspace plugin's delete is final: undo refuses a change to
it made before (`pluginDeletedSince`, checked again inside the undo's transaction). A page offers
undo with `useUndo()`'s toast (`components/activity/use-undo.ts`), never a hand-rolled inverse
write. A link to a record (`RecordLink`, the grid's open column) is a plain link to its page, and
a soft navigation there from within the workspace opens the record sheet instead: an intercepting
route (`[workspace]/@modal/(.)objects/[slug]/[recordId]`) that shows the same `RecordBody` in a
sheet over the page (`record-sheet.tsx`). Back closes it and the history is its trail; another page
closes it (`@modal/page.tsx` and `@modal/[...rest]` match every page but a record's); a refresh, a
shared link or Open page (a document load) opens the full page; ⌘, Ctrl, Shift, Alt or middle
click does what a link does.

Counts and totals are the source's: `records.aggregate` groups and measures in one read-only
statement (`postgres/compile-aggregate.ts`), and every chart or stat reads it (the chart view,
a spec's charts and figures), never paging records to count. Charts are TanStack Charts, but for the map
and timeline views' dots, which are records rather than counts; they all live only
in `packages/ui` (`series-chart.tsx`, `charts/`); the app loads them with `next/dynamic`
(`components/charts/`), since view types bind with the page.
