# The contract and the mutation path

Rules for changing the API or anything that calls it. [overview.md](./overview.md) has the map.

## Contract-first API

`@repo/contract` is the single source of truth: each feature has a `<feature>-schema.ts` (zod
inputs, zod DTOs with their `z.infer` types) and a `<feature>-contract.ts` (procedures declaring
who may call them in their `access` meta), registered in `src/index.ts`. A workspace procedure
starts from `workspaceProcedure` (`src/base.ts`), whose input is the workspace's slug (`workspace`),
then adds its own slug-free `.input()`; oRPC merges the two. The few that act outside any
workspace (a person's workspaces, an invitation) start from `sessionBase`; those anyone may call,
signed in or not (joining the waitlist), from `publicBase` with `callers: "anyone"`, served with
`allowAnyone` and limited per client address. A procedure agents may call (`callers: "agents"`)
is an MCP and copilot tool by that alone, built from the contract (`src/agent-catalog.ts`); one
only people may call is an excluded operation, with its `reason`; a public one is neither.

Every output is a zod schema (`.output(z.object({ view: viewSchema }))`), record values included
(`src/index.test.ts`); never oRPC's unchecked `type()`. oRPC validates what a handler returns and
strips undeclared keys, so an output is a runtime allow-list and a slip (null for an optional, a
value outside an enum) is a 500 "Output validation failed". Handlers still return explicit
projections (each domain's `*-dto.ts`, as `data-source/data-source-dto.ts`) so secrets never leak.
An output never reuses an input's limits for a shape stored unchecked (a field's synced enum
options). A new procedure starts from `workspaceProcedure` (or `sessionBase` / `publicBase`), declares
its callers (agents with a scope, people only with a `reason`, or anyone), `irreversible` when it
can't be undone, a write its `invalidates`, and a zod output. `agentWrite(scope, invalidates, hints)` keeps scope and invalidations mandatory. Set irreversible or destructive flags explicitly on each operation that needs them.

`@repo/service` implements the contract with `os = implement(contract)`; workspace procedures go
through `os.<ns>.use(requireWorkspace)`, which resolves the workspace the input names for a session
(once the person is checked to be a member), API key, connected app (OAuth) or agent session (eve's
caller, in process: only its own workspace, checked against its live `agent_sessions` row) into
`context.workspace` and enforces the declared access before input validation. Agent tools hide
`workspace` and fill in the credential's. An `irreversible` call by anything but a session is held
there (`approval/approval-requests.ts`): a sealed `approvals` row and a `PENDING_APPROVAL` error;
`approvals.approve` (any admin) replays it as the asker through `feature-routers.ts`, and only the
asker (the key, the grant, or the very agent session) reads what it answered. With `always` it also
writes an `allowances` row (that asker, that procedure): the asker's later calls to it run at once,
as its own call, recorded as `allowed` rows.

Every page of a workspace sits below its slug (`apps/web/src/app/(app)/[workspace]`): links are
built with the slug (`@repo/contract/workspace/workspace-paths`), and every call passes it
(`workspace` from the page's params, `useWorkspaceSlug()` in a component, `host.slug` in a plugin),
a page's prefetch with the same input its components read. A namespace's router sits in its domain's
folder beside its service code (`record/record-router.ts` for the contract's
`record/record-contract.ts`) and mounts in `feature-routers.ts` (`root-router.ts` adds only
approvals, which replays the others); `os.router` fails to compile if a procedure is missing or
mistyped. Feature routers stay plain objects. An agent tool that shapes its result for a model has a
presenter in its namespace's own file
(`packages/service/src/agent-tools/presenters/<namespace>.ts`); one without passes its result
through. An irreversible one has none: `approvals_get` answers a held call's stored result as the
procedure answered it, so what a model needs from it (an invitation's `url`) is on the contract.
Clients type against `ContractClient` and the schema files' DTOs; only server code (route handlers,
RSC, the MCP route) imports `@repo/service`. No procedure is named `apply`, `bind`, `call`, `then`,
`toJSON`, `toString` or `valueOf` (the oRPC client's proxy owns them). Customer SQL runs only
through `sql.query` and `sql.explain` (`sql-console.ts`, `READ ONLY`, counted per person:
`RATE_LIMITS.sqlQuery`). Nothing a person or agent writes as SQL changes a data source.

## Mutation path

Mutations go through oRPC or the better-auth client — never Next Server Actions. What a write
changes is declared in the contract, on its procedure's access meta: `invalidates` names the reads
it may change, as a namespace that has reads (`"records"`) or a read procedure (`"objects.get"`;
`access.test.ts` holds it to one), and `leavesWorkspace` marks a write that takes the person out of
the workspace. A write without `invalidates` doesn't compile. The query client's MutationCache
(`query-client.ts`) applies them once, for every mutation, by the mutation key oRPC sets, when it
settles, failed or not (a refusal means the caller's reads are out of date). For a write that
succeeded it returns the refetches' promise: the mutation's own `onSuccess` runs first, and the
mutation stays pending until its reads land, so its pending value never gives way to the old one (a
confirm dialog awaiting it stays up meanwhile; a delete that leaves the page closes it in its
`onSuccess`, through the handle `alertDialog.open` returns). A refused write settles at once, so its
pending value goes while its reads land. The host's `applyAgentCalls` (`orpc/agent-calls.ts`, by
procedure path) applies the same declarations to an agent's writes: the copilot calls it when a
dataembed tool call finishes (`plugins/copilot/src/copilot-writes.ts`). A failure is an error toast
unless the mutation shows it itself (`meta: { errorToast: false }`). A dry run says it writes
nothing (`meta: { writesNothing: true }`) and reads nothing again. So a mutation's own options
declare only what is its own (navigation, its toast, a stored record put into the read that shows it
with that read in `meta.updated`, dropping a deleted entity's reads its page still shows) and never
call `invalidateQueries`; only a refresh that no write causes is made where it happens. Keys are
always the partial-match `.key()` (a family, or one data source's reads:
`.key({ input: { dataSource } })`), never `queryKey({ input })` and never everything. Every write is
a mutation (`orpc.<ns>.<proc>.mutationOptions()`): a raw `.call()` would bypass the cache.

A workspace plugin's spec or frame names procedures as data: the app calls them only through
`procedureUtilsAt` (`#/orpc/client.ts`, the same keys as `orpc`), always with the host's workspace,
and only those the access meta admits (`bindingProblem`, `actionProblem`, `frameCallAllowed`).
The spec catalog (`uiNodeSchema` in `@repo/contract/plugin/ui-spec`) only grows: never rename,
remove or tighten a node or prop, since stored specs carry no version and must keep parsing. A
workspace plugin (`ws-` id) is a layer of target `plugin` whose one path is its manifest
(`plugin/workspace-plugins.ts`), Just me until an admin saves it for everyone; it only adds
sections, and its panels, spec and frame alike, never call admin, open-world or plugin-changing
procedures (`panelCallVerdict`), `activity.undo` included. A frame writes or moves the viewer only
while they use it (`navigator.userActivation` with the iframe focused; focus alone a frame can
fake). A big schema an agent needs (the spec catalog) is in no tool's input: `plugins_create` and
`plugins_update` take the manifest as plain JSON (`checkWorkspacePluginManifest` checks it), and
`plugins_manifest_schema` (`plugins.manifestSchema`) serves its JSON Schema on demand.
`agent-surface.test.ts` holds the tool list to its token budgets and the catalog out of it.

A form is `useAppForm` (`@repo/ui/lib/form`, plugins too): `form.AppField` with the kit's fields,
validators from the contract (an input schema, or its rule such as `workspaceNameProblem`; in the
app `contractRule` words an input's field for a form, never a re-stated rule), and an `onSubmit`
that calls `mutation.mutate` (`handleSubmit` rethrows). A form drawn from a JSON Schema
(`components/forms/json-schema-form.tsx`: plugin settings, action inputs, section and new view
options) holds each value as its control does (`FormValues`) and checks it with zod
(`z.fromJSONSchema`, or the view type's own schema). Other JSON-valued drafts (a field's config, a
plugin's own options form) stay in `useState` beside the form: form paths can't be typed over
`JsonValue`. A dialog or sheet that saves closes only through `busyClose`
(`@repo/ui/lib/busy-close`; `FormDialog` is built on it): while its save is out it refuses every
close, so the form stays to show a refusal, and a mutate-level `onSuccess` (an Undo offer) still
runs, which TanStack skips once its observer unmounts. Busy must be known where the popup is: lift
the mutation beside it and reset it on close (`FormDialog`, the field sheets), mount the dialog only
while open, keyed on its target (`NewViewDialog`), or, around a plugin's form, read the mutation
cache (`ConnectSourceDialog`).
