# Naming

How a thing is spelled, from a table to a component. The words are the
[glossary](./glossary.md)'s; these rules say where each form goes. One example each.

## Words

1. **Product words everywhere.** The glossary's noun names the thing in UI, docs, code, the
   database, procedures and tools, with no code-only synonym: `fields` table, `Field` type,
   `fields_update` tool. The one exception is the Mac app, `desktop` in code and paths
   (`apps/desktop`, `desktop-bridge.ts`), as in the feed a shipped copy calls
   (`/desktop/latest-mac.yml`).
2. **Library words stay in library wiring.** A library's noun is mapped to ours where we configure
   it: `auth/auth-schema.ts` maps better-auth's organization onto `workspaces` and `workspace_id`.
   Two leaks are allowed, each behind one helper: better-auth's `session.activeOrganizationId`
   (`lastWorkspaceIdOf`) and the api-key plugin's `organizationId` body (`createWorkspaceApiKey`).
   A value a library defines keeps its spelling (eve's `endTurn`).

## The database

3. **Tables are plural snake_case; the export is the table's camelCase**: `data_sources` /
   `dataSources`. A mass noun stays singular (`activity`, `waitlist`); a child table takes its
   parent as prefix only when its noun is vague alone (`thread_events`).
4. **Columns are never named by hand**: `snakeCase.table` derives `workspace_id` from
   `workspaceId`.
5. **An entity row spreads `baseColumns`**: a uuid `id` with a v4 default, timestamptz `created_at`
   and `updated_at`. Composite-key and 1:1 extension tables have no `id`, append-only ones no
   `updated_at` (`activity`), and better-auth's bookkeeping (`verifications`, `rate_limits`, the
   OAuth assertion tables) is as better-auth defines it. A protocol id stays text (`client_id`).
6. **A foreign key is `<target>_id`; a role column is `<participle>_by_<target>_id`**, paired with
   its `_at`: `decided_by_user_id` beside `decided_at`.
7. **A timestamp is `<participle>_at`**, a bound `_until` or `_since`: `revoked_at`.
8. **A boolean is a bare adjective or participle**: `hidden`, `insert_granted`; `is_` or `has_`
   only where the bare word reads as a noun (`has_default`, `is_array`).
9. **State is one status column, or derived by one function; timestamps say when.** Never two
   flags kept in line by hand: an approval that ran under an allowance is `status = 'allowed'`.
10. **One tuple feeds the pg enum, the zod schema and the type.** Values are snake_case, except
    those that double as object keys (contribution kinds: `viewTypes`) and a library's (rule 2).
    The pg enum is the singular concept, the tuple its SCREAMING plural, the export its camel name
    with no `Enum`: `CREDENTIAL_KINDS` → `pgEnum("credential_kind")` as `credentialKind`.
11. **drizzle-kit names constraints.** Name one by hand only for a check, a partial or expression
    index, a name code reads (exported from `@repo/db`: `NAME_INDEXES`) or a derived name over 63
    characters, as `<table>_<purpose>_check|_index|_key`: `layers_target_key`.

## The API

12. **A namespace is the plural noun for a collection, the singular for a singleton**: `records`,
    `members`, `workspaces`; `sql`, `ai`. A compound verb (`removeMember`) means a namespace is
    missing.
13. **Verbs.** CRUD is `list`, `get`, `create`, `update`, `delete`; `remove` is for membership,
    `revoke` for credentials, grants, invitations and allowances, `connect` / `disconnect` for data
    sources; one property is `set<Prop>`: `members.setRole`. Never a key the oRPC client owns
    (`apply`, `bind`, `call`, `then`, `toJSON`, `toString`, `valueOf`).
14. **A read of anything but the namespace's own list is named for what it returns**:
    `records.related`, `threads.events`, `dataSources.tables`.
15. **No `Many`: a write that can take several items takes a batch, keyed by the plural noun**:
    `records.update({ records: [{ recordId, values }] })`.
16. **Wire names derive from router keys**: MCP `snake(namespace)_snake(procedure)`, OpenAPI
    `/api/v1/<namespace>/<procedure>`. `members.setRole` is `members_set_role`.
17. **A ref key is the bare noun when it takes a slug, name or id, `<noun>Id` when only an id**:
    `{ object: "deals", field: "stage" }`, `{ threadId }`.

## Code

18. **Types.** `<Noun>` is the entity, `<Noun>Summary` a list item, `<Noun>Detail` a single read:
    `ObjectSummary`, `ObjectDetail`. `Crm` prefixes only a noun a JS global owns (`CrmObject`,
    `CrmRecord`). No component takes an entity's or a DTO's name.
19. **Schemas** are `<verb><Noun>Input`, `<noun>RefInput` and `<noun>Schema`, each type its
    `z.infer`: `createInvitationInput`. PascalCase `<X>Input` is only ever a procedure input's type.
20. **Folders.** A namespace is `<singular>/` in contract and service, holding
    `<singular>-schema.ts`, `<singular>-contract.ts` and `<singular>-router.ts`, which export
    `<singular>Contract` and `<singular>Router`: `api-key/` → `apiKeyContract`, `apiKeyRouter`.
    Other files are named for their subject; no folder is a product-named bin.
21. **Functions.** `xOf(value)` derives purely (`readStateOf`), a verb names a read or an effect
    (`logActivity`), `toX(row)` builds a DTO (`toApproval`). A product noun is never a verb:
    `logActivity`, not `recordActivity`.
22. **One word, one meaning.** `frame` is a workspace plugin's HTML panel body, `spec` its JSON
    one, `place` a layout place (`slot` only Next's), `view` a saved view, `target` a layer's target,
    `connection` a data source's connection details. `session` is qualified unless it is
    better-auth's: `eveSessionId`.
23. **Constants are SCREAMING_SNAKE.** A number carries its unit (`APPROVAL_TTL_MS`,
    `ACTIVITY_VALUES_KEPT_DAYS`); a closed set is the plural noun with one source
    (`MEMBER_ROLES`).

## The web app

24. **Routes use Next's names**: `@modal`, `[...rest]`, and a dynamic segment says what it holds
    (`[dataSourceId]`). A URL people keep (`/auth/login`, a docs slug) doesn't follow a rename.
25. **A component is named for what it renders, and its file is that name in kebab-case**:
    `ObjectPage` in `object-page.tsx`. `View` ends only a view type's component (`TableView`); the
    host's implementation of an SDK component may be `Host<X>`.
