# dataembed platform: integrated implementation spec

> **Working plan for PR #48: the plugin platform, Twenty-style customization, and the Postgres kind structure.**
>
> - **Live state:** progress, open items by owner, and how to resume are in the "Platform build: progress and handoff" comment on PR #48, which is kept current after every wave. Where that comment lists a spec deviation that is already in the code, it wins over this file.
> - **Lifetime:** this file is temporary. Wave 4 folds what lasts into `ARCHITECTURE.md`, `AGENTS.md` and the docs site, and the final sweep deletes `docs/plans/`.

Base: branch `claude/dataembed-crm-architecture-el7zcd`, PR #48, head `126bd9b`. This document merges the four area specs into one, and it is the only spec implementers read: every type, file and procedure is defined here once.

- **Sources.** The four area specs are plugin core, customization, views-fields-templates and data sources. Their designs come from the proposal (`plugin-platform-final.md`), bb (`ext/bb-study`), herdr and the kind-neutral half of `datasource-snowflake.md`.
- **Tags.** Every decision cites its source: **[bb]**, **[herdr]**, **[proposal]**, **[owner]** (the owner's instruction and the §3.9 defaults), **[R1]–[R4]** (the no-debt rules, applied repo-wide), or **[int]** (a choice made here, where two areas disagreed).
- **Code citations.** `file:line` refers to head `126bd9b`.

Binding rules from `CLAUDE.md`, `AGENTS.md` and `ARCHITECTURE.md` apply throughout:

- the API is contract-first, with access meta on every procedure;
- every write goes through the mutation-effects table;
- every page lives under the workspace slug;
- mutations never go through Server Actions;
- tests never module-mock;
- `pnpm lint` must pass clean.

---

## 0. Summary

1. dataembed becomes a personal, customizable CRM in the style of Twenty, built on a plugin platform in the style of bb. **Every feature is a first-party plugin, compiled in.** Thirteen plugins are listed in one composition root, `@repo/bundled-plugins`, and each workspace turns them on or off. Eleven are packages in `plugins/*`; the two that are only a manifest (`core-views`, `managed-source`) live in `@repo/bundled-plugins/src/core/`, like bb's `coreTabs`.
2. **Built-in plugins.** Eight `core` plugins make up the app and are always on: field types, the table view, the record page, home, the sidebar, the workspace database, Postgres and starter objects.
3. **Optional plugins.** Five `default` plugins are on until an admin turns them off: board views, copilot, AI fields, web search and workspace instructions.
4. **Manifests declare contributions; entries bind them.** A manifest (v2) declares its contributions as data: field types, view types, panels, data-source kinds and templates. The server and the agents resolve them without running UI code. The server entry binds field types and template bodies; the web app binds each declared UI id. Both are exhaustive at compile time.
5. **Five slots, three surfaces.** A closed catalog of 5 layout slots spans 3 surfaces: `shell`, `home` and `record`. View types (table, board) are a contribution kind of their own, picked per view, not a slot.
6. **Layout storage.** Layouts are delta documents, with an `everyone` layer and a `me` layer for each target. Every save is a new revision, and the last 50 are kept with history and restore. Resolution is a pure function in the contract, shared by the server, the edit-mode preview and agents.
7. **Customization is in the product and open to agents.** People customize objects, fields, views (table and board, shared or personal, in their own order), record pages, home and the sidebar in an edit mode. Agents do the same through the same procedures: 6 new agent tools, 70 in total.
8. **Data sources.** Postgres and the managed workspace database are the only kinds. They sit in a kind registry with a single capability (`ddl`), a reader/writer split, `connection jsonb` storage, `verify-full` TLS with an optional CA, and a reader conformance suite.
9. **Greenfield.** The schema is pushed fresh. There are no backfills, shims, or in-between layers: what this work replaces is deleted.
10. **Delivery.** The work lands in PR #48 in **4 waves of parallel clusters**: foundations; feature verticals; UI plugins and surfaces; then docs, end-to-end and a dead-code sweep. Every wave integrates green before the next starts. One cluster waits on a sibling inside its wave (W3-C on W3-H, §9).
11. **Server-rendered parity.** Everything a page renders on the server it renders the same way while hydrating: role-dependent controls suspend on a prefetched `workspace.get`, icons are a static map, and a view's type availability comes from the server.

### 0.1 Decisions taken on the owner's behalf

Each decision follows the recommendation named in its source column. Decisions marked [int] settle a conflict between area specs.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Source / recommendation followed                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | **Tiers are `core \| default`.** Core is always on and listed as Built-in; `default` is on until an admin turns it off. There is no `optional` tier and no `defaultEnabled` field.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | plugin-core D3, [R1]. This overrides the views spec's `optional` and the customization and DS specs' `defaultEnabled`.                                                                                                                                |
| O2  | **Built-in plugins.** `postgres-source`, `managed-source` and `crm-starter` are `core`. A per-workspace switch would do nothing for a template, and Postgres is the product's premise.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | plugin-core §11.1, DS D4, views D14a/Q5                                                                                                                                                                                                               |
| O3  | **The starter template ships a "Pipeline" board on Deals, grouped by Stage.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | views Q1 (Twenty default; the copilot leg needs a board)                                                                                                                                                                                              |
| O4  | **The id rule** (one function, `contributionId`): a core plugin's _type_ contributions (field types, view types, data-source kinds) are bare (`text`, `table`, `postgres`). Every other contribution id is `<pluginId>/<localId>`: every panel, every template, and every type from a non-core plugin. Examples: `core-record/fields`, `kanban/board`, `ai-enrich/ai`. **Stored ids never change**: a plugin that owns a type never changes tier (a tier change would rename stored `attribute.type`/`view.type`/`data_source.kind` values), and `bundled.test.ts` pins every full type id, as it pins panel ids.                                                                                                                                                                                                                                                                                                        | [int]. Merges plugin-core D8, which makes types bare because they are vocabulary stored in typed columns, with customization §2.1, which qualifies panels because two core plugins both have an `activity` panel.                                     |
| O5  | **bb's `Original` is the host's own renderer**: a view type's component receives `Original`, the table bound to the same props, to delegate to. `shell.aside` has no `Original`: its occupant is its first shown section, and hiding it shows none. bb's typed preference (`__automatic__ \| __builtin__ \| "pluginId/id"`) becomes `LayoutDoc.choices` when a second side-panel candidate ships; it is additive, with no backfill [R4].                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | [bb] `app-contract.ts:597-603` (Original is "BB's file preview, bound to this file"), `plugin-replacement-preference.ts:37-64`. [R1]: one candidate ships. [int]: views called it `Fallback`.                                                         |
| O6  | **No options versioning.** Options carry no `v`, `optionsVersion` or `migrateOptions`. Stored view options are `config.options[type]: JsonObject`. Versioning can be added later without a backfill, because a missing `v` reads as 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | [R1]/[R4], plugin-core A.6, customization D17. [int]: this overrides views D5.                                                                                                                                                                        |
| O7  | **`record.tabs` replaces `record.main`.** Record pages are an aside plus tabs, as in Twenty: Fields then Related records in the aside, Activity as the first tab. Today's page stacks Related above Activity in one column (`record-view.tsx:279-282`); this default is a deliberate change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | customization D2; Twenty's record page (relations under the fields, Timeline first)                                                                                                                                                                   |
| O8  | **Personal layouts ("Just me") and personal views ship.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | [owner] §3.9-2, views D13                                                                                                                                                                                                                             |
| O9  | **Shared layout and view edits need member + `schema:write`.** That includes the `me` audience, so a records-only key can't customize.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | [owner] §3.9-1, customization R8                                                                                                                                                                                                                      |
| O10 | **Revisions.** Keep 50 revisions per layer. Reset is a layout op (`{ op: "reset", id? }`) sent through `layouts.update`: it writes a new revision and never deletes, so it can be undone. An update whose result equals the stored document writes nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | [owner] §3.9-6, customization D11; [R1]: a separate `layouts.reset` repeated `update`'s target, revision check and effects                                                                                                                            |
| O11 | **Drag and drop** for layouts, boards and view tabs. Every move also has a menu or button equivalent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | customization D18, views D12                                                                                                                                                                                                                          |
| O12 | **Core UI ships as packages.** `core-record`, `core-home`, `core-nav` and `copilot` are packages in `plugins/*` that use only the host API, with no in-app list to shrink. **The one in-app binding is `core-views`**, the table. The host renders the table as every view type's `Original`, so the binding lives with the host permanently; it is not a temporary step. A plugin that is **only a manifest** (`core-views`, `managed-source`) is a module in `@repo/bundled-plugins/src/core/`, not a package: still a plugin on the same API, still listed in `BUNDLED_MANIFESTS`. A plugin gets a package once it has server or app code.                                                                                                                                                                                                                                                                            | customization D20 ([bb] `plugins/navigation`, `plugins/composer`); views D15 for the table; [bb] `thread-info-registration.tsx:13-26` (core registrations inside the host). [int]: this overrides plugin-core D2's five in-app plugins.               |
| O13 | **Cmd-K is host chrome**, not a plugin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | plugin-core D15                                                                                                                                                                                                                                       |
| O14 | **The `ai-enrich/evidence` panel ships.** It sits in `record.tabs`, is offered but not placed, and appears only where an AI field exists. It reads `RecordRow.cells` (provenance and evidence), so it needs no plugin query.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | proposal PR 15 minus `plugins.query` (plugin-core D16)                                                                                                                                                                                                |
| O15 | **Deferred** (each can be added later with no backfill [R4]): `plugins.query` / `api.queries`, `requires` / `disabled_by_dependency`, pre-write hooks, `DISABLED_PLUGINS`, options versioning, the `ActionButton` host component, `SettingsPanel`, per-plugin skills, the record layer that applies to all objects, slot groups, dashboards, `KEY_NOT_UNIQUE`, key verification as a run, the secrets keyring, refusing ambiguous ids. Also, from Twenty: **favorites** (a `core-nav/favorites` section whose `me`-layer options list records and views; it needs live record labels in the shell on every page), **per-layout section titles** (`LayoutItem.title`), **board column aggregates** (a sum per column needs an aggregate read), **remembering each member's last view** per object (needs a server-side per-viewer value so SSR picks it), and `LayoutDoc.choices` for a second side-panel candidate (O5). | plugin-core D16/A, customization D8/D17, DS 16; the fidelity review's Twenty gaps                                                                                                                                                                     |
| O16 | **Plugin events.** Events are post-commit announcements with no hooks. One edge stays late-bound: the memoized deferred `import("./event-dispatch")`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | plugin-core D10/D11 (deviates from proposal PR 5, which says "remove the lazy import")                                                                                                                                                                |
| O17 | **Agent guidance** goes through `api.instructions.contribute` only. There are no `skills/*.md` files. **Why this deviates from [bb]** (a hosted multi-tenant app): guidance is assembled per workspace at request time — only enabled plugins contribute, and a contribution reads that workspace's settings (copilot-instructions' text) — while a static `skills/` directory says the same thing to every tenant. MCP declares `listChanged: false`, so per-workspace skills as MCP resources would need change notifications first; they can be added later [R4].                                                                                                                                                                                                                                                                                                                                                     | plugin-core D12 (deviates from [bb] `plugins/*/skills`)                                                                                                                                                                                               |
| O18 | **Sorting.** `json` and `record_reference` aren't sortable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | views D9/Q3                                                                                                                                                                                                                                           |
| O19 | **Counts** get their own 5 s budget; if it runs out, the page comes back with `total: null`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | DS 16                                                                                                                                                                                                                                                 |
| O20 | **Connection storage.** Data-source connections are `connection jsonb`, parsed by the kind's zod schema, plus `secrets` (a sealed JSON map). The endpoint columns are dropped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | DS D6 (reverses proposal §2)                                                                                                                                                                                                                          |
| O21 | **TLS.** Postgres TLS is `verify-full`, with an optional `ca` that replaces the trust store, or `disable`. `require` is removed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | DS D10                                                                                                                                                                                                                                                |
| O22 | **Icons are a curated static set** [bb]. The contract lists `ICON_NAMES` (`as const satisfies readonly` lucide's `IconName`, a type-only import, so the contract gains no runtime dependency) and `OBJECT_ICON_NAMES` (what an object may pick); `iconNameSchema` is a `z.enum`, so agents see the list. `@repo/ui/components/icon` holds a static map `satisfies Record<IconName, LucideIcon>`, which the compiler checks in both directions. Icons render on the server and in the first client render; nothing loads lazily.                                                                                                                                                                                                                                                                                                                                                                                          | [bb] `shared-ui/src/components/ui/icon.tsx:1-56` (static core set); today's `app-icon.tsx:141-149`. [int]: overrides plugin-core D13's dynamic import map, which put 2,171 `import()` thunks into every server bundle and blanked icons until loaded. |
| O23 | **Layout key.** Use `NULLS NOT DISTINCT` for the layout's unique key, which needs **PostgreSQL 15 or later** for dataembed's own database (CI runs 17; Supabase projects run 15+). Fall back to four partial unique indexes if `push:check` loops.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | customization Risk 1                                                                                                                                                                                                                                  |
| O24 | **Shared views.** A shared view can be made personal, but an object always keeps at least one shared view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | views Q6                                                                                                                                                                                                                                              |
| O25 | **Editable AI fields.** ai-enrich binds `Editor` and `value(config)`, so AI values can be edited where the field is writable.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | views D16/Q9                                                                                                                                                                                                                                          |
| O26 | **Boards** page and count each column separately (`records.list` `group`), capped at 50 columns and loaded lazily.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | views D11/Q4                                                                                                                                                                                                                                          |
| O27 | **Copilot e2e leg.** The data-source steps leave the copilot leg. Masking is checked through `ai_set_api_key`, and open-world asks through `data_sources_test`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | DS D12 (the eve mock fills only top-level fields)                                                                                                                                                                                                     |
| O28 | **Plugin categories** are `agents`, `ai`, `data` and `views`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | plugin-core D17                                                                                                                                                                                                                                       |
| O29 | **`when` facts are attribute types only.** There are no capability or kind facts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | [R1] [int] (customization listed more)                                                                                                                                                                                                                |
| O30 | **`plugins.setEnabled` on a core plugin** returns BAD_REQUEST: "_{name}_ is built in and always on."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | plugin-core §5.1                                                                                                                                                                                                                                      |
| O31 | **The host is stable; what changes is read through hooks.** `PluginHost` (the `useHost()` value) holds only members fixed per workspace: `orpc`, components, `fields`, `navigate`, `slug`, `createObject`, `showError`, `readsRefreshed`, `applyAgentCalls`. Role, page context and the side panel are read where they render: `useMayCall` (suspends on `workspace.get`, so server and hydration agree), `useMayCallOnceKnown`, `usePageContext`. A grid cell re-renders only when its own props change.                                                                                                                                                                                                                                                                                                                                                                                                                | [int], from both reviews: one memoized host re-rendered every `FieldValue` on each selection change and read the role above every page's `HydrateClient`                                                                                              |
| O32 | **Templates: the manifest declares, the server entry binds.** The manifest carries `{ id, title, description, objects: slugs }` (what the plugin card shows); `api.templates.bind(id, { objects })` supplies the body (fields, views, sample rows). The body never reaches a browser bundle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | [int] (the fidelity review); the same declare/bind split as field types, so it is not an exception to "contributions are declared"                                                                                                                    |
| O33 | **Views have an order of their own**: `views.reorder` writes `view.position`, which exists today and nothing writes, like `objects.reorder` for `object.position`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | the proposal's argument for `objects.reorder` (`plugin-platform-final.md:344`); UI parity                                                                                                                                                             |
| O34 | **A view's type availability is the server's**: each view in `objects.get` carries `typeState` (`available \| plugin_off \| unknown`), so the server render and the first client render pick the same component, and agents see it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | [int] (feasibility review): reading `plugins.list` on the client flipped a board to a table after hydration                                                                                                                                           |
| O35 | **The side panel is a switch, not a picker.** With one candidate (`copilot/dock`), the sidebar's edit mode shows "Show side panel"; off hides every section of `shell.aside`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | [R1] (O5)                                                                                                                                                                                                                                             |
| O36 | **Settings is always reachable.** The user menu gains a permanent "Settings" item, so hiding the sidebar's Settings section (any layer) never strands a person.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Twenty never hides settings; [int]                                                                                                                                                                                                                    |
| O37 | **Hidden sidebar objects are stored by slug** (object slugs never change: `updateObjectInput` has no `slug`), so agents and people write the same value and a deleted object's entry is harmless.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | [R1]: no object-reference resolver for one option                                                                                                                                                                                                     |
| O38 | **Core UI binds eagerly; heavy optional UI binds lazily.** A binding gives `Component` or `load`. Core-tier plugins (sidebar, record fields, home, the table) use `Component`, so they hydrate with the page; the board (dnd-kit) and the copilot dock (streamdown) use `load`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | [int] (fidelity review): a `React.lazy` chunk inside a client component loads after the page bundle                                                                                                                                                   |

### 0.2 Cross-area conflicts and how they were resolved

| Topic                                                                                                                    | Area positions                                                                                                                                                                                                                              | Resolution (single definition)                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contribution ids                                                                                                         | Plugin-core: bare for every core contribution. Customization: panels always qualified.                                                                                                                                                      | O4: `contributionId(plugin, kind, localId)`. Only _type_ kinds are bare for core plugins.                                                                                                                                                                                                                                                                                                            |
| Id schemas                                                                                                               | `contributionIdSchema` was defined twice (type-id and slots).                                                                                                                                                                               | `type-id.ts` holds `localIdSchema`, `qualifiedIdSchema` and `typeIdSchema`. `layout-schema.ts` holds `sectionIdSchema = qualifiedIdSchema`.                                                                                                                                                                                                                                                          |
| Tiers                                                                                                                    | Views: `optional`. Customization and DS: `defaultEnabled`.                                                                                                                                                                                  | `core \| default`, with no `defaultEnabled` (O1).                                                                                                                                                                                                                                                                                                                                                    |
| In-app plugins                                                                                                           | Plugin-core: five in-app. Customization: none. Views: core-views in-app.                                                                                                                                                                    | Only `core-views`, kept permanently (O12). `IN_APP_PLUGIN_IDS = ["core-views"]`. No `apps/web` lint override.                                                                                                                                                                                                                                                                                        |
| Field-type API                                                                                                           | Plugin-core: `register({type, managedColumn, normalizeConfig, …})`. Views: declare plus `bind`.                                                                                                                                             | Views wins (fields owner): the manifest declares `FieldTypeContribution`; the server calls `api.fieldTypes.bind(id, FieldTypeServerBinding)`; the app binds `FieldTypeAppBinding` (with `grid` required) for every declared id. `managedColumn` becomes `storage: { column }`. `normalizeConfig` becomes `config`.                                                                                   |
| Load-error codes                                                                                                         | Plugin-core: `unknown_action`. Views: `bad_reference`, `reserved_namespace`. Customization: `when_not_applicable`.                                                                                                                          | One list in `plugin-sdk/src/errors.ts` (§2.4), holding only what `tsc` can't see: manifests are compiled in and typed, so slots, icons and `when` placement are type errors, not load errors. `bad_reference` splits into `unknown_action` and `bad_template`. `reserved_namespace` becomes `invalid_manifest`.                                                                                      |
| `attributeRef`                                                                                                           | Plugin-core: a `format` key plus `x-attribute-types`, read from JSON Schema. Views: an `x-dataembed-attribute` key, read from zod, top-level only. Customization: arrays of refs.                                                           | One helper module, `contract/crm/attribute-ref.ts`, with the key `x-dataembed-attribute`. It allows a single ref or a list at the top level. It has zod and JSON-Schema readers plus resolve, sanitize and present.                                                                                                                                                                                  |
| Options that must parse `{}`                                                                                             | Plugin-core: every contribution's. Views: a board needs `groupBy`.                                                                                                                                                                          | Settings and **panel** options parse `{}` (a section is placed without options). **View-type** options may have required fields: `NewViewDialog` and agents supply them, and `ViewTypeProps.options` is null when stored ones don't parse.                                                                                                                                                           |
| Options versioning                                                                                                       | Views stored `{ v, value }`. Plugin-core and customization: none.                                                                                                                                                                           | None (O6). `config.options[type]` is a `JsonObject`.                                                                                                                                                                                                                                                                                                                                                 |
| `Fallback` vs `Original`                                                                                                 | Views: `Fallback`. Customization: `Original` for view types and exclusive panels.                                                                                                                                                           | `Original` for view types only: the host's table (O5, [bb]). The side panel has no `Original`.                                                                                                                                                                                                                                                                                                       |
| Panel defaults                                                                                                           | Plugin-core: `placement { order, placed }`. Customization: `default { order, placed }`.                                                                                                                                                     | `default?: { order }`. Present means placed; omitted means offered only, because `placed: false` with an order had no user [R1]. The info DTOs still carry `placed`.                                                                                                                                                                                                                                 |
| `when`                                                                                                                   | Plugin-core: `attributeTypes`. Customization: also capabilities and kinds.                                                                                                                                                                  | `attributeTypes` only (O29), in `contract/plugin/when.ts` with `whenHolds`.                                                                                                                                                                                                                                                                                                                          |
| Host API                                                                                                                 | Plugin-core: `orpc`, `workspace`, `components {FieldValue, RecordLink}`. Views: `role`, `Icon`. Customization: `aside`, `applyAgentCalls`, `createObject`, `navigate`, `page`, `readsRefreshed`, `showError`, `Link`, `NavLink`, `TimeAgo`. | One stable `PluginHost` plus SDK hooks (§2.4, O31). It adds `FieldInput` and `fields.{format,type}`, which core-record and core-home need. `role` is dropped: `useMayCall` covers it [R1]. `page` becomes `usePageContext()`. `aside` is dropped: no plugin reads it once core-home's copilot step goes (the dock closes through its slot context) [R1]. `Icon` comes from `@repo/ui`, not the host. |
| `ContributionBoundary`                                                                                                   | Different props in each area.                                                                                                                                                                                                               | One component in `apps/web/src/plugins/contribution-boundary.tsx`: `{ children, fallback?, id, title }`, plus `ContributionCrashed` and `UnknownContribution`.                                                                                                                                                                                                                                       |
| `MANAGED_DDL_TYPES`                                                                                                      | Plugin-core: `crm/attribute-schema.ts` as `MANAGED_COLUMN_TYPES`. Views: contract `field-type-schema.ts`. DS: `managed/schema-manager.ts`.                                                                                                  | Contract `crm/field-type-schema.ts` (a seed). The service keeps `MANAGED_COLUMN_TYPES` (DDL type to `{ sourceType, isArray }`) in `schema-manager.ts`.                                                                                                                                                                                                                                               |
| Data-source kind contribution                                                                                            | Plugin-core: `DeclaredKindId` derived from manifests and a `registry.dataSourceKinds` map. DS: contract `DataSourceKindId`.                                                                                                                 | DS wins. The contract's declaration is the contribution, the service map is closed by `satisfies`, and a bundled test ties the manifests to `DATA_SOURCE_KIND_IDS`. The plugin registry keeps no kind map [R1]: the plugin card reads `manifest.contributes`.                                                                                                                                        |
| Data-source app binding                                                                                                  | Plugin-core: `{ ConnectionForm? }`. DS: `{ ConnectionDetails, ConnectionForm, summarize }`.                                                                                                                                                 | DS shape, named `DataSourceKindAppBinding`. It is required for each connectable kind a plugin declares.                                                                                                                                                                                                                                                                                              |
| crm-starter tier                                                                                                         | Plugin-core: default. Views: core.                                                                                                                                                                                                          | core (O2). Built-in therefore has 8 entries.                                                                                                                                                                                                                                                                                                                                                         |
| Cmd-K                                                                                                                    | Plugin-core: host chrome. Customization: joins core-nav.                                                                                                                                                                                    | Host chrome (O13).                                                                                                                                                                                                                                                                                                                                                                                   |
| `PLUGIN_READS` vs `setEnabled`                                                                                           | Plugin-core: `PLUGIN_READS` gains layouts. Customization: only `setEnabled`.                                                                                                                                                                | Only `setEnabled`: settings and secrets change readiness, and readiness doesn't affect availability.                                                                                                                                                                                                                                                                                                 |
| Evidence panel                                                                                                           | Mentioned by two areas, with no owner.                                                                                                                                                                                                      | Ships in ai-enrich and reads cells; no query (O14). Owned by W3-R.                                                                                                                                                                                                                                                                                                                                   |
| Record title                                                                                                             | Customization: moves to the contract. Views: uses the field formatter.                                                                                                                                                                      | The contract's `recordTitle(…, format)` takes the formatter as an argument.                                                                                                                                                                                                                                                                                                                          |
| `isVisibleAttribute`, `isAddressableRecordId`, `formatCount`, `countLabel`, `ai-setup-copy`, `sameOriginPath`, `mayCall` | Web-only, but needed by plugins.                                                                                                                                                                                                            | Moved to the contract (§2.3, §9).                                                                                                                                                                                                                                                                                                                                                                    |
| `MutationMeta`                                                                                                           | Typed only inside `apps/web` (`mutation-effects.ts:29-46`), so plugin packages typecheck `meta` loosely.                                                                                                                                    | Moves with its `Register` augmentation to `@repo/plugin-sdk/app`; the app imports it from there.                                                                                                                                                                                                                                                                                                     |

---

## 1. Architecture overview

### 1.1 Packages and modules after the change

```
packages/
  contract/src/
    icon.ts                         ICON_NAMES, OBJECT_ICON_NAMES, IconName, iconNameSchema (curated)
    procedure-access.ts             mayCall(path, role) (moved from apps/web/src/orpc)
    plugin/
      type-id.ts                    plugin & contribution ids, tiers, the one parser
      when.ts                       ContributionWhen, whenHolds
      slots.ts                      SLOTS catalog (5 layout slots), surfaces, SLOT_IDS
      plugin-schema.ts              PluginInfo v2 (tier, state, contributions)
      plugin-contract.ts            (descriptions only)
    layout/
      layout-schema.ts              LayoutDoc, ops (incl. reset), inputs, DTOs, diagnostics
      resolve-layout.ts             pure resolver (defaults → layers → sanitize → setBy)
      apply-layout-ops.ts           pure op applier, withoutSection, describeLayoutOp
      layout-contract.ts            layouts.{get,update,history,restore}
    crm/
      attribute-ref.ts              attributeRef() + resolve/sanitize/present helpers
      field-type-schema.ts          MANAGED_DDL_TYPES (moved from service adapter.ts)
      select-options.ts             DEFAULT_CURRENCY, DEFAULT_RATING_MAX, option helpers
      view-schema.ts                view type, shared config + per-type options, personal
      attribute-schema.ts           (CORE_TYPE_META gone; sourceType; isVisibleAttribute)
      value-text.ts                 + valueText, jsonText, jsonFromText
    record/record-schema.ts         + group, referenceLabelOf, isAddressableRecordId
    record/record-title.ts          recordTitle (formatter injected)
    data-source/
      kind.ts                       DataSourceKindDeclaration, capabilities
      kinds.ts                      DATA_SOURCE_KINDS registry, unions, stored parts
      kinds/{postgres,managed}.ts   declarations (connection + credentials schemas)
      data-source-schema.ts         nested inputs, neutral DTO and test result
    workspace/workspace-paths.ts    + SETTINGS_SECTIONS, sameOriginPath
    text.ts                         + listSome, formatCount, countLabel
  plugin-sdk/src/
    errors.ts                       PluginLoadError + codes
    contributions/{base,field-types,view-types,panels,data-source-kinds,templates}.ts
    manifest.ts                     manifest v2 + type helpers
    server.ts                       PluginContext<S>, PluginServerApi<M>, definePluginServer
    app.ts                          definePluginApp, AppBindings<M>, host API (useHost, useMayCall,
                                    usePageContext, …), MutationMeta + its Register augmentation
    testing.ts                      makePluginContext<S>, fakeHost
  bundled-plugins/                  NEW composition root
    src/manifests.ts                BUNDLED_MANIFESTS (client-safe), IN_APP_PLUGIN_IDS
    src/core/{core-views,managed-source}.ts   the manifest-only core plugins (O12)
    src/server.ts                   BUNDLED_SERVERS
    src/app.ts                      BUNDLED_APPS
  service/src/
    deadline.ts                     the one withDeadline
    semaphore.ts                    (moved from crm/)
    plugins/registry.ts             immutable createPluginRegistry, getPluginRegistry
    plugins/{installation-store,plugin-settings,plugin-info,readiness,runtime,events,event-dispatch,context}.ts
    crm/{field-types,view-types,templates,layouts,sources}.ts
    datasource/
      source.ts                     SourceReader + neutral query shapes
      handle.ts                     SourceHandle { reader, writer, commitChecks }
      kinds/{kind-server,index,managed,postgres}.ts   service-owned kind map
      conformance/{dataset,cases,reader-suite}.ts
      postgres/{reader,writer,open,operation,pool-cache,…}.ts
      managed/schema-manager.ts
    routers/layouts-router.ts
  ui/src/components/{icon,tabs,toggle-group,kanban}.tsx, hooks/use-debounced-value.ts
plugins/
  core-fields/      core   data   manifest, server, app   15 field types
  core-record/      core   views  manifest, app            record.aside + record.tabs panels
  core-home/        core   views  manifest, app            home.main panels
  core-nav/         core   views  manifest, app            shell.sidebar panels
  postgres-source/  core   data   manifest, app            kind "postgres" + connect UI
  crm-starter/      core   data   manifest, server         template "crm-starter/sales" (body bound on the server)
  kanban/           default views manifest, app            view type "kanban/board"
  copilot/          default agents manifest, app           shell.aside "copilot/dock"
  ai-enrich/        default ai    manifest, server, app    "ai-enrich/ai", "ai-enrich/evidence"
  web-search/       default data  manifest, server, app    actions + action forms
  copilot-instructions/ default agents manifest, server    instructions
  (core-views and managed-source: manifests in packages/bundled-plugins/src/core/, O12)
apps/web/
  agent/                            eve agent stays here (eve build compiles it)
  src/plugins/{registry,plugin-host-provider,create-object-provider,contribution-boundary,core-views}.ts(x)
  src/components/layout/*           Slot, edit mode, draft, shell aside
  src/components/app/command-menu.tsx, command-items.ts
  src/components/records/{object-view,table-view,view-switcher,new-view-dialog,view-toolbar,view-header,records-empty-state}.tsx
  src/components/fields/{field-value,field-input,format-field-value}.ts(x)
```

**Dependency direction** (lint-enforced, §2.8):

- `apps/web` imports `@repo/bundled-plugins/{manifests,app,core/core-views}` (the last for the in-app binding) and `@repo/service` (server code only).
- `@repo/service` imports `@repo/bundled-plugins/{manifests,server}`.
- `@repo/ui` imports `@repo/contract/icon` for the `IconName` type only.
- A plugin imports only `@repo/plugin-sdk/*`, `@repo/contract/*`, `@repo/ui/*`, `@repo/datagrid/*`, `@base-ui/utils` (`useIsHydrated`), `zod`, `ai`, `cn`, `lucide-react`, `eve` and `streamdown` (copilot only), plus `react` and `@tanstack/react-query` as peers (they share the app's React tree and QueryClient), and `react-dom` as a devDependency for component tests (`renderToString`).
- A plugin never imports `@repo/service`, `@repo/db`, `@/…`, `next`, `@orpc/client`'s client factory, another plugin, or `@repo/bundled-plugins`.

### 1.2 Plugin lifecycle

1. **Load (static).**
   - `BUNDLED_MANIFESTS` imports each plugin's `./manifest` (and the two core manifests in `src/core/`).
   - The service builds its registry on first use: `getPluginRegistry()` calls `createPluginRegistry(BUNDLED_MANIFESTS, BUNDLED_SERVERS)`.
   - The web app builds `appRegistry = createAppRegistry(BUNDLED_MANIFESTS, PLUGIN_APPS)` at module scope. It only indexes; it never throws (a throw there would fail every page's hydration).
   - There is no runtime install and no global mutable state.
2. **Validate.** Manifests are compiled in and typed, so **typecheck carries most checks**: slots (`SlotId`), icons (`IconName`), `when` only on record-slot panels (a union by slot), `requiresAnySecret` naming declared secrets, `AppBindings<M>` and `PluginServerApi<M>["fieldTypes" | "templates"]["bind"]` rejecting a missing or extra id. What `tsc` can't see raises `PluginLoadError { code, pluginId }` at load, strictly in the herdr style:
   - `definePluginManifest`: id formats, duplicate local ids within a kind, an empty `when.attributeTypes`.
   - `createPluginRegistry`: settings and panel options parse `{}`; every options schema converts to JSON Schema; `attributeRef` placement; unique full ids across plugins; server bindings declared and bound; `core_only` (column storage); `cellAction`; the field types named in `when` and `attributeRef`; templates.
   - `apps/web/src/plugins/registry.test.ts` checks that every declared UI id has a binding (the runtime twin of `AppBindings<M>`, as a test rather than a module-scope throw).
3. **Enable.**
   - Rule: `isEnabled(manifest, installation) = tier === "core" || (installation.enabled ?? true)`.
   - `plugin_installation.enabled` is NULL until an admin toggles it (it follows the default). Only `plugins.setEnabled` writes a boolean, and it refuses core plugins.
   - `state` is `enabled | disabled | needs_configuration`, plus a `stateMessage`. Readiness (`status.check`, `requiresAi`, `requiresAnySecret`) runs only for plugins that are on.
4. **Resolve.**
   - **Field types:** by `attribute.type` through `registry.fieldTypes`.
   - **View types:** by `view.type`. The server reports each view's `typeState` (O34); a view type that is unknown, off or crashed renders as the table.
   - **Data-source kinds:** by `data_source.kind`, through the service map `DATA_SOURCE_KIND_SERVERS`.
   - **Panels:** by layout. `layouts.get` collects the panels declared for a surface's slots, marks each `available`, `plugin_off` or `not_applicable` (`when`), and applies the `everyone` layer, then the `me` layer, with the pure `resolveLayout`.
   - **Availability ignores readiness** (customization D16): a `needs_configuration` plugin's panel stays placed and explains what is missing.
5. **Render.**
   - `<Slot>` renders each shown section inside `ContributionBoundary` (an error boundary plus Suspense, keyed by the full id). A binding is either a `Component` (core tier, rendered with the page) or a `load` (a `React.lazy` made once per id) (O38).
   - `ObjectView` renders the view type's component with an `Original`, which is the table bound to the same props.
   - Grid cells, the record-page editor and the field settings sheet come from field-type bindings.
   - Data-source forms come from kind bindings.
   - An id that the client bundle doesn't know (deploy skew) renders a neutral placeholder.

### 1.3 Data flow: a person edits a layout

1. The person opens a record page (`/[ws]/objects/companies/[id]`). The RSC prefetches `layouts.get { surface: "record", object: "companies" }` (keyed by the URL slug, alongside `objects.get`) and `workspace.get` (settled), and the page hydrates.
2. `useLayoutEditor(target)` reads the stored `Layout`.
3. The person clicks **Customize** (md and wider). `draftReducer` starts `{ audience: "me", ops: [] }`.
4. Each drag, menu item or Configure sheet dispatches one op (`hide`, `show`, `move`, `configure`, `reset`). `previewLayout` then runs `applyLayoutOps` on `layers[audience].doc` and `resolveLayout` with `through: audience`. The page renders the preview, so it is the same code as the server.
5. **Save** sends `layouts.update { surface, object, audience, revision: layers[audience].revision, ops }` through `orpc.layouts.update.mutationOptions`.
6. The service does the rest in one transaction:
   1. `requireWorkspace` checks member and `schema:write`.
   2. It reads the layer row. If the stored revision isn't the one sent, it returns CONFLICT `layout-changed`.
   3. It normalizes attribute references in `configure` options (slugs become ids).
   4. It runs `applyLayoutOps`. An invalid op is a BAD_REQUEST that names its index.
   5. If the result equals the stored document, it writes nothing and answers the layout as it is.
   6. Otherwise it writes the layer conditionally: `UPDATE … WHERE revision = r`, or `INSERT … ON CONFLICT DO NOTHING`.
   7. It inserts the `layout_revision` row and prunes revisions older than the last 50.
   8. It answers with a fresh `getLayout`.
7. Effects:
   - `mutation-effects.ts` `"layouts.update"` **writes the answer into the cache** (`update`): the `layouts.get` read of that target (by `output.layout`'s surface and object slug) gets `{ layout }`, and `layouts.history` for the surface is invalidated. No refetch of the layout.
   - The editor stops the draft in `onSuccess`: the cache already holds the saved layout, so the page never shows the stale one between the preview and the refetch.
   - A CONFLICT keeps the draft. The refused effects refetch the surface's layouts, the preview re-applies the ops on the new layer, and the toolbar says "This layout changed meanwhile: check it and save again."

### 1.4 Data flow: an agent edits a layout

1. **MCP or API.**
   - `layouts_get { surface: "record", object: "companies" }` returns the compact presenter view: slots with section ids, titles, `hidden`/`hiddenBy`, options with attribute slugs, `optionsFrom`, `offered`, `optionsSchemas`, `revisions` and diagnostics.
   - `layouts_update { …, audience: "everyone", revision: 3, ops: [{ op: "hide", id: "core-record/related" }] }` follows the same service path as §1.3.
   - The access meta (write, `schema:write`) is enforced before input validation.
   - Copy: `callTitle` reads "Change a page layout: record · companies · everyone · 1 change".
2. **Copilot.**
   - The turn context carries `page: "record"` and `sections: [...]`. The copilot calls `layouts_get` without approval (it is a read).
   - `layouts_update` waits for the person. The approval card (`plugins/copilot/src/layout-approval.tsx`) shows `describeLayoutOp` lines, the audience ("For everyone" or "Only for you"), and Before → After per slot, computed with the same `applyLayoutOps` and `resolveLayout` and the contract's `keepOptions` parser (the card compares placement; the server validates options).
   - On finish, `useHost().applyAgentCalls` applies the same effects table entry, so the open page refreshes.
3. **Undo.** `layouts_history` lists revisions. `layouts_restore { to }` writes that document as a new revision. A reset is an op in `layouts_update` (`{ op: "reset" }` for the whole layer, `{ op: "reset", id }` for one section).

---

## 2. Public surfaces (exact TypeScript)

Conventions:

- Object keys are sorted the way the repo sorts them.
- There are no re-exports: a consumer imports from the defining module. The SDK's two today (`server.ts:45` `CellWrite`, `server.ts:193` `ObjectCapability`) go in W1-P, and ai-enrich (`fill/fill-cells.ts:3`, `compute-cell.ts:8`, `testing/cell-store.ts:2`) imports them from `@repo/contract/crm/value-schema` and `@repo/contract/plugin/plugin-schema`.
- Freezing is shallow (`Object.freeze` on a manifest, its `contributes` arrays and the registry's arrays). Zod 4 defines properties lazily on schema instances, so a deep freeze breaks `parse`, `.shape` and `toJSONSchema`: never freeze a zod instance.
- Empty object types are `Record<never, never>`, never `{}` (`typescript/no-empty-object-type`).
- Doc comments in code follow `ARCHITECTURE.md` style.
- Each file names its owning cluster (§9) after its path. "seed" means two Wave-1 clusters write the file byte-identical (§9.0).

### 2.1 Contract: plugin primitives

**`packages/contract/src/plugin/type-id.ts`** (W1-P) replaces `pluginIdSchema` from `plugin-schema.ts:9-12`. Five ad-hoc parsers go:

- `apps/web/src/plugins/registry.ts:36-42`;
- `use-plugin-runner.ts:22`;
- `record-columns.tsx:47`;
- `record-view.tsx:220` and `plugins-needing-setup.ts:45`.

The service's `${pluginId}/${type}` at `plugins/registry.ts:191` goes too.

```ts
import { z } from "zod";

/** A plugin id: kebab-case, at most 60 characters. */
export const pluginIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/u)
  .max(60);

export const PLUGIN_TIERS = ["core", "default"] as const;
export type PluginTier = (typeof PLUGIN_TIERS)[number];

/** Manifest-declared contribution kinds. */
export const CONTRIBUTION_KINDS = [
  "dataSourceKinds",
  "fieldTypes",
  "panels",
  "templates",
  "viewTypes",
] as const;
export type ContributionKind = (typeof CONTRIBUTION_KINDS)[number];
/** Kinds whose ids are product vocabulary, stored in typed columns: a core plugin's are bare. */
export const TYPE_KINDS = [
  "dataSourceKinds",
  "fieldTypes",
  "viewTypes",
] as const satisfies readonly ContributionKind[];
export type TypeKind = (typeof TYPE_KINDS)[number];

/** A contribution's id inside its plugin (`board`, `long_text`, `fields`). */
export const localIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*$/u)
  .max(60);
/** `<pluginId>/<localId>`. */
export const qualifiedIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9_-]*$/u, "Expected <pluginId>/<id>")
  .max(121);
/** A type id as stored (attribute.type, view.type): bare for a core plugin's, `<pluginId>/<id>` otherwise. */
export const typeIdSchema = z.union([localIdSchema, qualifiedIdSchema]);

export interface ParsedContributionId {
  localId: string;
  /** The owning plugin; null for a bare id (a core plugin's; the registry knows which). */
  pluginId: string | null;
}

/** The only parser of contribution and type ids. */
export const parseContributionId = (id: string): ParsedContributionId => {
  const slash = id.indexOf("/");
  return slash === -1
    ? { localId: id, pluginId: null }
    : { localId: id.slice(slash + 1), pluginId: id.slice(0, slash) };
};

const isTypeKind = (kind: ContributionKind): kind is TypeKind =>
  (TYPE_KINDS as readonly ContributionKind[]).includes(kind);

/** A contribution's full id (decision O4). */
export const contributionId = (
  plugin: { id: string; tier: PluginTier },
  kind: ContributionKind,
  localId: string,
): string => (plugin.tier === "core" && isTypeKind(kind) ? localId : `${plugin.id}/${localId}`);
```

`crm/attribute-schema.ts:35-40`: `pluginAttributeTypeSchema` becomes `qualifiedIdSchema` (W1-P).

**`packages/contract/src/icon.ts`** (seed: W1-P, W1-D and W1-U, byte-identical, with the `package.json` devDependency line). `packages/contract/package.json` gains `lucide-react` (catalog) as a **devDependency**: the import is type-only, erased from every bundle, and checks each name against lucide's own list.

```ts
import type { IconName as LucideIconName } from "lucide-react/dynamic";
import { z } from "zod";

/** Icons an object can pick, in the picker's order (was app-icon.tsx OBJECT_ICONS). */
export const OBJECT_ICON_NAMES = [
  "box",
  "briefcase",
  "building",
  "building-2",
  "calendar",
  "car",
  "chart-line",
  "circle-dollar-sign",
  "clipboard-list",
  "credit-card",
  "database",
  "eye",
  "file-text",
  "flag",
  "folder",
  "globe",
  "graduation-cap",
  "handshake",
  "heart",
  "inbox",
  "landmark",
  "layers",
  "lightbulb",
  "mail",
  "map-pin",
  "megaphone",
  "package",
  "rocket",
  "shopping-cart",
  "star",
  "store",
  "table",
  "tag",
  "target",
  "ticket",
  "truck",
  "user",
  "users",
  "wrench",
  "zap",
] as const satisfies readonly LucideIconName[];

/** Every icon the app ships: objects' and its own (field types, plugins, sections, settings). */
export const ICON_NAMES = [
  ...OBJECT_ICON_NAMES,
  "activity",
  "align-left",
  "arrow-up-right",
  "bot",
  "braces",
  "calendar-clock",
  "circle-chevron-down",
  "hash",
  "house",
  "layout-template",
  "link",
  "list",
  "list-checks",
  "list-restart",
  "message-square-text",
  "panel-left",
  "phone",
  "plug",
  "search",
  "settings",
  "shapes",
  "sparkles",
  "square-check",
  "square-kanban",
  "type",
  "wand-sparkles",
] as const satisfies readonly LucideIconName[];
export type IconName = (typeof ICON_NAMES)[number];
export type ObjectIconName = (typeof OBJECT_ICON_NAMES)[number];

export const iconNameSchema = z.enum(ICON_NAMES);
/** An object's icon: agents see the list. */
export const objectIconSchema = z.enum(OBJECT_ICON_NAMES);
```

`object/object-schema.ts:63-74`: `iconSchema` becomes `objectIconSchema.default("box")`, so an unknown name is BAD_REQUEST and agents see the choices (W1-P). The same cluster exports the private `slugSchema` (`:56-61`): core-nav's hidden objects use it (O37). Adding an icon is one line here plus one entry in `@repo/ui/components/icon`'s map, which fails to compile until both agree.

**`packages/contract/src/plugin/when.ts`** (W1-P)

```ts
/** UI availability only: authorization stays in access meta and PluginContext. */
export interface ContributionWhen {
  /** Full field-type ids (non-empty); offered only on objects with an attribute of one of them. */
  attributeTypes?: readonly string[];
}
export interface WhenFacts {
  /** Every attribute type the object has, hidden ones included. */
  attributeTypes: ReadonlySet<string>;
}
export const whenFactsOf = (attributes: readonly { type: string }[]): WhenFacts => ({
  attributeTypes: new Set(attributes.map((attribute) => attribute.type)),
});
export const whenHolds = (when: ContributionWhen | undefined, facts: WhenFacts): boolean =>
  when?.attributeTypes === undefined ||
  when.attributeTypes.some((type) => facts.attributeTypes.has(type));
```

**`packages/contract/src/crm/attribute-ref.ts`** (W1-P) merges plugin-core's `attribute-ref.ts` and the views spec's `view-options.ts`. There is one JSON Schema key. A field holds one reference or a list of them, at the top level only.

```ts
import { z } from "zod";
import type { JsonObject } from "./value-schema";

/** The JSON Schema key an attribute-naming option carries (forms and agents read it). */
export const ATTRIBUTE_REF_KEY = "x-dataembed-attribute";

export interface AttributeRefSpec {
  /** Full field-type ids it takes; empty: any type. */
  types: readonly string[];
}

/**
 * An option naming one attribute of the object: written as id, slug or label, stored as id.
 * Top-level only. A single reference is never `.default()`ed; `z.array(attributeRef(…))` may
 * `.default([])`.
 */
export const attributeRef = ({ types = [] }: Partial<AttributeRefSpec> = {}) =>
  z.string().min(1).max(200).meta({ [ATTRIBUTE_REF_KEY]: { types: [...types] } });

export interface AttributeRefField extends AttributeRefSpec {
  /** A list of references (`z.array(attributeRef())`) rather than one. */
  many: boolean;
}

/** The top-level fields of an options schema declared with attributeRef (unwraps optional/default). */
export const attributeRefFields: (options: z.ZodObject) => ReadonlyMap<string, AttributeRefField>;
/** The same, read from its JSON Schema (`z.toJSONSchema(…, { io: "input" })`): the form uses it. */
export const attributeRefFieldsOfJsonSchema: (schema: JsonObject) => ReadonlyMap<string, AttributeRefField>;

export interface RefAttribute { id: string; label: string; slug: string; type: string }

export type RefResolution<T extends RefAttribute> =
  | { ok: true; options: JsonObject }
  /** `name` named nothing (`unknown`) or an attribute of a type the field doesn't take (`wrong_type`). */
  | { eligible: readonly T[]; key: string; name: string; ok: false; reason: "unknown" | "wrong_type"; found: T | null };

/** On write: each reference given by id, slug or label (case-insensitive) becomes the attribute's id. */
export const resolveAttributeRefs: <T extends RefAttribute>(
  options: JsonObject, fields: ReadonlyMap<string, AttributeRefField>, attributes: readonly T[]) => RefResolution<T>;
/** On read: drops references to attributes that are gone or no longer of an allowed type (lists filtered). */
export const sanitizeAttributeRefs: (
  options: JsonObject, fields: ReadonlyMap<string, AttributeRefField>, attributes: readonly RefAttribute[]) => JsonObject;
/** For agents: ids become slugs (`slugOf` undefined leaves the id). */
export const presentAttributeRefs: (
  options: JsonObject, fields: ReadonlyMap<string, AttributeRefField>, slugOf: (id: string) => string | undefined) => JsonObject;
```

The service turns a `RefResolution` failure into BAD_REQUEST, using field-type labels:

- `wrong_type`: "groupBy: Notes is a Long text field; it takes a Select field: stage, priority."
- No eligible attribute: "Deals has no select field to group by: add one first."

**`packages/contract/src/plugin/slots.ts`** (W1-P)

```ts
import { z } from "zod";

/** The pages whose sections people and agents arrange. Each has layers (everyone, me) per target. */
export const LAYOUT_SURFACES = ["shell", "home", "record"] as const;
export const layoutSurfaceSchema = z.enum(LAYOUT_SURFACES);
export type LayoutSurface = z.infer<typeof layoutSurfaceSchema>;

interface SlotSpec {
  /** additive: every shown section, in order. exclusive: only the first shown section (the occupant). */
  cardinality: "additive" | "exclusive";
  description: string;
  surface: LayoutSurface;
  title: string;
}

/**
 * The closed slot catalog [proposal §3.3]: where panels go, arranged by layout documents. A slot
 * ships only when a core plugin fills it. View types are not slots: a view's type picks its
 * renderer (registry.viewTypes).
 */
export const SLOTS = {
  "shell.sidebar": {
    cardinality: "additive",
    description: "Sections of the workspace sidebar, top to bottom.",
    surface: "shell",
    title: "Sidebar",
  },
  "shell.aside": {
    cardinality: "exclusive",
    description:
      "The panel docked on the right of every page, opened from the page header (⌘J): the first shown section; hide it to have none.",
    surface: "shell",
    title: "Side panel",
  },
  "home.main": {
    cardinality: "additive",
    description: "Sections of the workspace home page, top to bottom.",
    surface: "home",
    title: "Home",
  },
  "record.aside": {
    cardinality: "additive",
    description: "Sections in the record page's left column, under its title.",
    surface: "record",
    title: "Record sidebar",
  },
  "record.tabs": {
    cardinality: "additive",
    description: "The record page's tabs, left to right; the first shown opens by default.",
    surface: "record",
    title: "Record tabs",
  },
} as const satisfies Record<string, SlotSpec>;
export type SlotId = keyof typeof SLOTS;

/** SLOTS' keys in catalog order (pinned by test to Object.keys(SLOTS)). */
export const SLOT_IDS = [
  "shell.sidebar",
  "shell.aside",
  "home.main",
  "record.aside",
  "record.tabs",
] as const satisfies readonly SlotId[];
export const slotIdSchema = z.enum(SLOT_IDS);
/** The slots whose sections take a record's context (and a `when`). */
export type RecordSlotId = Extract<SlotId, `record.${string}`>;

export const slotsOf = (surface: LayoutSurface): readonly SlotId[] =>
  SLOT_IDS.filter((slot) => SLOTS[slot].surface === surface);
export const isAdditiveSlot = (slot: SlotId): boolean => SLOTS[slot].cardinality === "additive";
```

**`packages/contract/src/plugin/plugin-schema.ts`** (W1-P)

Deleted:

- `pluginIdSchema` (moved);
- `pluginStatusSchema` and `PluginStatus` (`:66-67`);
- `PluginSettingType` (`:69`);
- `PluginSettingInfo` (`:71-88`);
- the categories `integrations` and `productivity`.

`ObjectCapability`, `PluginSecretInfo` and `PluginActionInfo` are unchanged.

```ts
const PLUGIN_CATEGORIES = ["agents", "ai", "data", "views"] as const;
export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

/**
 * Whether a plugin works in this workspace now: `disabled` is off (never for core);
 * `needs_configuration` is on but lacking something (`stateMessage`). On = not `disabled`.
 */
export type PluginState = "enabled" | "disabled" | "needs_configuration";

interface ContributionInfoBase {
  description: string | null;
  icon: IconName;
  /** Full id (`text`, `table`, `kanban/board`, `core-record/fields`). */
  id: string;
  title: string;
}
export type PluginContributionInfo =
  | (ContributionInfoBase & {
      cellAction: string | null;
      /** JSON Schema of the type's `config.plugin`; null when it takes none (every core type). */
      config: JsonObject | null;
      kind: "fieldTypes";
    })
  | (ContributionInfoBase & {
      attributeTypes: string[];
      kind: "viewTypes";
      /** JSON Schema (input side) of the options a view of this type takes. */
      options: JsonObject;
    })
  | (ContributionInfoBase & {
      attributeTypes: string[];
      /** Placed by default at this order; null: offered in "Add section", not placed. */
      default: { order: number } | null;
      kind: "panels";
      /** JSON Schema (input side) of its options; null when it takes none. */
      options: JsonObject | null;
      slot: SlotId;
    })
  | (ContributionInfoBase & { capabilities: DataSourceCapabilities; kind: "dataSourceKinds" })
  | (ContributionInfoBase & { kind: "templates"; objects: string[] });

export interface PluginInfo {
  actions: PluginActionInfo[];
  category: PluginCategory;
  /** Everything it adds, field types included, in kind order then declaration order. */
  contributions: PluginContributionInfo[];
  description: string;
  /** True while its on/off is the tier's default (nobody turned it on or off here); always for core. */
  followsDefault: boolean;
  icon: IconName;
  id: string;
  name: string;
  secrets: PluginSecretInfo[];
  /** The settings form: its JSON Schema (input side, defaults) and the current values. */
  settings: { schema: JsonObject; values: JsonObject };
  /** The one source of truth for on/off: on is `state !== "disabled"`. */
  state: PluginState;
  /** What a plugin that needs configuration lacks; null otherwise. */
  stateMessage: string | null;
  tier: PluginTier;
}
```

`PluginInfo.enabled` and `PluginInfo.fieldTypes` (with `PluginFieldTypeInfo`) are gone [R1]: on/off is `state`, and a field type is a `fieldTypes` contribution like any other kind. The plugin switch reads `state !== "disabled"`.

`plugin-contract.ts` descriptions change:

- `get` and `list` (`:31-53`) name tier, state, contributions and option schemas;
- `setEnabled` (`:86-103`): "Built-in plugins are always on and refuse.";
- `updateSettings` (`:128`) drops the copilot-instructions sentence.

`object-contract.ts:110` reads: "core types (text, number, select, record_reference, …) and plugin types (ai-enrich/ai); plugins_list gives each with its config schema".

### 2.2 Contract: layouts (W2-L)

**`packages/contract/src/layout/layout-schema.ts`**

```ts
import { z } from "zod";
import { objectRefSchema } from "../crm/ref-schema";
import type { Actor, JsonObject } from "../crm/value-schema";
import type { IconName } from "../icon";
import { jsonObjectSchema } from "../crm/value-schema";
import type { PluginTier } from "../plugin/type-id";
import { qualifiedIdSchema } from "../plugin/type-id";
import type { LayoutSurface, SlotId } from "../plugin/slots";
import { layoutSurfaceSchema, slotIdSchema } from "../plugin/slots";

export const MAX_LAYOUT_SECTIONS = 100;
export const MAX_LAYOUT_OPS = 50;
export const MAX_SECTION_OPTIONS_CHARS = 16_000;
export const LAYOUT_HISTORY_KEPT = 50;

/** A section id (a panel contribution): always `<pluginId>/<id>`. A rename is a new id. */
export const sectionIdSchema = qualifiedIdSchema.describe("A section id, <pluginId>/<id>");

export const AUDIENCES = ["everyone", "me"] as const;
export const audienceSchema = z.enum(AUDIENCES);
export type Audience = z.infer<typeof audienceSchema>;
export type LayerSource = "default" | Audience;

/** One section's overrides in a layer. Inert JSON. */
export const layoutItemSchema = z.strictObject({
  hidden: z.boolean().optional(),
  /** Replaces the section's options whole (its schema fills the rest); stored as given. */
  options: jsonObjectSchema.optional(),
  /** Moved to another additive slot of the same surface. */
  slot: slotIdSchema.optional(),
});
export type LayoutItem = z.infer<typeof layoutItemSchema>;

/** A layer's changes. No version field (O6): a later format reads a missing one as the first. */
export const layoutDocSchema = z
  .strictObject({
    items: z.record(sectionIdSchema, layoutItemSchema),
    /** A slot's pinned order as this layer saw it; sections it doesn't name keep theirs, after. */
    order: z.partialRecord(slotIdSchema, z.array(sectionIdSchema).max(MAX_LAYOUT_SECTIONS)),
  })
  .refine((doc) => Object.keys(doc.items).length <= MAX_LAYOUT_SECTIONS, {
    message: `A layout changes at most ${MAX_LAYOUT_SECTIONS} sections`,
  });
export type LayoutDoc = z.infer<typeof layoutDocSchema>;
export const EMPTY_LAYOUT_DOC: LayoutDoc = { items: {}, order: {} };
export const isCustomized = (doc: LayoutDoc) =>
  Object.keys(doc.items).length > 0 || Object.keys(doc.order).length > 0;

const position = {
  after: sectionIdSchema.optional().describe("Place it right after this section"),
  before: sectionIdSchema.optional().describe("Place it right before this section"),
  slot: slotIdSchema.optional().describe("Move it to this slot of the page (default: where it is)"),
};
const notBoth = (op: { after?: string; before?: string }) =>
  op.after === undefined || op.before === undefined;

export const layoutOpSchema = z.discriminatedUnion("op", [
  z.strictObject({ id: sectionIdSchema, op: z.literal("hide") }),
  z
    .strictObject({ id: sectionIdSchema, op: z.literal("show"), ...position })
    .refine(notBoth, "Give before or after, not both"),
  z
    .strictObject({ id: sectionIdSchema, op: z.literal("move"), ...position })
    .refine(notBoth, "Give before or after, not both"),
  z.strictObject({ id: sectionIdSchema, op: z.literal("configure"), options: jsonObjectSchema }),
  z.strictObject({
    id: sectionIdSchema
      .optional()
      .describe("Undo only this section's changes in this layer; omit to undo them all"),
    op: z.literal("reset"),
  }),
]);
export type LayoutOp = z.infer<typeof layoutOpSchema>;

/** What a revision did (inert JSON in layout_revision.change). A reset is an `update` whose ops reset. */
export const layoutChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("update"), ops: z.array(layoutOpSchema) }),
  z.object({ from: z.number().int().min(1), kind: z.literal("restore") }),
]);
export type LayoutChange = z.infer<typeof layoutChangeSchema>;

const surfaceField = layoutSurfaceSchema.describe(
  "shell: the sidebar and the side panel; home: the home page; record: an object's record page (give object)",
);
const objectField = objectRefSchema
  .optional()
  .describe("The object whose record page it is (surface record only)");
const audienceField = audienceSchema.describe(
  "everyone: the layout every member sees; me: only the person this call acts for (for a key or an app, its person)",
);
const revisionField = z
  .number()
  .int()
  .min(0)
  .describe("That layer's revision as layouts_get returned it (0 when it has no changes yet)");
const targetsObject = ({ object, surface }: { object?: string; surface: LayoutSurface }) =>
  (surface === "record") === (object !== undefined);
const TARGET_MESSAGE = {
  message: "A record page names its object; the shell and home don't",
  path: ["object"],
};

export const layoutTargetInput = z
  .object({ object: objectField, surface: surfaceField })
  .refine(targetsObject, TARGET_MESSAGE);
export type LayoutTarget = z.infer<typeof layoutTargetInput>;
export const updateLayoutInput = z
  .object({
    audience: audienceField,
    object: objectField,
    ops: z.array(layoutOpSchema).min(1).max(MAX_LAYOUT_OPS).describe("Applied in order"),
    revision: revisionField,
    surface: surfaceField,
  })
  .refine(targetsObject, TARGET_MESSAGE);
export type UpdateLayoutInput = z.infer<typeof updateLayoutInput>;
export const layoutHistoryInput = z
  .object({ audience: audienceField, object: objectField, surface: surfaceField })
  .refine(targetsObject, TARGET_MESSAGE);
export type LayoutHistoryInput = z.infer<typeof layoutHistoryInput>;
export const restoreLayoutInput = z
  .object({
    audience: audienceField,
    object: objectField,
    revision: revisionField,
    surface: surfaceField,
    to: z
      .number()
      .int()
      .min(1)
      .describe("The version to make current again (layouts_history lists them)"),
  })
  .refine(targetsObject, TARGET_MESSAGE);
export type RestoreLayoutInput = z.infer<typeof restoreLayoutInput>;

export const CONTRIBUTION_STATES = ["available", "plugin_off", "not_applicable"] as const;
export type ContributionState = (typeof CONTRIBUTION_STATES)[number];

export const LAYOUT_DIAGNOSTIC_CODES = [
  "UNKNOWN_SECTION", // a layer names an id no plugin declares for this surface (kept, not shown)
  "PLUGIN_OFF", // …a section whose plugin is off (kept, not shown)
  "NOT_APPLICABLE", // …a section whose `when` doesn't hold here (kept, not shown)
  "WRONG_SLOT", // a stored slot isn't an additive slot of this surface (ignored)
  "OPTIONS_INVALID", // stored options fail the section's schema (the layer below's apply)
] as const;
export type LayoutDiagnosticCode = (typeof LAYOUT_DIAGNOSTIC_CODES)[number];
export interface LayoutDiagnostic {
  code: LayoutDiagnosticCode;
  id: string;
  layer: Audience;
  message: string;
}

export interface LayoutContributionInfo {
  default: { order: number; placed: boolean; slot: SlotId };
  description: string | null;
  icon: IconName;
  id: string;
  /** JSON Schema of its options (input side); null when it takes none. */
  optionsSchema: JsonObject | null;
  plugin: { id: string; name: string; tier: PluginTier };
  /** Its plugin's place in BUNDLED_MANIFESTS: the last tie-break. */
  rank: number;
  state: ContributionState;
  title: string;
}
export interface ResolvedSection {
  /** The layer that hid it; null when it shows (or is merely unavailable). */
  hiddenBy: LayerSource | null;
  icon: IconName;
  id: string;
  /** Effective options: the winning layer's, parsed by its schema (defaults filled). */
  options: JsonObject;
  /** The layer whose options apply (agents read it to know whose change they'd override). */
  optionsFrom: LayerSource;
  pluginId: string;
  /** The highest layer that changes it (item or pinned order): edit mode's "Set by" badge. */
  setBy: LayerSource;
  /** Placed, not hidden, its plugin on and its `when` holding. */
  shown: boolean;
  state: ContributionState;
  title: string;
}
export interface ResolvedSlot {
  /** Exclusive slots: the first shown section; null when none shows (always null for additive slots). */
  occupant: string | null;
  /** Placed sections in order, shown or not (edit mode shows them all). */
  sections: ResolvedSection[];
  slot: SlotId;
}
export interface LayoutLayer {
  customized: boolean;
  doc: LayoutDoc;
  revision: number;
}
export interface Layout {
  contributions: LayoutContributionInfo[];
  diagnostics: LayoutDiagnostic[];
  layers: Record<Audience, LayoutLayer>;
  object: { id: string; labelPlural: string; slug: string } | null;
  /** Placed nowhere, placeable here ("Add section"), plugin_off ones included. */
  offered: string[];
  slots: ResolvedSlot[];
  surface: LayoutSurface;
}
export interface LayoutRevision {
  actor: { name: string; type: Actor["type"] };
  change: LayoutChange;
  createdAt: string;
  revision: number;
}
```

**`layout/resolve-layout.ts`** (pure)

```ts
export type OptionsParser = (id: string, options: JsonObject | undefined)
  => { ok: true; options: JsonObject } | { message: string; ok: false };
export interface ResolveLayoutInput {
  contributions: readonly LayoutContributionInfo[];
  layers: Readonly<Record<Audience, LayoutDoc>>;
  parseOptions: OptionsParser;
  surface: LayoutSurface;
  /** Apply the layers up to this one (the "Everyone" preview leaves "me" out). Default: all. */
  through?: Audience;
}
export type ResolvedLayout = Pick<Layout, "diagnostics" | "offered" | "slots">;
export const resolveLayout: (input: ResolveLayoutInput) => ResolvedLayout;
/**
 * For a diff of placement only (the copilot's approval card): options pass as given. The server
 * parses them on write, so nothing trusts this parser's answer.
 */
export const keepOptions: OptionsParser;
```

The algorithm:

1. **Defaults.** Each contribution starts at its default slot. A slot's sections sort by `default.order` (an unplaced section counts as 100), then `rank`.
2. **Layers.** Apply `everyone`, then `me` (stopping at `through`). For each layer:
   - **Items.**
     - An unknown id raises `UNKNOWN_SECTION`. The item is kept but skipped.
     - `slot` must be an additive slot of the surface, for a section declared in an additive slot. It moves the section to the end of that slot; any other slot raises `WRONG_SLOT`.
     - `hidden` sets visibility. `hidden: false` also places an offered section.
     - `options` are parsed and win; if parsing fails, `OPTIONS_INVALID` is raised and the lower layer's options stay.
     - A referenced section whose state isn't `available` raises `PLUGIN_OFF` or `NOT_APPLICABLE`.
     - A layer with an item for a section sets its `setBy` to that layer.
   - **Order.** Each slot's pinned ids that are in the slot now go first, in the pinned order. The rest follow in their previous order. Pinned ids' `setBy` becomes this layer.
3. **Output.** Slots come in catalog order.
   - `shown = placed && !hidden && state === "available"`.
   - An exclusive slot's `occupant` is its first shown section; hiding it leaves none (O5).
   - `offered` lists the sections that aren't placed and whose state isn't `not_applicable`.

**`layout/apply-layout-ops.ts`** (pure)

```ts
export interface ApplyLayoutOpsInput extends Omit<ResolveLayoutInput, "through"> { audience: Audience; ops: readonly LayoutOp[] }
export type AppliedOps = { doc: LayoutDoc; ok: true } | { index: number; message: string; ok: false };
export const applyLayoutOps: (input: ApplyLayoutOpsInput) => AppliedOps;
export const withoutSection: (doc: LayoutDoc, id: string) => LayoutDoc;
export const describeLayoutOp: (op: LayoutOp, titleOf: (id: string) => string) => string;
```

Rules (customization §2.4):

- **Every op's id** must be a contribution of the surface's slots, in any state. Otherwise the error names the op and lists the surface's sections: `ops[2] (move): "core-record/activty" isn't a section of the record page. Its sections: core-record/fields, core-record/related, core-record/activity.`
- **`reset`** without an id makes the document `EMPTY_LAYOUT_DOC`; with an id, `withoutSection(doc, id)`. Later ops in the same call apply on top.
- **`hide`** sets `hidden: true`.
- **`show`** sets `hidden: false`. With `slot`, `before` or `after`, it also moves the section, as `move` does.
- **`move`**
  - The target slot and the section's declared slot must both be additive.
  - An anchor (`before`/`after`) must be in the target slot.
  - The whole new sequence is written to `order[target]`.
  - A slot change also sets `items[id].slot` and drops the id from the old slot's order.
- **`configure`**
  - The options must parse, and their JSON must be at most `MAX_SECTION_OPTIONS_CHARS`.
  - They are stored exactly as given.
- **Normalizing.** Empty items and empty order lists are dropped, and the size limits are checked.

`describeLayoutOp` yields lines such as "Hide Related records", "Move Activity to the sidebar, after Fields", "Reset Related records" and "Reset the whole layout".

### 2.3 Contract: views, fields, records, data sources, misc

**`crm/view-schema.ts`** (W2-V)

```ts
export const TABLE_VIEW_TYPE = "table";
export const viewTypeIdSchema = typeIdSchema.describe("table, or a plugin's view type such as kanban/board");

/** What every view type shares (was viewConfigSchema :35-40). */
export const viewSharedConfigSchema = z.object({
  columns: viewColumnsSchema.default([]),
  filter: filterGroupSchema.default({ conditions: [], join: "and" }),
  rowHeight: rowHeightSchema.default("short"),
  sorts: sortListSchema.default([]),
});
export type ViewSharedConfig = z.infer<typeof viewSharedConfigSchema>;

/** Stored config: the shared parts plus each type's own options, kept across type switches (O6: no version). */
export const viewConfigSchema = viewSharedConfigSchema.extend({
  options: z.record(viewTypeIdSchema, jsonObjectSchema)
    .refine((options) => Object.keys(options).length <= 20, "At most 20 view types' options")
    .default({}),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;
export const viewConfigPatchSchema = /* unchanged (:48-58): shared parts only */;
export const emptyViewConfig = (): ViewConfig => ({ columns: [], filter: { conditions: [], join: "and" }, options: {}, rowHeight: "short", sorts: [] });

/** What sanitizing reads of a view type (registries derive it from the declaration). */
export interface ViewTypeSpec { attributeRefs: ReadonlyMap<string, AttributeRefField> }
export interface SanitizeViewContext<T extends ViewAttribute> {
  filterVariantOf: (attribute: T) => FilterVariant | undefined;
  /** Undefined: a type this build lacks; its options are kept as stored. */
  viewTypeOf: (type: string) => ViewTypeSpec | undefined;
}
/** Shared parts as today (:82-112); each known type's options through sanitizeAttributeRefs. */
export const sanitizeViewConfig: <T extends ViewAttribute>(config: ViewConfig, attributes: readonly T[], context: SanitizeViewContext<T>) => ViewConfig;

/** Whether this build can show a view's type here now (O34): else the view shows as the table. */
export const VIEW_TYPE_STATES = ["available", "plugin_off", "unknown"] as const;
export type ViewTypeState = (typeof VIEW_TYPE_STATES)[number];

export interface View {
  config: ViewConfig;
  id: string;
  name: string;
  objectId: string;
  /** Only its owner sees it ("Just me"). */
  personal: boolean;
  position: number;
  /** "table", or a plugin's view type ("kanban/board"). */
  type: string;
  /** `plugin_off`: its plugin is off in this workspace; `unknown`: no bundled plugin declares it. */
  typeState: ViewTypeState;
}
export const createViewInput = z.object({
  config: viewSharedConfigSchema.optional().describe("Columns, filter, sorts and row height, attributes by slug; missing parts start empty"),
  name: z.string().trim().min(1).max(80),
  object: objectRefSchema,
  options: jsonObjectSchema.optional().describe("The view type's own options (workspace_describe lists each type's), e.g. a board's { groupBy: \"stage\" }"),
  personal: z.boolean().default(false).describe("true: only you see it; false: everyone in the workspace"),
  type: viewTypeIdSchema.default(TABLE_VIEW_TYPE).describe("table, or a plugin's view type such as kanban/board (workspace_describe lists them)"),
});
export const updateViewInput = viewRefInput.extend({
  config: viewConfigPatchSchema.optional().describe("Only the shared parts to change; the rest is kept"),
  name: z.string().trim().min(1).max(80).optional(),
  options: jsonObjectSchema.optional().describe("Merged into the stored options of the view's type (the new type when `type` is given)"),
  personal: z.boolean().optional().describe("true makes it yours alone; false shares it with everyone"),
  type: viewTypeIdSchema.optional().describe("Switches the view's type; each type keeps its options, so switching back restores them"),
});
export const reorderViewsInput = z.object({
  object: objectRefSchema,
  views: z.array(viewRefSchema).min(1).max(500)
    .describe("Every view of the object you see, each once, in the new order (objects_get lists them)"),
});
export type ReorderViewsInput = z.infer<typeof reorderViewsInput>;
```

`viewRefSchema` is `viewRefInput.shape.view` (`view-schema.ts:133-138`, a view's name or id) lifted into a named export, which `viewRefInput` then uses.

**`record/record-schema.ts`**:

- `listRecordsInput` (`:30-68`) gains `group` (W2-V):

  ```ts
  group: z.object({
    attributeId: attributeRefSchema.describe("A select field of the object"),
    value: z.string().min(1).max(200).nullable().describe("One of its option values; null for records holding none of them"),
  }).optional().describe("Only the records in one column of a board: their select field holds this option; applied on top of the filter"),
  ```

- It also gains `referenceLabelOf(labels, targetObjectId, recordId)` (from `records-context.tsx:108-113`) and `isAddressableRecordId` (from `apps/web/src/lib/attribute-types.ts:109`), both W2-F, appended at the end of the file (W2-V edits `listRecordsInput`; shared, §9).

**`record/record-title.ts`** (W3-R, moved from `apps/web/src/components/record/record-title.ts`):

```ts
export const recordTitle = (object: CrmObject, attributes: readonly Attribute[],
  values: Readonly<Record<string, JsonValue>>, format: (attribute: Attribute, value: JsonValue | undefined) => string): string;
```

**`crm/attribute-schema.ts`**:

- W2-F deletes `CORE_TYPE_META`, `CoreTypeMeta` (`:236-307`) and `isCoreAttributeType` (`:42-43`).
- W2-F keeps `CORE_ATTRIBUTE_TYPES`, `coreAttributeTypeSchema` and `FilterVariant`.
- W1-D renames `pgType` to `sourceType`.
- W2-F adds `isVisibleAttribute`, moved from `apps/web/src/lib/attribute-types.ts:106` (its callers `object-records.tsx:41,118` and `record-view.tsx:32,198` are W2-F's or W2's fixup).

Other contract modules:

- **`crm/field-type-schema.ts`** (seed: W1-P and W1-D, byte-identical):

  ```ts
  /** Column types managed objects' fields can be given; the only types DDL ever interpolates. */
  export const MANAGED_DDL_TYPES = [
    "text",
    "numeric",
    "boolean",
    "date",
    "timestamptz",
    "smallint",
    "jsonb",
    "text[]",
    "uuid",
  ] as const;
  export type ManagedDdlType = (typeof MANAGED_DDL_TYPES)[number];
  ```

- **`crm/select-options.ts`** (W2-F): `DEFAULT_CURRENCY`, `DEFAULT_RATING_MAX`, `selectOptionText` (was `optionText`) and `selectOptionList` (was `optionList`), moved from `service/crm/field-types.ts:92,143-148`.
- **`crm/value-text.ts`** (W2-F) gains `valueText`, `jsonText` and `jsonFromText` (from `apps/web/src/lib/record-values.ts`).
- **`text.ts`**: W1-U adds `formatCount` (from `apps/web/src/lib/format.ts:25`) and `countLabel` (from `records-header.tsx:14-25`, so the table header and the board's columns share it), repointing every caller in Wave 1; W2-F adds `listSome` (from `service/crm/errors.ts:79-80`).
- **`procedure-access.ts`** (W1-P): `mayCall(path, role)`, moved from `apps/web/src/orpc/procedure-access.ts` with its test. It reads only the contract's access meta, and the SDK's `useMayCall` needs it.
- **`workspace/describe-schema.ts`** (W2-V):
  - `DescribedObject.views` (`:100`) becomes `{ id; name; personal?: true; type; typeState? }[]` (`typeState` only when not `available`);
  - `WorkspaceDescription` gains `viewTypes: DescribedViewType[]` (enabled types only), where `DescribedViewType` is `{ description; options: JsonObject; title; type }`;
  - W1-D changes `:105` `kind` to `DataSourceKindId`.
- **`workspace/workspace-paths.ts`**:
  - `SETTINGS_SECTIONS: readonly { icon: IconName; label: string; section: string }[]` moves here from `settings-nav.tsx:26` (W2-K);
  - `sameOriginPath` moves here from `apps/web/src/lib/paths.ts` (W3-C).
- **`error-data.ts`** (W2-L):
  - `ATTRIBUTES_CHANGED_REASON`/`attributesChangedData` become `LIST_CHANGED_REASON = "list-changed"`/`listChangedData`, used by `attributes.reorder`, `objects.reorder` and `views.reorder`;
  - new: `LAYOUT_CHANGED_REASON = "layout-changed"`/`layoutChangedData`.
- **`access.ts:71-79`** scope copy (W2-L):
  - `schema:read`: "Objects, fields, views, page layouts and data sources."
  - `schema:write`: "Create and change objects, fields, views and page layouts."
- **`agent-catalog.ts`**:
  - W2-L: `SUBJECT_FIELDS` (`:193`) gains `"surface"` before `"object"` and `"audience"` after `"view"`; `COUNTED_FIELDS` (`:217`) gains `ops: "change"`, `objects: "object"` and `views: "view"` (the last for W2-V's `views.reorder`, so one cluster owns the file).
  - W1-D: `writeOnlyPaths` (`:73-82`) walks discriminated unions.
  - A view's subject reads as it does today: `views_create { object: "deals", name: "Pipeline", type, options }` is "Create a view: deals · Pipeline".
- **`index.ts`**:
  - W1-P exports `CallContext { workspace?: string }`, moved from `apps/web/src/orpc/client.ts:20-22`;
  - W2-L registers `layouts: layoutContract`.

**Data-source contract** (W1-D) moves the flat shape into nested, discriminated inputs.

**`data-source/kind.ts`** (seed: W1-P and W1-D, byte-identical; it imports the `icon.ts` seed, which W1-D therefore writes too):

```ts
import type { z } from "zod";
import type { IconName } from "../icon";

/** What a kind's sources do differently: one flag per behaviour a shipped kind varies [R1]. */
export interface DataSourceCapabilities {
  /**
   * dataembed owns the source's tables: objects and fields become tables and columns (DDL in a
   * schema of our own database). Otherwise its tables are imported, fields added in dataembed live
   * in the overlay, and no DDL ever runs against it.
   */
  ddl: boolean;
}

export interface DataSourceKindDeclaration<Id extends string = string> {
  capabilities: DataSourceCapabilities;
  /** How people connect one: its credentials, sealed in data_source.secrets. Null: dataembed makes it. */
  connect: { credentials: z.ZodObject } | null;
  /** The kind's settings with `kind` (its discriminator); without `kind`, what data_source.connection stores. Never a secret. */
  connection: z.ZodObject;
  /** One sentence, shown on the source's page and to agents. */
  description: string;
  icon: IconName;
  id: Id;
  title: string;
}

export const defineDataSourceKind = <const K extends DataSourceKindDeclaration>(kind: K): K => kind;
```

**`data-source/kinds/postgres.ts`** receives `hostSchema` and `passwordSchema` from `data-source-schema.ts:24-40`.

```ts
export const POSTGRES_SSL_MODES = ["verify-full", "disable"] as const;
export type PostgresSslMode = (typeof POSTGRES_SSL_MODES)[number];
export const postgresConnection = z.object({
  ca: z
    .string()
    .trim()
    .max(262_144)
    .regex(PEM_CERTIFICATES, "ca is one or more PEM certificates (-----BEGIN CERTIFICATE-----)")
    .nullable()
    .default(null)
    .describe(
      "PEM CA certificate(s) the server's chain must lead to; when set, only these are trusted",
    ),
  database: identifierSchema,
  host: hostSchema,
  kind: z.literal("postgres"),
  port: z.number().int().min(1).max(65_535).default(5432),
  sslMode: z
    .enum(POSTGRES_SSL_MODES, {
      error: "sslMode is verify-full (add ca for a private CA) or disable (development only)",
    })
    .default("verify-full"),
  username: identifierSchema,
});
export type PostgresConnection = z.output<typeof postgresConnection>;
export const postgresCredentials = z.object({ password: passwordSchema });
export const postgresConnectionInput = postgresConnection.extend(postgresCredentials.shape);
export const postgresKind = defineDataSourceKind({
  capabilities: { ddl: false },
  connect: { credentials: postgresCredentials },
  connection: postgresConnection,
  description:
    "A Postgres database you connected. Records are read live; dataembed never copies rows or alters your tables — fields you add are stored in dataembed.",
  icon: "database",
  id: "postgres",
  title: "PostgreSQL",
});
```

**`data-source/kinds/managed.ts`**

```ts
export const managedConnection = z.object({
  kind: z.literal("managed"),
  schema: z.string().min(1).max(63),
});
export const managedKind = defineDataSourceKind({
  capabilities: { ddl: true },
  connect: null,
  connection: managedConnection,
  description:
    "Built into every workspace: a schema in dataembed's own Postgres. Objects you create here get real tables in it, with real columns for their fields. It can't be disconnected.",
  icon: "database",
  id: "managed",
  title: "Workspace database",
});
```

**`data-source/kinds.ts`** is the only module that lists kinds.

```ts
export const DATA_SOURCE_KIND_IDS = ["managed", "postgres"] as const;
export type DataSourceKindId = (typeof DATA_SOURCE_KIND_IDS)[number];
export const DATA_SOURCE_KINDS = {
  managed: managedKind,
  postgres: postgresKind,
} as const satisfies { [K in DataSourceKindId]: DataSourceKindDeclaration<K> };
export type ConnectableKindId = {
  [K in DataSourceKindId]: (typeof DATA_SOURCE_KINDS)[K]["connect"] extends null ? never : K;
}[DataSourceKindId];
export const isConnectableKind = (kind: DataSourceKindId): kind is ConnectableKindId =>
  DATA_SOURCE_KINDS[kind].connect !== null;
export const connectableKinds = () =>
  DATA_SOURCE_KIND_IDS.filter(isConnectableKind).map((id) => DATA_SOURCE_KINDS[id]);
export const dataSourceConnection = z.discriminatedUnion("kind", [
  managedConnection,
  postgresConnection,
]);
export type DataSourceConnection = z.output<typeof dataSourceConnection>;
export const connectionInput = z.discriminatedUnion("kind", [postgresConnectionInput]);
export type ConnectionInput = z.output<typeof connectionInput>;
/** An input as stored: settings without `kind` (data_source.connection) and credentials (to seal). */
export const storedPartsOf = (input: ConnectionInput) => {
  /* parse with the kind's schemas; zod strips the password */
};
export const connectionOfStored = (
  kind: DataSourceKindId,
  stored: JsonObject,
): DataSourceConnection => dataSourceConnection.parse({ ...stored, kind });
```

**`data-source/data-source-schema.ts`**

Removed:

- `DATA_SOURCE_KINDS` (the array) and `DataSourceKind`;
- `SSL_MODES` and `SslMode`;
- `hostSchema` and `passwordSchema` (moved to `kinds/postgres.ts`);
- `endpointFields`;
- the flat `connectionInput`.

The new and reshaped inputs and DTOs:

```ts
export const testConnectionInput = z.object({
  accessMode: accessModeSchema
    .default("read_only")
    .describe("The access it would have: read_write also checks what record writes need"),
  connection: connectionInput,
});
export const createDataSourceInput = testConnectionInput.extend({
  name: z.string().trim().min(1, "Name is required").max(80),
  schemas: schemasSchema.default(["public"]),
});
export const updateConnectionInput = updateDataSourceInput.extend({ connection: connectionInput });
export interface DataSource {
  accessMode: AccessMode;
  checkedAt: string | null;
  /** The kind's settings (never a secret): for callers whose call may manage credentials, else null. */
  connection: DataSourceConnection | null;
  createdAt: string;
  id: string;
  introspectedAt: string | null;
  kind: DataSourceKindId;
  lastError: string | null;
  name: string;
  objectCount: number;
  pendingWrites: number;
  schemas: string[];
  /** Whether credentials are stored (sealed, never returned). */
  secretsSet: boolean;
  status: DataSourceStatus;
}
export type ConnectionWarning =
  | { code: "missing_functions"; functions: string[]; message: string }
  | { code: "overprivileged"; message: string };
export type TestConnectionResult =
  | { ok: true; readOnly: boolean; server: string; warnings: ConnectionWarning[] }
  | { kind: ConnectionErrorKind; message: string; ok: false };
// IntrospectedColumn.pgType (:195) → sourceType
```

The `data-source-contract.ts` descriptions of `create` (`:32`), `testConnection` (`:164`) and `updateConnection` (`:200`) name `connection: { kind: "postgres", host, port, database, username, password, sslMode, ca }`. `testConnection` takes `testConnectionInput`.

### 2.4 `@repo/plugin-sdk`

`package.json` exports:

- `./manifest`, `./server`, `./app`, `./errors`, `./contributions/*`, `./testing`, `./util`, `./model-error`.

Dependencies:

- added: `@orpc/tanstack-query` (the `RouterUtils` type) and `@repo/datagrid` (type-only `CellOpts`);
- peers: `react` and `@tanstack/react-query` (they must be the app's own instances: the host's React context and QueryClient).

**`src/errors.ts`** (W1-P) is client-safe and holds one code list for all areas. It lists only what `tsc` can't see (§1.2): slots, icons, `when` placement and `requiresAnySecret` are typed.

```ts
export const PLUGIN_LOAD_ERROR_CODES = [
  "invalid_manifest", // a plugin or local id that isn't kebab/snake case, an empty when.attributeTypes,
  //   or a server entry whose manifest isn't the one listed
  "bad_settings_schema", // settings don't parse {} or have no JSON Schema
  "bad_options_schema", // panel options don't parse {}; any options have no JSON Schema or misuse attributeRef
  //   (nested; a single ref defaulted)
  "duplicate_id", // plugin id; a local id within its kind; a full id across plugins; a bind; an action or job id
  "core_only", // a non-core plugin declaring column storage
  "unbound_contribution", // declared, never bound on the server (field type, template)
  "undeclared_binding", // bound on the server, never declared (reachable only through the erased API in tests)
  "unknown_action", // a field type's cellAction names no action of its plugin
  "unknown_field_type", // when.attributeTypes or an attributeRef's types name no registered field type
  "bad_template", // template: bound objects ≠ declared slugs, duplicate slug, forward/unknown reference,
  //   non-column type, unknown field, view type or row key
] as const;
export type PluginLoadErrorCode = (typeof PLUGIN_LOAD_ERROR_CODES)[number];

export class PluginLoadError extends Error {
  override name = "PluginLoadError";
  readonly code: PluginLoadErrorCode;
  readonly pluginId: string;
  constructor(code: PluginLoadErrorCode, pluginId: string, detail: string) {
    super(`Plugin "${pluginId}": ${detail} (${code})`);
    this.code = code;
    this.pluginId = pluginId;
  }
}
```

**`src/contributions/base.ts`** (W1-P)

```ts
import type { IconName } from "@repo/contract/icon";
export interface ContributionBase {
  description?: string;
  icon: IconName;
  /** Local id; the full id follows contributionId (O4). */
  id: string;
  title: string;
}
/** A binding's UI: rendered with the page (core tier), or loaded on first render (heavy optional UI) (O38). */
export type ComponentBinding<P> =
  | { readonly Component: ComponentType<P> }
  | { readonly load: () => Promise<ComponentType<P>> };
```

Options live on the kinds that take them (panels, view types), each with its own rule (§0.2).

**`src/contributions/field-types.ts`**

- W1-P writes the declaration and server binding.
- W2-F owns the app half's internals. W1-P writes the types below in full.

```ts
export type FieldStorage =
  | "overlay" // always stored in dataembed
  | { column: ManagedDdlType; only?: true }; // a column where dataembed makes columns (managed), else overlay;
// `only`: never overlay (references need a column and its FK)
export interface FieldTypeContribution {
  /** An action of this plugin that computes one cell (unknown_action). */
  cellAction?: string;
  /** Schema of `config.plugin` (non-core types). */
  config?: z.ZodObject;
  description: string;
  filterVariant: FilterVariant;
  icon: IconName;
  /** Core: the type id itself ("text"). Others: local; full id "<pluginId>/<id>". */
  id: string;
  label: string;
  /** Offered when a person adds a field (default true; json is import-only). */
  offered?: boolean;
  /** Records sort by it when its values are a live column (default true). Overlay values never sort. */
  sortable?: boolean;
  /** Column storage: core plugins only (core_only). */
  storage: FieldStorage;
}

/** Server-only behaviour; every member optional, but each declared type is bound once (unbound_contribution). */
export interface FieldTypeServerBinding {
  /** A written "" is a value (text types), not a clear. */
  blankIsValue?: true;
  /** Normalizes attribute.config after attributeConfigSchema parsed it (defaults, refusals). Default: `{ plugin }` parsed with `config`. */
  config?: z.ZodType<AttributeConfig>;
  /** Validates one written non-null value from the field's config; its output is stored. Default: any JSON. */
  value?: (config: AttributeConfig) => z.ZodType<JsonValue>;
}

export interface FieldValueContext {
  labelOf: (targetObjectId: string, recordId: string) => string;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  rememberLabel: (targetObjectId: string, recordId: string, label: string) => void;
}
export interface FieldCellProps {
  attribute: Attribute;
  context: FieldValueContext;
  /** In a grid cell that edits in place (grid.editsInCell) and may be written; null elsewhere. */
  editing: {
    active: boolean;
    cancel: () => void;
    commit: (value: JsonValue, label?: string) => void;
  } | null;
  meta: CellMeta | null;
  onRun: (() => void) | null;
  recordId: string;
  value: JsonValue;
}
export interface FieldEditorProps extends Omit<FieldCellProps, "editing"> {
  onCommit: (value: JsonValue, label?: string) => void;
}
export interface FieldConfigFormProps {
  attribute: Attribute | null;
  attributes: readonly Attribute[];
  disabled: boolean;
  object: CrmObject;
  onChange: (next: AttributeConfigInput) => void;
  value: AttributeConfigInput;
}
export interface FieldGridBinding {
  builtin?: (attribute: Attribute) => CellOpts;
  codec?: {
    expected: { example: string; name: string };
    fromCell: (cell: JsonValue) => JsonValue | undefined;
    toCell: (value: JsonValue | undefined) => JsonValue;
  };
  defaultWidth: number;
  editsInCell?: true;
}
export interface FieldTypeAppBinding {
  Cell?: ComponentType<FieldCellProps>;
  ConfigForm?: ComponentType<FieldConfigFormProps>;
  Editor?: ComponentType<FieldEditorProps>;
  /** Plain text of a value; `viewer`: once hydrated, the viewer's locale and zone. Default: valueText. */
  format?: (attribute: Attribute, value: JsonValue, options: { viewer: boolean }) => string;
  grid: FieldGridBinding;
  /** Too long for one line: left out of compact rows, clamped on cards. */
  multiline?: true;
  /** First problem with a draft config, or null. Default: the declared config's first issue on `plugin`. */
  validateConfig?: (config: AttributeConfigInput, context: { creating: boolean }) => string | null;
}
```

**`src/contributions/view-types.ts`**

- W1-P writes it against today's `ViewConfig`.
- W2-V finalizes it as below.

```ts
export interface ViewTypeContribution<
  O extends z.ZodObject = z.ZodObject,
> extends ContributionBase {
  description: string;
  /**
   * Converts to JSON Schema; may have required fields (a board's groupBy), which NewViewDialog and
   * agents supply. Unlike panel options it needn't parse {}.
   */
  options: O;
  /** Offered only where it holds (UI only; writes check the options schema). */
  when?: ContributionWhen;
}
export interface ViewQuery {
  filter: FilterGroup;
  search: string;
  sorts: readonly SortItem[];
  timeZone: string;
}
export interface ViewHeaderProps {
  add?: { onClick: () => void; pending: boolean };
  count?: string | null;
}
export interface ViewTypeProps<O extends z.ZodObject = z.ZodObject> {
  attributes: readonly Attribute[];
  config: ViewConfig;
  /** The page header and the view switcher. */
  Header: ComponentType<ViewHeaderProps>;
  object: CrmObject;
  objects: ReadonlyMap<string, CrmObject>;
  onConfigChange: (change: (previous: ViewSharedConfig) => ViewSharedConfig) => void;
  onEditField: (attribute: Attribute | null) => void;
  onOptionsChange: (options: z.input<O>) => void;
  onSelectionChange: (recordIds: readonly string[]) => void;
  /** This type's options parsed; null when the stored ones no longer parse (e.g. their field is gone). */
  options: z.output<O> | null;
  /** [bb] Original: the table bound to these props, with a notice above it. */
  Original: ComponentType<{ notice?: ReactNode }>;
  query: ViewQuery;
  /** The host's toolbar row (search, filter, sort, notices, runs). Children go at its end. */
  Toolbar: ComponentType<{ children?: ReactNode }>;
  view: View;
}
export type ViewTypeAppBinding<O extends z.ZodObject = z.ZodObject> = ComponentBinding<
  ViewTypeProps<O>
>;
/** What the host renders every view type with: the props, options erased to JSON (definePluginApp's one cast). */
export type HostViewTypeProps = Omit<ViewTypeProps, "onOptionsChange" | "options"> & {
  onOptionsChange: (options: JsonObject) => void;
  options: JsonObject | null;
};
```

**`src/contributions/panels.ts`**

- W1-P writes it in full.
- W2-L owns later edits.

```ts
interface PanelBase<O extends z.ZodObject> extends ContributionBase {
  /** Placed by default at this order. Omitted: offered in "Add section", not placed (sorts at 100). */
  default?: { order: number };
  /** Must parse {} (a section is placed without options) and convert to JSON Schema. */
  options?: O;
}
/** A panel; `when` exists only on record-slot panels (no object elsewhere): a type error, not a load error. */
export type PanelContribution<O extends z.ZodObject = z.ZodObject> =
  | (PanelBase<O> & { slot: RecordSlotId; when?: ContributionWhen })
  | (PanelBase<O> & { slot: Exclude<SlotId, RecordSlotId>; when?: never });
export interface RecordSlotContext {
  attributes: readonly Attribute[];
  object: CrmObject;
  record: RecordRow;
  recordId: string;
  referenceLabels: ReferenceLabels;
  /** Runs a cell's action (an AI field); null when its type has none. */
  runCell: (attribute: Attribute) => (() => void) | null;
  /** Saves one field as the page does: optimistic, effects from mutation-effects.ts. */
  save: (attribute: Attribute, value: JsonValue, label?: string) => void;
}
/** A section may move only between additive slots of one surface, so a moved section's context type never changes. */
export interface SlotContexts {
  "home.main": Record<never, never>;
  "record.aside": RecordSlotContext;
  "record.tabs": RecordSlotContext;
  /** The dock closes itself through this (the host's side-panel store). */
  "shell.aside": { close: () => void };
  "shell.sidebar": Record<never, never>;
}
export interface PanelProps<S extends SlotId, O extends JsonObject = JsonObject> {
  context: SlotContexts[S];
  options: O;
}
export interface PanelOptionsFormProps<S extends SlotId, O extends JsonObject> {
  context: SlotContexts[S];
  onChange: (next: O) => void;
  options: O;
}
export type PanelAppBinding<S extends SlotId, O extends JsonObject> = ComponentBinding<
  PanelProps<S, O>
> & {
  /** The Configure sheet's form; without it the options' JSON Schema form renders. */
  readonly OptionsForm?: ComponentType<PanelOptionsFormProps<S, O>>;
};
/** What the host renders a panel with (the erased form): its slot's context, its options as parsed. */
export type HostPanelProps = { [S in SlotId]: PanelProps<S> }[SlotId];
export type HostPanelOptionsFormProps = {
  [S in SlotId]: PanelOptionsFormProps<S, JsonObject>;
}[SlotId];
```

**`src/contributions/data-source-kinds.ts`**

- W1-P writes it in full.
- The contribution itself is the contract's `DataSourceKindDeclaration`.

```ts
export interface ConnectionFormProps {
  onSaved: (saved: { created: boolean; dataSource: DataSource }) => void;
  /** The stored source to edit; null to connect a new one. */
  source: DataSource | null;
}
export interface ConnectionDetailsProps {
  source: DataSource;
}
export interface DataSourceKindAppBinding {
  ConnectionDetails: ComponentType<ConnectionDetailsProps>;
  ConnectionForm: ComponentType<ConnectionFormProps>;
  /** One line saying where the source is ("user@host:port/db"); null when the viewer can't see it. */
  summarize: (source: DataSource) => string | null;
}
```

**`src/contributions/templates.ts`**

- W1-P writes it.
- W2-V repoints `config` to `viewSharedConfigSchema`.
- The manifest declares what the plugin card shows; the server entry binds the body (O32), so sample rows never ship to a browser.

```ts
/** Declared in the (client-safe) manifest. */
export interface TemplateContribution {
  description: string;
  id: string;
  /** Its objects' slugs, in creation order. */ objects: readonly string[];
  title: string;
}
/** Bound by the server entry: `api.templates.bind(id, binding)`; its objects' slugs equal the declared list, in order. */
export interface TemplateServerBinding {
  objects: readonly TemplateObject[];
}
export interface TemplateObject {
  description: string;
  fields: readonly TemplateField[];
  icon: IconName;
  labelPlural: string;
  labelSingular: string;
  rows?: readonly TemplateRow[];
  /** Its slug: other objects' references and rows name it by this. */
  slug: string;
  /** Views besides the "All <plural>" table every object starts with. */
  views?: readonly TemplateView[];
}
export type TemplateField =
  | {
      config?: Pick<AttributeConfigInput, "currency" | "max" | "options">;
      description?: string;
      isLabel?: true;
      label: string;
      slug: string;
      type: Exclude<CoreAttributeType, "record_reference">;
    }
  | {
      description?: string;
      label: string;
      references: string;
      slug: string;
      type: "record_reference";
    };
export interface TemplateView {
  config?: z.input<typeof viewSharedConfigSchema>;
  name: string;
  options?: JsonObject;
  type: string;
}
export interface TemplateRow {
  /** Days from the day the workspace is made, by date field slug. */
  dates?: Readonly<Record<string, number>>;
  key?: string;
  /** By reference field slug: the `key` of a row of the object it points at. */
  refs?: Readonly<Record<string, string>>;
  values: Readonly<Record<string, JsonValue>>;
}
```

**`src/manifest.ts`** (W1-P) is rewritten. Deleted:

- `SettingBase`, `TextSetting` and `SettingDescriptor` (`:16-38`);
- `defaultEnabled` (`:52`);
- the select-default check (`:78-87`).

```ts
export interface SecretDescriptor { description?: string; env?: string; label: string }   // unchanged

export interface Contributes {
  dataSourceKinds?: readonly DataSourceKindDeclaration[];
  fieldTypes?: readonly FieldTypeContribution[];
  panels?: readonly PanelContribution[];
  templates?: readonly TemplateContribution[];
  viewTypes?: readonly ViewTypeContribution[];
}

type Secrets = Readonly<Record<string, SecretDescriptor>>;

export interface PluginManifest<
  S extends z.ZodObject = z.ZodObject,
  C extends Contributes = Contributes,
  K extends Secrets = Secrets,
> {
  category: PluginCategory;
  contributes: C;
  description: string;
  icon: IconName;
  id: string;
  name: string;
  /** Reports needs_configuration while the workspace's AI isn't ready. */
  requiresAi?: boolean;
  /** Needs at least one of these secrets (stored or env fallback); names only declared ones (typed). */
  requiresAnySecret?: readonly (keyof K & string)[];
  secrets: K;
  /** Workspace settings: every key defaulted or optional; `.meta({ title, description, examples })`. */
  settings: S;
  tier: PluginTier;
}

type ManifestInput<S extends z.ZodObject, C extends Contributes, K extends Secrets> =
  Omit<PluginManifest<S, C, K>, "contributes" | "secrets" | "settings">
  & { contributes?: C; secrets?: K; settings?: S };

/**
 * Declares a manifest, strictly [herdr] for what types can't say: throws PluginLoadError
 * invalid_manifest (an id's format, an empty when.attributeTypes) or duplicate_id (a local id twice
 * within a kind). Checks that need z.toJSONSchema run in the server registry, keeping this cheap in
 * the browser. Returns it shallowly frozen (never its zod schemas).
 */
export const definePluginManifest = <
  const S extends z.ZodObject = z.ZodObject<Record<never, never>>,
  const C extends Contributes = Record<never, never>,
  const K extends Secrets = Record<never, never>,
>(manifest: ManifestInput<S, C, K>): PluginManifest<S, C, K>;

type Declared<M, K extends ContributionKind> =
  M extends { contributes: infer C } ? (C extends { readonly [P in K]?: readonly (infer E)[] } ? E : never) : never;
export type LocalIdsOf<M, K extends ContributionKind> = Declared<M, K> extends { id: infer I extends string } ? I : never;
export type FullIdOf<M extends PluginManifest, K extends ContributionKind> =
  M extends { tier: "core" } ? (K extends TypeKind ? LocalIdsOf<M, K> : `${M["id"]}/${LocalIdsOf<M, K>}`)
  : `${M["id"]}/${LocalIdsOf<M, K>}`;
export type ContributionOf<M, K extends ContributionKind, I extends string> = Extract<Declared<M, K>, { id: I }>;
export type OptionsSchemaOf<E> = E extends { options: infer O extends z.ZodObject } ? O : z.ZodObject<Record<never, never>>;
export type OptionsOf<E> = z.output<OptionsSchemaOf<E>>;
export type ConnectableKindIdsOf<M> = Extract<Declared<M, "dataSourceKinds">, { connect: object }>["id"];
export type SettingsOf<M extends PluginManifest> = z.output<M["settings"]>;
```

**`src/server.ts`** (W1-P)

```ts
export interface PluginContext<TSettings extends object = Readonly<Record<string, JsonValue>>> {
  // …members unchanged from server.ts today (records, kv, secrets, log, ai, signal, …)…
  /** The workspace's settings parsed with the manifest's schema (defaults applied; bad keys fall back). */
  settings: Readonly<TSettings>;
}

export interface PluginServerApi<M extends PluginManifest = PluginManifest> {
  actions: {
    register: <TInput extends z.ZodObject>(
      definition: ActionDefinition<TInput, SettingsOf<M>>,
    ) => void;
  };
  events: {
    on: <E extends PluginEventName>(
      event: E,
      handler: (args: {
        ctx: PluginContext<SettingsOf<M>>;
        event: PluginEventMap[E];
      }) => Promise<void>,
    ) => void;
  };
  fieldTypes: { bind: (id: LocalIdsOf<M, "fieldTypes">, binding: FieldTypeServerBinding) => void };
  instructions: {
    contribute: (
      fn: (args: { ctx: PluginContext<SettingsOf<M>> }) => Promise<string | null>,
    ) => void;
  };
  jobs: {
    register: <TInput extends z.ZodObject, TState extends z.ZodType<JsonValue>>(
      definition: JobDefinition<TInput, TState, SettingsOf<M>>,
    ) => void;
  };
  manifest: M;
  status: {
    check: (fn: (args: { ctx: PluginContext<SettingsOf<M>> }) => Promise<PluginReadiness>) => void;
  };
  templates: { bind: (id: LocalIdsOf<M, "templates">, binding: TemplateServerBinding) => void };
}

/** Erased form the registry stores. */
export interface PluginServerDefinition {
  readonly manifest: PluginManifest;
  readonly setup: (api: PluginServerApi) => void;
}

export const definePluginServer = <const M extends PluginManifest>(
  manifest: M,
  setup: (api: PluginServerApi<M>) => void,
): PluginServerDefinition => ({
  manifest,
  // SAFETY: the one erasure. The registry builds contexts whose settings were parsed with M's schema
  // and calls bind only with ids it checked against M's declarations.
  setup: (api) => setup(api as unknown as PluginServerApi<M>),
});
```

More `server.ts` changes:

- `ActionDefinition<TInput, TSettings>` and `JobDefinition<TInput, TState, TSettings>` gain a trailing `TSettings`, which defaults to the untyped map.
- Deleted: `FieldTypeDefinition` (`:162-178`) and `api.fieldTypes.register` (`:341-346`).
- If `typescript/no-unsafe-type-assertion` flags the cast, it takes a `-- reason` disable there only.

**`src/app.ts`** (W1-P). Deleted:

- `PluginAppDefinition.id`;
- `SettingsPanel` and `PluginSettingsPanelProps` (`:60-71`);
- `FieldTypeAppDefinition` (`:39-49`);
- the old `FieldCellProps`.

```ts
"use client";
type FieldTypeBindings<M> = [LocalIdsOf<M, "fieldTypes">] extends [never] ? { readonly fieldTypes?: never }
  : { readonly fieldTypes: { readonly [I in LocalIdsOf<M, "fieldTypes">]: FieldTypeAppBinding } };
type ViewTypeBindings<M> = [LocalIdsOf<M, "viewTypes">] extends [never] ? { readonly viewTypes?: never }
  : { readonly viewTypes: { readonly [I in LocalIdsOf<M, "viewTypes">]: ViewTypeAppBinding<OptionsSchemaOf<ContributionOf<M, "viewTypes", I>>> } };
type PanelBindingOf<D> = D extends { slot: infer S extends SlotId } ? PanelAppBinding<S, OptionsOf<D>> : never;
type PanelBindings<M> = [LocalIdsOf<M, "panels">] extends [never] ? { readonly panels?: never }
  : { readonly panels: { readonly [I in LocalIdsOf<M, "panels">]: PanelBindingOf<ContributionOf<M, "panels", I>> } };
type KindBindings<M> = [ConnectableKindIdsOf<M>] extends [never] ? { readonly dataSourceKinds?: never }
  : { readonly dataSourceKinds: { readonly [I in ConnectableKindIdsOf<M>]: DataSourceKindAppBinding } };

/** Declaring some of a kind requires every id; declaring none forbids the key; an extra id is an error. */
export type AppBindings<M extends PluginManifest> = FieldTypeBindings<M> & ViewTypeBindings<M> & PanelBindings<M> & KindBindings<M> & {
  /** By action id; actions without one get a form from their input schema. */
  readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
};

/**
 * Erased form the web registry stores, typed by what the host actually passes (HostPanelProps,
 * HostViewTypeProps), so render sites need no cast.
 */
export interface PluginAppDefinition {
  readonly bindings: {
    readonly actionForms?: Readonly<Record<string, ComponentType<ActionFormProps>>>;
    readonly dataSourceKinds?: Readonly<Record<string, DataSourceKindAppBinding>>;
    readonly fieldTypes?: Readonly<Record<string, FieldTypeAppBinding>>;
    readonly panels?: Readonly<Record<string, ComponentBinding<HostPanelProps> & {
      readonly OptionsForm?: ComponentType<HostPanelOptionsFormProps>;
    }>>;
    readonly viewTypes?: Readonly<Record<string, ComponentBinding<HostViewTypeProps>>>;
  };
  readonly manifest: PluginManifest;
}
/**
 * The one app-side erasure (SAFETY, worded as mutation-effects.ts:367-371): the host passes each
 * panel its own slot's context (a section moves only between slots sharing a context type) and
 * options parsed by that contribution's schema, and each view type options parsed by its own schema.
 * One `as` inside, with a `-- reason` disable if typescript/no-unsafe-type-assertion flags it.
 */
export const definePluginApp: <const M extends PluginManifest>(manifest: M, bindings: AppBindings<M>) => PluginAppDefinition;

/** What a mutation may say about itself (moved from apps/web/src/orpc/mutation-effects.ts:29-46). */
// oxlint-disable-next-line typescript/consistent-type-definitions -- TanStack's `Register` takes a meta type assignable to Record<string, unknown>, which an interface isn't
export type MutationMeta = {
  /** The caller shows the failure itself: no error toast. */
  errorToast?: false;
  /** Queries the caller already wrote the answer into: marked stale but not refetched when their family refreshes. */
  updated?: readonly QueryKey[];
};
declare module "@tanstack/react-query" {
  interface Register {
    mutationMeta: MutationMeta;
  }
}

// ─── host API: the only way plugin UI reaches the app ─────────────────────────────
/** The kind of page the viewer is on (not a layout surface: an object's records page has no layout). */
export type PageKind = "home" | "object" | "record";
/** Moved from apps/web/src/components/app/page-context.tsx:11-17. */
export interface PageContext {
  objectId: string | null;
  objectSlug: string | null;
  page: PageKind | null;
  recordId: string | null;
  /** Ids of the sections the page shows, in order. */
  sections: readonly string[];
  selectedRecordIds: readonly string[];
  viewId: string | null;
}
export const EMPTY_PAGE_CONTEXT: PageContext;
/** The page context the app's PageContextProvider publishes (apps/web/src/components/app/page-context.tsx). */
export const PageContextValue: Context<PageContext>;
export const usePageContext = (): PageContext => use(PageContextValue);

export interface FieldValueProps {
  attribute: Attribute;
  /** One line, clamped (cards, related rows). */
  compact?: boolean;
  context: FieldValueContext;
  meta: CellMeta | null;
  recordId: string;
  value: JsonValue | undefined;
}
export interface FieldInputProps extends FieldValueProps { onCommit: (value: JsonValue, label?: string) => void; onRun: (() => void) | null }
export interface RecordLinkProps { children: ReactNode; className?: string; object: Pick<CrmObject, "slug">; recordId: string }
export interface HostComponents {
  /** The record page's editable field: writable → the type's Editor; else FieldValue (locked). */
  FieldInput: ComponentType<FieldInputProps>;
  FieldValue: ComponentType<FieldValueProps>;
  /** Closes the mobile sidebar sheet when it navigates from inside it. */
  Link: ComponentType<{ children: ReactNode; className?: string; href: string }>;
  /** The sidebar's link: active state, and closes the mobile sheet (the sidebar's onNavigate). */
  NavLink: ComponentType<{ children: ReactNode; href: string; matchPrefix?: boolean }>;
  RecordLink: ComponentType<RecordLinkProps>;
  TimeAgo: ComponentType<{ className?: string; value: string }>;
}
export interface AgentCall { input: unknown; path: ProcedurePath }
/**
 * What the app gives plugin UI: only members fixed for the workspace (O31), so the value never
 * changes while a workspace's pages are open and no consumer re-renders because of it.
 */
export interface PluginHost {
  /** Applies finished agent calls' effects (mutation-effects.ts), leaving the workspace when one did. */
  applyAgentCalls: (calls: readonly AgentCall[]) => Promise<void>;
  components: HostComponents;
  /** Opens the app's "New object" dialog. */
  createObject: () => void;
  fields: {
    format: (attribute: Attribute, value: JsonValue | undefined, options?: { viewer?: boolean }) => string;
    /** A field type's label, icon and line behaviour; null for a type this build lacks. */
    type: (type: string) => { icon: IconName; label: string; multiline: boolean } | null;
  };
  navigate: (href: `/${string}`, options?: { replace?: boolean }) => void;
  /**
   * Reads (`queryOptions`) and writes (`mutationOptions()`, so mutation-effects.ts applies them).
   * `.call` only for a read that mustn't be cached (the copilot's token): boundaries.test.ts pins it.
   */
  orpc: RouterUtils<ContractClient<CallContext>>;
  /** mutation-effects.ts readsRefreshed on the host's query client. */
  readsRefreshed: (keys: readonly QueryKey[]) => Promise<void>;
  showError: (error: unknown) => void;
  /** The workspace's slug (the URL's), for hrefs and a raw call's context. */
  slug: string;
}
export const PluginHostContext = createContext<PluginHost | null>(null);
export const useHost = (): PluginHost => {
  const host = use(PluginHostContext);
  if (!host) {
    throw new Error("useHost() renders only inside the app's PluginHostProvider.");
  }
  return host;
};
/** The viewer's role, from workspace.get (suspends: the page prefetches it settled, so server and hydration agree). */
export const useWorkspaceRole: () => MemberRole;
/** Whether the viewer may call `path` (`mayCall` from @repo/contract/procedure-access); suspends like useWorkspaceRole. */
export const useMayCall: (path: ContractPath) => boolean;
/** For what renders outside a page's prefetch (the copilot) or only after a click: false until the role is known. */
export const useMayCallOnceKnown: (path: ContractPath) => boolean;
export const FieldInput = (props: FieldInputProps) => createElement(useHost().components.FieldInput, props);
export const FieldValue = (props: FieldValueProps) => createElement(useHost().components.FieldValue, props);
export const Link = (props: …) => createElement(useHost().components.Link, props);
export const NavLink = (props: …) => createElement(useHost().components.NavLink, props);
export const RecordLink = (props: RecordLinkProps) => createElement(useHost().components.RecordLink, props);
export const TimeAgo = (props: …) => createElement(useHost().components.TimeAgo, props);
```

The app uses the same hooks: `apps/web/src/hooks/use-may-call.ts` keeps only `useIsWorkspaceAdmin` (built on `useWorkspaceRole`), and its `useMayCall`/`useMayCallOnceKnown` callers (11 files) import the SDK's. `mutation-effects.ts` imports `MutationMeta` from here.

Every host member and hook has a shipped consumer:

| Member                | Consumers                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `applyAgentCalls`     | copilot                                                                                                       |
| `createObject`        | core-nav, Cmd-K                                                                                               |
| `fields.format`       | core-record (activity, related, title), core-home activity                                                    |
| `fields.type`         | core-record related and fields options form                                                                   |
| `navigate`            | copilot                                                                                                       |
| `orpc`                | all                                                                                                           |
| `readsRefreshed`      | copilot                                                                                                       |
| `showError`           | copilot, kanban                                                                                               |
| `slug`                | all                                                                                                           |
| `useMayCall`          | core-home (get-started), core-nav (New object), the app's pages (Customize, ObjectView's "Turn on", settings) |
| `useMayCallOnceKnown` | copilot, the app's Cmd-K                                                                                      |
| `usePageContext`      | copilot                                                                                                       |
| `FieldInput`          | core-record                                                                                                   |
| `FieldValue`          | kanban, core-record, ai-enrich evidence                                                                       |
| `Link`, `TimeAgo`     | core-record, core-home, copilot                                                                               |
| `NavLink`             | core-nav                                                                                                      |
| `RecordLink`          | core-fields, kanban, core-record                                                                              |

**`src/testing.ts`** (W1-P):

- `makePluginContext<S extends object = Record<string, never>>(overrides: Partial<PluginContext<S>> & (keyof S extends never ? object : { settings: S }))`.
- `fakeHost(overrides?: Partial<PluginHost>): PluginHost`, for plugin component tests (`renderToString` inside `<PluginHostContext value={fakeHost(…)}>`). Its default `orpc` is a `Proxy` that throws "fakeHost: pass orpc to read or write", so the SDK gains no runtime dependency on `@orpc/client`; a test that reads passes its own utils. Default components render their children or a plain text value.
- W1-D renames `pgType` (`:29`) to `sourceType` (a shared hunk, §9).

### 2.5 `@repo/bundled-plugins` (W1-P)

`package.json`:

- exports `./manifests`, `./server`, `./app` and `./core/*` (the manifest-only core plugins, O12);
- depends on every `@repo/plugin-*`, `@repo/plugin-sdk` and `@repo/contract`;
- test script: `node --import tsx --test 'src/**/*.test.ts'`.

```ts
// src/core/core-views.ts — `export const manifest = definePluginManifest({ … id: "core-views", tier: "core" … })`
// src/core/managed-source.ts — the same shape, id "managed-source"

// src/manifests.ts — client-safe
/** Every first-party plugin in display order (core first). The one list. */
export const BUNDLED_MANIFESTS = [
  coreFields,
  coreViews,
  coreRecord,
  coreHome,
  coreNav,
  managedSource,
  postgresSource,
  crmStarter,
  kanban,
  copilot,
  aiEnrich,
  webSearch,
  copilotInstructions,
] as const;
export type BundledManifest = (typeof BUNDLED_MANIFESTS)[number];
export type BundledId = BundledManifest["id"];
/** Plugins whose app half lives in apps/web: the table is the host's own grid and every view type's Original (O12). Pinned by test. */
export const IN_APP_PLUGIN_IDS = ["core-views"] as const satisfies readonly BundledId[];
export type InAppPluginId = (typeof IN_APP_PLUGIN_IDS)[number];

// src/server.ts
export const BUNDLED_SERVERS = {
  "ai-enrich": aiEnrichServer,
  "copilot-instructions": copilotInstructionsServer,
  "core-fields": coreFieldsServer,
  "crm-starter": crmStarterServer,
  "web-search": webSearchServer,
  copilot: null,
  "core-home": null,
  "core-nav": null,
  "core-record": null,
  "core-views": null,
  kanban: null,
  "managed-source": null,
  "postgres-source": null,
} as const satisfies Record<BundledId, PluginServerDefinition | null>;

// src/app.ts
export const BUNDLED_APPS = {
  "ai-enrich": aiEnrichApp,
  copilot: copilotApp,
  "core-fields": coreFieldsApp,
  "core-home": coreHomeApp,
  "core-nav": coreNavApp,
  "core-record": coreRecordApp,
  kanban: kanbanApp,
  "postgres-source": postgresSourceApp,
  "web-search": webSearchApp,
  "copilot-instructions": null,
  "crm-starter": null,
  "managed-source": null,
} as const satisfies Record<Exclude<BundledId, InAppPluginId>, PluginAppDefinition | null>;
```

W1-P lists every plugin from the start, with `null` where an entry lands later; each map entry sits on its own line, so each later cluster changes only its own line. A package's `./app` or `./server` export appears in the same cluster that turns its `null` into an entry.

| Plugin               | Tier    | Category | Name               | Icon              | Where / entries                                                      | Contributes (final)                                                                            |
| -------------------- | ------- | -------- | ------------------ | ----------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| core-fields          | core    | data     | Field types        | `shapes`          | package: manifest, server, app                                       | 15 field types                                                                                 |
| core-views           | core    | views    | Table view         | `table`           | `bundled-plugins/src/core/core-views.ts` (app binding in `apps/web`) | view type `table`                                                                              |
| core-record          | core    | views    | Record page        | `file-text`       | package: manifest, app                                               | panels `fields` (record.aside, 10), `related` (record.aside, 20), `activity` (record.tabs, 10) |
| core-home            | core    | views    | Home               | `house`           | package: manifest, app                                               | panels `objects` (10), `get-started` (20), `activity` (30) in home.main                        |
| core-nav             | core    | views    | Sidebar            | `panel-left`      | package: manifest, app                                               | panels `home` (10), `objects` (20), `settings` (30) in shell.sidebar                           |
| managed-source       | core    | data     | Workspace database | `database`        | `bundled-plugins/src/core/managed-source.ts`                         | kind `managed`                                                                                 |
| postgres-source      | core    | data     | PostgreSQL         | `database`        | package: manifest, app                                               | kind `postgres`                                                                                |
| crm-starter          | core    | data     | Starter objects    | `layout-template` | package: manifest, server                                            | template `sales` (declared; body bound on the server)                                          |
| kanban               | default | views    | Board views        | `square-kanban`   | package: manifest, app                                               | view type `board` (when select)                                                                |
| copilot              | default | agents   | Copilot            | `sparkles`        | package: manifest, app (`requiresAi`)                                | panel `dock` (shell.aside, 10)                                                                 |
| ai-enrich            | default | ai       | AI fields          | `sparkles`        | package: manifest, server, app                                       | field type `ai`; panel `evidence` (record.tabs, offered, when `ai-enrich/ai`)                  |
| web-search           | default | data     | (as today)         | (as today)        | package: manifest, server, app                                       | actions, action forms                                                                          |
| copilot-instructions | default | agents   | (as today)         | (as today)        | package: manifest, server                                            | settings, instructions                                                                         |

Every plugin package has `./manifest` in its exports, plus `./server` and `./app` when its entry exists. The three existing plugins gain `./manifest`. `copilot-instructions` drops `./app` (`src/app.tsx` is deleted).

### 2.6 Service registries (`packages/service/src`)

**`plugins/registry.ts`** (W1-P) is rewritten as an immutable registry built by a pure function.

```ts
interface RegisteredContributionBase { id: string; localId: string; pluginId: string; pluginName: string; rank: number; tier: PluginTier }
export interface RegisteredPanel extends RegisteredContributionBase {
  declaration: PanelContribution; optionsSchema: JsonObject | null; attributeRefs: ReadonlyMap<string, AttributeRefField>;
}
export interface LoadedPlugin {
  actions: ReadonlyMap<string, RegisteredAction>;   // RegisteredAction unchanged (:45-67)
  instructions: readonly ((args: { ctx: PluginContext }) => Promise<string | null>)[];
  jobs: ReadonlyMap<string, RegisteredJob>;         // unchanged (:69-94)
  manifest: PluginManifest;
  rank: number;
  statusChecks: readonly ((args: { ctx: PluginContext }) => Promise<PluginReadiness>)[];
}
export interface PluginRegistry {
  eventHandlers: Readonly<PluginEventHandlers>;
  /** Every field type by full id, core (core-fields) and plugin alike. */
  fieldTypes: ReadonlyMap<string, RegisteredFieldType>;
  panels: ReadonlyMap<string, RegisteredPanel>;
  plugins: ReadonlyMap<string, LoadedPlugin>;        // bundled order
  templates: readonly RegisteredTemplate[];          // bundled order
  viewTypes: ReadonlyMap<string, RegisteredViewType>;
}
/**
 * Pure: runs each setup once, validates (PluginLoadError), freezes shallowly. No global state.
 * `servers` names each manifest's server entry or null, so the order and the manifest identity
 * check both have their source.
 */
export const createPluginRegistry: (
  manifests: readonly PluginManifest[],
  servers: Readonly<Record<string, PluginServerDefinition | null>>,
) => PluginRegistry;
/** The app's registry, built on first use from @repo/bundled-plugins. */
export const getPluginRegistry: () => PluginRegistry;
export const registryOf = (options: { registry?: PluginRegistry }) => options.registry ?? getPluginRegistry();
/**
 * The registered field type of a stored `attribute.type`, or null. Replaces resolveFieldType
 * (:303-306) and crm/field-types.ts getRegisteredFieldType (:80). Named so it doesn't clash with
 * the local `fieldTypeOf` helpers in records.ts:199 and managed-objects.ts:240, which W1-P renames
 * to `definitionOf` (records) and inlines (managed-objects).
 */
export const registeredFieldType = (type: string, registry = getPluginRegistry()) => registry.fieldTypes.get(type) ?? null;
```

The registry keeps no data-source-kind map [R1]: the kinds' declarations are the contract's, the server map is `DATA_SOURCE_KIND_SERVERS` (closed by `satisfies`), and `plugin-info.ts` reads `manifest.contributes.dataSourceKinds` for the plugin card. `getPlugin` (`:300`) goes too: `installation-store.ts:42` reads `getPluginRegistry().plugins.get(id)`, and `attributes.ts:63` reads the registered field type's `pluginName`.

`createPluginRegistry` checks, in this order:

1. Plugin ids are unique, and every manifest has a `servers` entry.
2. A server entry's `manifest` is the same object as the manifest it is listed under (`invalid_manifest`).
3. Settings parse `{}` and `z.toJSONSchema(settings, { io: "input" })` succeeds (`bad_settings_schema`; zod's default `unrepresentable` already throws). Panel options parse `{}` and convert; view-type options convert (they may require fields); both obey the `attributeRef` placement rules (`bad_options_schema`). The JSON Schemas are cached on the registered entries.
4. Full ids (`contributionId`) are unique per kind across plugins (`duplicate_id`).
5. `core_only`: a non-core plugin may not declare column `storage`.
6. `setup` runs against a collecting API:
   - `fieldTypes.bind` and `templates.bind` must name a declared id that isn't bound yet (`undeclared_binding`, `duplicate_id`);
   - action and job ids are unique within their plugin.
7. After all setups:
   - every declared field type and template is bound (`unbound_contribution`);
   - every `cellAction` names an action of its plugin (`unknown_action`);
   - every `when.attributeTypes` and every `attributeRef` type names a registered field type (`unknown_field_type`);
   - templates pass `validateTemplate` (`bad_template`, W3-T), including bound slugs equal to declared ones.
8. The result is shallowly frozen: arrays with `Object.freeze`, maps behind `ReadonlyMap`; zod instances are never frozen.

**`crm/field-types.ts`** (W1-P builds the registered form; W2-F moves the core definitions out)

```ts
export interface RegisteredFieldType {
  blankIsValue: boolean;
  cellAction: string | null;
  columnOnly: boolean;
  config: z.ZodType<AttributeConfig>;
  /** Its plugin is core: always available. */
  core: boolean;
  description: string;
  filterVariant: FilterVariant;
  icon: string;
  label: string;
  managedColumn: ManagedDdlType | null;
  offered: boolean;
  /** plugins_list's config JSON Schema source. */
  pluginConfig: z.ZodObject | null;
  pluginId: string;
  sortable: boolean;
  type: string;                               // full id
  value: (config: AttributeConfig) => z.ZodType<JsonValue>;
}
export const toRegisteredFieldType: (plugin: { id: string; tier: PluginTier }, declaration: FieldTypeContribution,
  binding: FieldTypeServerBinding) => RegisteredFieldType;
export const parseAttributeConfig: (definition: RegisteredFieldType, config: ConfigValue) => AttributeConfig;
/** Keeps :320-349; TEXT_TYPES (:313) becomes definition.blankIsValue. */
export const parseFieldValue: (definition: RegisteredFieldType, target: ValueTarget, value: JsonValue) => JsonValue;
```

**`crm/view-types.ts`** (created by W1-P with the type and `toRegisteredViewType`; W2-V adds `describeViewType`)

```ts
export interface RegisteredViewType extends RegisteredContributionBase, ViewTypeSpec {
  declaration: ViewTypeContribution; optionsSchema: JsonObject; when: ContributionWhen | null;
}
export const toRegisteredViewType: (plugin: LoadedPlugin, declaration: ViewTypeContribution) => RegisteredViewType;
export const describeViewType: (viewType: RegisteredViewType) => DescribedViewType;   // W2-V
```

**`crm/templates.ts`** (created by W1-P with the type; W3-T adds `validateTemplate` and calls it from the registry)

```ts
export interface RegisteredTemplate extends RegisteredContributionBase { declaration: TemplateContribution; objects: readonly TemplateObject[] }
export const validateTemplate: (template: RegisteredTemplate,
  registry: Pick<PluginRegistry, "fieldTypes" | "viewTypes">) => void;   // throws PluginLoadError("bad_template")
```

`RegisteredContributionBase` is exported from `plugins/registry.ts`.

**`plugins/installation-store.ts`** (W1-P) fixes `lockInstallation` writing `enabled = defaultEnabled` (`:70`).

```ts
export interface InstallationState { /** Null: follows the tier (never written for core). */ enabled: boolean | null; secrets: string | null; settings: JsonObject }
export const isEnabled = (manifest: PluginManifest, installation: InstallationState) => manifest.tier === "core" || (installation.enabled ?? true);
export const followsDefault = (manifest: PluginManifest, installation: InstallationState) => manifest.tier === "core" || installation.enabled === null;
export const loadInstallation: (organizationId: string, pluginId: string) => Promise<InstallationState>;
export const loadInstallations: (organizationId: string) => Promise<(pluginId: string) => InstallationState>;
/** On = enabled (core always; readiness ignored): what layouts, views and actions-availability read. */
export const enabledPluginIds: (organizationId: string, registry?: PluginRegistry) => Promise<ReadonlySet<string>>;
export const lockInstallation: (tx: DbExecutor, organizationId: string, pluginId: string) => Promise<InstallationState>; // inserts {org, plugin}: enabled NULL
export const saveInstallation: (tx: DbExecutor, organizationId: string, pluginId: string, state: InstallationState) => Promise<void>;
export const isPluginEnabled: (organizationId: string, pluginId: string, registry?: PluginRegistry) => Promise<boolean>;
```

Other `plugins/*` modules (W1-P):

- **`plugin-settings.ts`**:
  - `effectiveSettings(manifest, stored)` parses key by key and falls back to each key's default, warning once per process and key [herdr].
  - `settingsJsonSchema(schema)` is cached.
  - `applySettingsUpdate(manifest, stored, update)`:
    - a declared key must parse, else BAD_REQUEST naming the key's `.meta` title;
    - `null` resets a key;
    - an undeclared key is BAD_REQUEST;
    - only declared keys are kept.
- **`readiness.ts`**: unchanged logic (`:31-61`), using `../deadline`. `PluginReadinessState` is `{ ready: true } | { message; ready: false }`.
- **`runtime.ts`**:
  - `:290-303`: refuses core and stores a boolean;
  - `:197,239,373`: use `isEnabled`.
- **`context.ts:196`**: `settings: effectiveSettings(manifest, installation.settings)`.
- **`plugin-info.ts:72-94`** builds:
  - `state` / `stateMessage` (a plugin that is off gets no readiness check);
  - `followsDefault` and `tier`;
  - `settings { schema, values }`;
  - `contributions`, from the registry's typed maps (field types from `registry.fieldTypes` filtered by `pluginId`) and, for data-source kinds and templates, `manifest.contributes`.
- **`events.ts` / `event-dispatch.ts`** (O16):
  - `emitWorkspaceEvent` awaits a memoized `import("./event-dispatch")` and calls `dispatchWorkspaceEvent(event)` directly, along with the observers.
  - `onWorkspaceEvent(observer)` returns the unsubscribe function.
  - `dispatchWorkspaceEvent(event, options?: EngineOptions)` resolves the registry for each event.
  - Deleted: `startPluginEventDispatch`, `stopDefault` (`event-dispatch.ts:119-136`), and the registry captured at subscribe time (`:128`).
  - The two `no-use-before-define` disables in `engine.ts:172,243` stay; they cover real mutual recursion.
- **`deadline.ts`** (W2-D) is one module that replaces `plugins/deadline.ts` and `datasource/postgres/deadline.ts`.

  ```ts
  export class DeadlineError extends Error { override name = "DeadlineError"; }
  export interface DeadlineOptions { error?: () => Error; graceMs?: number; message?: string; onExpire?: () => void }
  export const withDeadline: <T>(work: Promise<T>, deadline: AbortSignal | number, options?: DeadlineOptions) => Promise<T>;
  ```

  Call sites:
  - `bookkeeping.ts:353` → `{ error: () => timedOut(…), onExpire: onTimeout }`;
  - `outcome.ts:114` and `transaction.ts:387` → `{ error: timeoutError, onExpire }`;
  - `engine.ts:338,384`, `runtime.ts:276,382`, `readiness.ts:51` and `event-dispatch.ts:108` keep their arguments.

### 2.7 Web registry, host, boundary, icon

**`apps/web/src/plugins/registry.ts`** (W1-P)

```ts
const IN_APP_APPS = { "core-views": coreViewsApp } satisfies Record<InAppPluginId, PluginAppDefinition>;
export const PLUGIN_APPS = { ...BUNDLED_APPS, ...IN_APP_APPS } satisfies Record<BundledId, PluginAppDefinition | null>;

export interface ClientFieldType { binding: FieldTypeAppBinding; core: boolean; declaration: FieldTypeContribution; pluginId: string; type: string }
export interface ClientViewType { Component: ComponentType<HostViewTypeProps>; core: boolean;
  declaration: ViewTypeContribution; pluginId: string; spec: ViewTypeSpec; type: string }
export interface ClientPanel { Component: ComponentType<HostPanelProps>; declaration: PanelContribution;
  OptionsForm: ComponentType<HostPanelOptionsFormProps> | null; id: string; pluginId: string; optionsSchema: z.ZodObject | null }
export interface AppRegistry {
  actionForm: (pluginId: string, actionId: string) => ComponentType<ActionFormProps> | null;
  dataSourceKind: (kind: ConnectableKindId) => DataSourceKindAppBinding;   // every connectable kind is bound (registry test)
  fieldType: (type: string) => ClientFieldType | null;
  fieldTypes: readonly ClientFieldType[];      // bundled order (the field picker)
  panel: (id: string) => ClientPanel | null;
  viewType: (type: string) => ClientViewType | null;
  viewTypes: readonly ClientViewType[];
}
/**
 * Pure and total: indexes the bindings, making each `load` binding's React.lazy once per id (an
 * eager `Component` is used as is). It never throws: a module-scope throw would fail every page's
 * hydration. registry.test.ts holds the bindings to the manifests (the runtime twin of AppBindings).
 */
export const createAppRegistry: (manifests: readonly PluginManifest[], apps: Readonly<Record<string, PluginAppDefinition | null>>) => AppRegistry;
export const appRegistry = createAppRegistry(BUNDLED_MANIFESTS, PLUGIN_APPS);
```

**`apps/web/src/plugins/core-views.tsx`**: W1-P writes `definePluginApp(manifest, {})` (the core-views manifest declares nothing yet, so the exhaustive binding is empty; this is the correct binding of that manifest, not a placeholder). W2-V binds the table eagerly (O38):

```ts
import { manifest } from "@repo/bundled-plugins/core/core-views";
export const coreViewsApp = definePluginApp(manifest, {
  viewTypes: { table: { Component: TableView } },
});
```

`ObjectView` also imports `TableView` statically as every view type's `Original`.

**`apps/web/src/plugins/plugin-host-provider.tsx`** (W1-P):

- `PluginHostProvider` mounts in `[workspace]/layout.tsx`'s **signed-in** branch, inside `PageContextProvider` (itself inside `WorkspaceProvider`'s `QueryClientProvider`), around `AppShell`. The signed-out branch (`layout.tsx:31-33`) has no host: nothing there renders plugin UI (its pages send the viewer to sign in).
- It builds the stable `PluginHost` once per workspace (`useMemo` over the slug, the router and the query client):
  - `slug` from `useWorkspaceSlug`;
  - `navigate` from `useRouter`; `showError`; `readsRefreshed` bound to the query client;
  - `applyAgentCalls` (`apps/web/src/orpc/agent-calls.ts`, moved from `copilot-writes.ts:104-126`);
  - `createObject` from `CreateObjectProvider` (`apps/web/src/plugins/create-object-provider.tsx`, which owns `CreateObjectDialog`, lifted from `app-sidebar.tsx`, and mounts inside the host provider).
- Role, page context and the side panel are not host members (O31): the SDK's `useMayCall`/`useWorkspaceRole` read `workspace.get` through `host.orpc` where they render (under the page's `HydrateClient`); `usePageContext` reads the SDK's `PageContextValue`, which `components/app/page-context.tsx`'s provider supplies.
- `fields.format` and `fields.type` come from `appRegistry` bindings. In Wave 1 they come from today's `formatAttributeValue` and `typeLabelOf`; W2-F swaps the internals.
- The host components:
  - `FieldValue` and `FieldInput`: `components/fields/field-value.tsx` and `field-input.tsx`;
  - `Link`: `next/link`, calling the sidebar's navigate callback (`SidebarNavigate`, moved from `app-sidebar.tsx:34` to `components/app/sidebar-navigate.ts`) so the mobile sheet closes;
  - `NavLink`: `components/app/nav-link.tsx`, with `onNavigate` from the same `SidebarNavigate`;
  - `RecordLink`: `recordHref` plus `Link`;
  - `TimeAgo`: `components/app/time-ago.tsx`.

**`apps/web/src/plugins/contribution-boundary.tsx`** (W1-P) is bb's `PluginSlotBoundary`. It uses `react-error-boundary`, which W1-P adds to the pnpm catalog at an exact version (the newest release older than the repo's `minimumReleaseAge`; no `minimumReleaseAgeExclude` entry) and to `apps/web`'s dependencies. A class boundary would break `react/prefer-function-component`.

```tsx
export const ContributionBoundary = ({ children, fallback, id, title }: {
  children: ReactNode;
  /** Replaces the crash chip (the view frame renders the table here). */
  fallback?: (args: { error: Error; retry: () => void }) => ReactNode;
  id: string;
  title: string;
}) => /* ErrorBoundary resetKeys=[id], onError → console.error(`[plugins] ${id} failed`, error),
        fallbackRender → fallback ?? <ContributionCrashed title onRetry/>; inside <Suspense fallback={<Skeleton className="h-16"/>}> */;
/** role="status" chip: "{title} couldn't load · Retry". */
export const ContributionCrashed: ComponentType<{ onRetry: () => void; title: string }>;
/** Deploy skew: "{title} isn't available in this version. Reload to see it." */
export const UnknownContribution: ComponentType<{ title: string }>;
```

**`packages/ui/src/components/icon.tsx`** (W1-U) is a static map, as bb's core set (O22). `@repo/ui` imports only the `IconName` type from `@repo/contract/icon`.

```tsx
import type { LucideIcon, LucideProps } from "lucide-react";
import {
  ActivityIcon,
  AlignLeftIcon,
  /* … one import per ICON_NAMES entry … */ ZapIcon,
} from "lucide-react";
import type { IconName } from "@repo/contract/icon";

/** Every shipped icon: the compiler checks this against ICON_NAMES both ways (missing or extra keys). */
const ICONS = {
  activity: ActivityIcon,
  "align-left": AlignLeftIcon,
  /* … */ zap: ZapIcon,
} satisfies Record<IconName, LucideIcon>;
const LOOKUP: Readonly<Record<string, LucideIcon | undefined>> = ICONS;

/**
 * The component of a stored icon name (from the database, a plugin or an agent); an unknown name is
 * a box. One stable component per name, so the datagrid's column and filter APIs (which take a
 * component type: data-grid-types.ts:55,99) never remount.
 */
export const iconComponent = (name: string | null | undefined): LucideIcon =>
  (name ? LOOKUP[name] : undefined) ?? BoxIcon;
/** Renders an icon by name, on the server and the client alike; `aria-hidden` unless labelled. */
export const Icon = ({ name, ...props }: LucideProps & { name: string | null | undefined }) =>
  createElement(iconComponent(name), { "aria-hidden": true, ...props });
```

It replaces `apps/web/src/components/app/app-icon.tsx` in all 20 of its users (W1-U, and the W1 fixup for the five files W1-P and W1-D own). `grid-fields.ts:31,42` and `record-columns.tsx:119` pass `iconComponent(…)` where they passed `getAppIcon(…)`. The object icon picker (`components/objects/icon-picker.tsx`) offers `OBJECT_ICON_NAMES` from the contract.

### 2.8 Lint boundary (`oxlint.config.ts`)

W1-P adds the plugin boundary. It is one `overrides` entry for `plugins/**`, placed before any broader override:

```ts
{ files: ["plugins/**"], rules: { "no-restricted-imports": ["error", {
  paths: [{ name: "@orpc/client", importNames: ["createORPCClient"], message: "Use useHost().orpc queries and .mutationOptions(), so mutation-effects.ts applies." }],
  patterns: [
    { group: ["@repo/service", "@repo/service/*", "@repo/db", "@repo/db/*"], message: "Plugins reach the app only through PluginContext (@repo/plugin-sdk/server)." },
    { group: ["@repo/bundled-plugins", "@repo/bundled-plugins/*", "@repo/plugin-*", "!@repo/plugin-sdk", "!@repo/plugin-sdk/*"], message: "A plugin imports no other plugin and not the composition root." },
    { group: ["@/*"], message: "Plugin UI uses the host API (useHost, FieldValue, RecordLink…) from @repo/plugin-sdk/app." },
    { group: ["@orpc/client/*"], message: "Use useHost().orpc." },
    { group: ["next", "next/*"], message: "Use host components (Link, RecordLink) and useHost().navigate." },
  ] }] } },
```

`ORPCError` stays importable (the copilot checks error codes). The lint can't tell a read's `.call` from a write's, so `bundled-plugins/src/boundaries.test.ts` scans plugin sources: `.call(` appears only on `orpc.agent.token` (a pinned list). Every other read goes through `queryOptions`, and every write through `mutationOptions()`.

W1-D adds the kinds fence: `packages/service/src/datasource/kinds/**` may not import `node:net`, `node:tls`, `node:dns`, `node:dns/promises`, `node:http`, `node:https`, `undici` or `postgres`.

If a preset already sets `no-restricted-imports` for these files, merge its patterns into the entry. Check this with a probe import in W1-P.

No `apps/web` override is needed: the in-app binding is one file reached only through the registry. That is [R1]; it departs from plugin-core §5.3.

---

## 3. DB schema delta (`packages/db/src/drizzle-schema.ts`; greenfield, pushed fresh)

There is no backfill and there are no upgrade notes. `pnpm -F db push:check` must leave a second push unchanged.

| Table                              | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Owner |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `plugin_installation` (`:411-427`) | `enabled boolean` becomes nullable with no default: NULL means "follow the tier", and core plugins never get a value. `id uuid` (`:416`) and `plugin_installation_org_plugin_idx` (`:425`) are dropped in favour of `primaryKey({ columns: [organizationId, pluginId] })`. Nothing reads `id`, and nothing references this table. `organizationId()` keeps the cascade.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | W1-P  |
| `data_source`                      | Adds `connection jsonb NOT NULL` (`$type<JsonObject>()`: the kind's settings without `kind`) and `secrets text` (an AES-256-GCM envelope of a JSON credentials map, bound to `dataSourceSecretAad`). Drops `host`, `port`, `database`, `username`, `ssl_mode`, `managed_schema` and `secret`. `secret_version` stays and is bumped on every connection change. The enum is `pgEnum("data_source_kind", DATA_SOURCE_KIND_IDS)`, with the same values. The three indexes (`:113-119`) stay unchanged, including the managed partial unique index.                                                                                                                                                                                                                                                                                                                      | W1-D  |
| `ssl_mode` enum (`:61`)            | Deleted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | W1-D  |
| `attribute` (`:197`)               | `pg_type` becomes `source_type` (`sourceType: text("source_type")`): "for column storage, the column's type as its source's kind spells it".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | W1-D  |
| `view` (`:386-409`)                | Adds `type text NOT NULL` with no default; every insert names it. Adds `owner_user_id text` (null means everyone sees it). Adds index `view_owner_idx (organization_id, owner_user_id)` and FK `view_owner_member_fk (organization_id, owner_user_id) → member(organization_id, user_id) ON DELETE CASCADE`. `config` now includes `options`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | W2-V  |
| `layout` (new)                     | `pgTable.withRLS`, like every table (`drizzle-schema-auth.ts:16`, `ARCHITECTURE.md:58`). Columns: `id uuid pk defaultRandom`, `organizationId()` (with its cascade), `surface layout_surface NOT NULL`, `object_id uuid` (null for shell and home), `user_id text` (null means the everyone layer), `doc jsonb NOT NULL` (`$type<LayoutDoc>()`), `revision integer NOT NULL`, `createdAt()`, `updatedAt()`. Constraints: unique `layout_target_key (organization_id, surface, object_id, user_id) NULLS NOT DISTINCT`; unique index `layout_org_id_idx (organization_id, id)`; index `layout_object_idx (organization_id, object_id)`; index `layout_member_idx (organization_id, user_id)`. FK `layout_object_fk (organization_id, object_id) → crm_object` cascades. FK `layout_member_fk (organization_id, user_id) → member(organization_id, user_id)` cascades. | W2-L  |
| `layout_revision` (new)            | `pgTable.withRLS`. Columns: `layout_id uuid NOT NULL`, `organizationId()` (with its cascade), `revision integer NOT NULL`, `doc jsonb NOT NULL`, `change jsonb NOT NULL` (`$type<LayoutChange>()`), `actor jsonb NOT NULL` (`$type<Actor>()`), `createdAt()`. Primary key `(layout_id, revision)`. Index `layout_revision_org_idx`. FK `layout_revision_layout_fk (organization_id, layout_id) → layout(organization_id, id)` cascades.                                                                                                                                                                                                                                                                                                                                                                                                                              | W2-L  |
| `layout_surface` enum (new)        | `pgEnum("layout_surface", LAYOUT_SURFACES)`, imported from `@repo/contract/plugin/slots`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | W2-L  |

`drizzle-schema-auth.ts:131` (`member_org_user_uidx`, which is hand-added) gets one comment from W2-L: "`layout_member_fk` and `view_owner_member_fk` reference this index: keep it when regenerating."

**Postgres version.** `NULLS NOT DISTINCT` needs PostgreSQL 15+ for dataembed's own database (O23). CI runs `postgres:17` (`.github/workflows/ci.yml:22`); W4-G states the minimum in `AGENTS.md` and `ARCHITECTURE.md`. Customer data sources are unaffected (no DDL of ours runs there).

**Risk.** `push:check` might not stay idempotent with `NULLS NOT DISTINCT` under drizzle-kit rc.4.

- **Mitigation.** W2-L's first task is a fresh push followed by `push:check`, with both new tables in it.
- **Fallback.** If the check loops, use four partial unique indexes (which also lift the version floor), the same idempotent pattern as `agent_thread_eve_session_idx`:
  - `(org, surface)` WHERE `object_id IS NULL AND user_id IS NULL`;
  - `(org, surface, user_id)` WHERE `object_id IS NULL AND user_id IS NOT NULL`;
  - `(org, surface, object_id)` WHERE `object_id IS NOT NULL AND user_id IS NULL`;
  - `(org, surface, object_id, user_id)` WHERE `object_id IS NOT NULL AND user_id IS NOT NULL`.
- The schema has no CHECK constraints. The service and the input refinements enforce that a layout targets an object exactly when its surface is `record`.

---

## 4. Contract delta

### 4.1 Procedures

| Procedure                                                                | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Access meta                                                                                     | Agent tool        | Cluster |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------- | ------- |
| `layouts.get`                                                            | **new**. Input `layoutTargetInput`, output `{ layout: Layout }`.                                                                                                                                                                                                                                                                                                                                                                                                                   | `{ callers: "agents", idempotent: true, kind: "read", role: "member", scope: "schema:read" }`   | `layouts_get`     | W2-L    |
| `layouts.history`                                                        | **new**. Input `layoutHistoryInput`, output `{ revisions: LayoutRevision[] }` (newest first, ≤ 50).                                                                                                                                                                                                                                                                                                                                                                                | `{ callers: "agents", idempotent: true, kind: "read", role: "member", scope: "schema:read" }`   | `layouts_history` | W2-L    |
| `layouts.update`                                                         | **new**. Input `updateLayoutInput` (ops include `reset`, O10), output `{ layout }`. A stale revision is CONFLICT `layout-changed`; a result equal to the stored document writes nothing. Description: "…hide, show, move, configure or reset sections; a reset is a new revision, so layouts_restore undoes it."                                                                                                                                                                   | `{ callers: "agents", idempotent: true, kind: "write", role: "member", scope: "schema:write" }` | `layouts_update`  | W2-L    |
| `layouts.restore`                                                        | **new**. Input `restoreLayoutInput`, output `{ layout }`. A pruned version is NOT_FOUND: "Version n of this layout isn't kept (the last 50 are)." It writes a new revision, so it is undoable and not destructive; under the revision check, repeating it is refused, as with `update`.                                                                                                                                                                                            | `{ callers: "agents", idempotent: true, kind: "write", role: "member", scope: "schema:write" }` | `layouts_restore` | W2-L    |
| `objects.reorder`                                                        | **new**. Input `reorderObjectsInput { objects: objectRef[] (1–500), every object }`, output `{ ok }`. Missing or extra objects are BAD_REQUEST `list-changed`.                                                                                                                                                                                                                                                                                                                     | `{ callers: "agents", idempotent: true, kind: "write", role: "member", scope: "schema:write" }` | `objects_reorder` | W2-L    |
| `views.reorder`                                                          | **new** (O33). Input `reorderViewsInput { object, views: viewRef[] (1–500), every view the caller sees }`, output `{ ok }`. Missing or extra views are BAD_REQUEST `list-changed`. Description: "Sets the order of an object's views (the tabs above its records), naming every view you see once; other members' personal views keep their places."                                                                                                                               | `{ callers: "agents", idempotent: true, kind: "write", role: "member", scope: "schema:write" }` | `views_reorder`   | W2-V    |
| `objects.list`                                                           | Description says "in the workspace's order (objects_reorder)" (`object-contract.ts:72`).                                                                                                                                                                                                                                                                                                                                                                                           | unchanged                                                                                       | yes               | W2-L    |
| `objects.get`                                                            | Views filtered to the caller, in `position` order. Each view is `{ id, name, type, typeState, personal, position, config }` with `config.options` (presented with slugs).                                                                                                                                                                                                                                                                                                          | unchanged                                                                                       | yes               | W2-V    |
| `views.create`                                                           | `createViewInput` (type, options, personal). Description: "Saves a view of an object's records: its type (table, the default, or a plugin's such as kanban/board, a board grouped by a select field: options { groupBy: \"stage\" }), columns, filter, sorts and row height, naming attributes by slug; personal: true keeps it to you. One call makes a board of Deals by stage. workspace_describe lists the view types and their options. records_list takes its id as viewId." | unchanged (agents · write · member · `schema:write`)                                            | yes               | W2-V    |
| `views.update`                                                           | `updateViewInput` (type switch, options merge, personal). Description: "Renames a view, changes part of its shared config (the parts given replace the stored ones), switches its type (each type keeps its options, so switching back restores them), merges options into its type's, or makes it personal or shared. objects_get shows a view's type, config and options."                                                                                                       | unchanged (+ idempotent)                                                                        | yes               | W2-V    |
| `views.delete`                                                           | "An object's last shared view can't be deleted."                                                                                                                                                                                                                                                                                                                                                                                                                                   | unchanged                                                                                       | yes               | W2-V    |
| `records.list`                                                           | `group` input. The description gains: "group lists one column of a board."                                                                                                                                                                                                                                                                                                                                                                                                         | unchanged                                                                                       | yes               | W2-V    |
| `workspace.describe`                                                     | Output gains `viewTypes` and `views[].type`/`personal`; "…and the view types views_create takes."                                                                                                                                                                                                                                                                                                                                                                                  | unchanged                                                                                       | yes               | W2-V    |
| `attributes.create`                                                      | Description only (`object-contract.ts:110`).                                                                                                                                                                                                                                                                                                                                                                                                                                       | unchanged                                                                                       | yes               | W1-P    |
| `attributes.reorder`                                                     | Refusal data becomes `listChangedData`.                                                                                                                                                                                                                                                                                                                                                                                                                                            | unchanged                                                                                       | yes               | W2-L    |
| `plugins.get` / `plugins.list`                                           | `PluginInfo` v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | unchanged (`browse`)                                                                            | yes               | W1-P    |
| `plugins.setEnabled`                                                     | Core plugin → BAD_REQUEST "_{name}_ is built in and always on." Stores a boolean.                                                                                                                                                                                                                                                                                                                                                                                                  | unchanged                                                                                       | yes               | W1-P    |
| `plugins.updateSettings`                                                 | Validated with zod: an undeclared key is BAD_REQUEST, `null` resets, and the message names the `.meta` title.                                                                                                                                                                                                                                                                                                                                                                      | unchanged                                                                                       | yes               | W1-P    |
| `dataSources.testConnection`                                             | `{ accessMode?, connection: ConnectionInput }` → neutral `TestConnectionResult`.                                                                                                                                                                                                                                                                                                                                                                                                   | unchanged                                                                                       | yes               | W1-D    |
| `dataSources.create`                                                     | `{ name, connection, accessMode?, schemas? }`.                                                                                                                                                                                                                                                                                                                                                                                                                                     | unchanged                                                                                       | yes               | W1-D    |
| `dataSources.updateConnection`                                           | `{ dataSource, connection, name?, accessMode?, schemas? }`.                                                                                                                                                                                                                                                                                                                                                                                                                        | unchanged                                                                                       | yes               | W1-D    |
| `dataSources.{get,list,update,delete,test,introspect,importTables,sync}` | DTO reshaped (`connection`, `secretsSet`). The test result is neutral.                                                                                                                                                                                                                                                                                                                                                                                                             | unchanged                                                                                       | yes               | W1-D    |
| `agent.token`, `agent.startThread`                                       | FORBIDDEN "The copilot is turned off in this workspace." while the `copilot` plugin is off (checked in `agent-router.ts` and again in `apps/web/agent/channels/eve.ts`).                                                                                                                                                                                                                                                                                                           | unchanged (people)                                                                              | excluded          | W3-C    |

**Counts.** New procedures: `layouts.{get,history,update,restore}`, `objects.reorder` (W2-L) and `views.reorder` (W2-V); there is no `layouts.reset` (O10).

- Procedures: 74 → **80**.
- Agent tools: 64 → **70** (`agent-tools/agent-surface.test.ts:153`; `excluded.size` at `:152` stays 10).
- Excluded operations: **10**, unchanged:
  - `agent.{deleteThread,listThreads,renameThread,startThread,token}`;
  - `workspace.{acceptInvitation,create,declineInvitation,invitation,list}`.
- MCP e2e key counts (`mcp-e2e.ts:190`, owner key, admin key, default key): `[64, 63, 22]` → **`[70, 69, 24]`**. The default key holds `schema:read` only, so it gains the two layout reads.
- Demoted-admin count (`mcp-leg.ts:545`, the member-role tools): 37 → **43**.
- Docs: `agents.mdx:102` reads "70 for an owner's key with every scope, 24 for a key with the default scopes, 42 for an app an admin connected with the standard scopes" (all six are member-role `schema:*` tools); `AGENTS.md:261,277` read 70.
- Each Wave-2 cluster pins its own branch's counts (W2-L: 69 / `[69, 68, 24]` / 42; W2-V: 65 / `[65, 64, 22]` / 38); the W2 integration fixup sets the totals above.

**`packages/service/src/workspace/access-table.json`** gains six rows, exactly the meta above (five from W2-L, `views.reorder` from W2-V). Its test prints them.

### 4.2 `apps/web/src/orpc/mutation-effects.ts`

- **W1-P** moves `MutationMeta` and its `Register` augmentation (`:29-46`) to `@repo/plugin-sdk/app` and imports the type from there.
- **W2-L** adds to `READ_PROCEDURES` (`:75`): `"layouts.get"`, `"layouts.history"`.
- **W2-L** adds:

  ```ts
  /** A layout change: that surface's layouts and history; the same after a refusal (it changed meanwhile). */
  const layoutReads = (surface: LayoutSurface): readonly Refresh[] => [
    orpc.layouts.get.key({ input: { surface } }), orpc.layouts.history.key({ input: { surface } }),
  ];
  /**
   * A layout write answers the target's fresh layout: it goes into the read of that target (the
   * page keys record layouts by the object's slug, which the answer names), and only the history
   * is read again. Without an answer (a copilot call) the layouts are refreshed instead.
   */
  const layoutWrite: Effects<{ surface: LayoutSurface }, { layout: Layout }> = {
    invalidate: ({ input }) => [orpc.layouts.history.key({ input: { surface: input.surface } })],
    refused: ({ input }) => layoutReads(input.surface),
    update: {
      reads: [orpc.layouts.get.key()],
      write: (queryClient, { output }) => {
        const { object, surface } = output.layout;
        queryClient.setQueriesData(
          { queryKey: orpc.layouts.get.key({ input: object === null ? { surface } : { object: object.slug, surface } }) },
          () => output,
        );
      },
    },
  };
  "layouts.restore": layoutWrite,
  "layouts.update":  layoutWrite,
  // One order for the sidebar, home and lists; refused (list-changed) when an object came or went.
  "objects.reorder": { invalidate: () => [orpc.objects.list.key(), orpc.objects.get.key()], refused: () => [orpc.objects.list.key()] },
  ```

- **W2-L** changes:
  - `"plugins.setEnabled"` (`:311`) invalidates `[...PLUGIN_READS, orpc.layouts.get.key(), orpc.objects.get.key()]`, because sections come and go and views' `typeState` follows the plugin;
  - `schemaReads` (`:173`) gains `orpc.layouts.get.key({ input: { surface: "record" } })`, because `when` facts and attribute references follow the attributes;
  - the `"objects.delete"` retire list (`:294`) gains `orpc.layouts.get.key({ input: { object: input.object, surface: "record" } })`. The record page reads its layout by the URL slug, the same ref `objects.get` is read and retired by (`object-settings.tsx:476-480`), so the retire matches;
  - `isRefusal` (`:393`) checks `listChangedData`.
- **W2-V** adds one entry and no others:

  ```ts
  // A view's place among the tabs; refused (list-changed) when a view came or went meanwhile.
  "views.reorder": { invalidate: () => [orpc.objects.get.key()], refused: () => [orpc.objects.get.key()] },
  ```

  - `views.create`, `views.update` and `views.delete` keep `:326-341`. The cache write of the returned view covers type switches and personal toggles.
  - Board moves and new cards are `records.update`/`records.create` (`recordWrite`). The board passes **every loaded column of the board** in `meta.updated`: it wrote the move into the two columns it touched, and a move changes no other column, so none of them refetches (they are marked stale and refresh on their next mount or focus).

- Every write goes through `.mutationOptions()`. Waiting for refetched reads uses `readsRefreshed` in `onSettled`, never `invalidateQueries`.
- The copilot applies the same table through `applyAgentCalls`.

### 4.3 Agent surfaces

- **`agent-tools/presenters.ts`**:
  - W2-L adds `presentLayout(layout, index)` for `layouts.get`, `layouts.update` and `layouts.restore`. It is compact: slots → `{ id, title, options (slugs), optionsFrom, hidden?, hiddenBy? }`, plus `offered`, `optionsSchemas`, `revisions { everyone, me }` and `diagnostics`.
  - `layouts.history`, `objects.reorder` (W2-L) and `views.reorder` (W2-V) pass through.
  - W2-V adds `presentView` (type, `typeState` unless `available`, personal, options as slugs, `url`), used by `objects.get`, `views.create` and `views.update`.
  - W1-D renames `presentColumn.sourceType`.
- **`mcp/instructions.ts`** (W2-L) gains one line: "The sidebar and side panel (surface shell), the home page and each object's record page are layouts of sections: layouts_get reads one, layouts_update hides, shows, moves, configures or resets sections for everyone or only your person (audience), and layouts_history / layouts_restore undo a change."
- **`apps/web/agent/instructions.md`** gains two bullets:
  - W3-C, pages: "Pages are layouts of sections. Page context names the page (`page`: home, object, record) and the sections it shows (`sections`). On a home or record page, to hide, show, move, configure or reset a section, read the layout with `layouts_get` (surface home, or record with the object), then call `layouts_update` with that layer's revision, for `me` unless the person asks for everyone. The sidebar is surface shell. `layouts_restore` undoes a change."
  - W2-V, at `:9`: "…saved views (a table, or a board grouped by a select field: kanban/board), in an order views_reorder sets…".
- **Plugin copy.** Plugin-specific text leaves the core descriptions. ai-enrich's note moves to its `instructions.contribute` (W1-P).

### 4.4 Service behaviour (what the procedures do)

**Layouts: `crm/layouts.ts` and `routers/layouts-router.ts` (W2-L).**

```ts
export const getLayout: (workspace: WorkspaceContext, input: LayoutTarget) => Promise<{ layout: Layout }>;
export const updateLayout: (workspace: WorkspaceContext, input: UpdateLayoutInput) => Promise<{ layout: Layout }>;
export const restoreLayout: (workspace: WorkspaceContext, input: RestoreLayoutInput) => Promise<{ layout: Layout }>;
export const listLayoutHistory: (workspace: WorkspaceContext, input: LayoutHistoryInput) => Promise<{ revisions: LayoutRevision[] }>;
```

- **Target.**
  - `record` takes `requireObjectRow` plus `loadAttributeRows` (`metadata.ts`).
  - A keyless object is BAD_REQUEST: "<Plural> has no record pages: it has no key."
  - The service re-checks that the surface and the object go together.
- **Contributions.**
  - Read `registry.panels` for `slotsOf(surface)`.
  - `state` comes from `enabledPluginIds(org)` and `whenHolds(declaration.when, whenFactsOf(attributes))`.
  - `optionsSchema` comes from the registry's cache.
- **Options parser.** `sanitizeAttributeRefs` (drops deleted attributes), then `schema.safeParse`. A failure returns `z.prettifyError`.
- **Layers.**
  - One select reads `user_id IS NULL OR user_id = $me`.
  - A missing row reads as `EMPTY_LAYOUT_DOC` at revision 0.
  - A stored document that fails `layoutDocSchema` reads as empty and logs `[layouts] unreadable layout <id>` once.
- **The `me` audience** needs `actingPersonId(workspace)`. Plugin and system callers get FORBIDDEN.
- **`updateLayout`** runs in one `db.transaction`:
  1. Read the layer row. If its revision isn't the input's, refuse with CONFLICT `layoutChanged`: "This layout changed since it was read: read it again with layouts_get and apply the change to it."
  2. In `configure` ops, `resolveAttributeRefs` turns slugs and labels into ids.
  3. `applyLayoutOps` (a `reset` op included). A failure is BAD_REQUEST with its index.
  4. A result deep-equal to the stored document (a reset of an uncustomized layer, a repeated op) writes nothing: return the layout as it is.
  5. Write: at revision 0, `insert(…revision: 1).onConflictDoNothing().returning`; otherwise `update(…revision + 1).where(revision = input.revision).returning`. No row back means CONFLICT.
  6. Insert the `layout_revision` row (`change { kind: "update", ops }`, `actor`).
  7. Delete revisions where `revision <= new - LAYOUT_HISTORY_KEPT`.
  8. Return a fresh `getLayout`.
- **`restoreLayout`** reads revision `to`. A missing one is NOT_FOUND. It writes that document with `change { kind: "restore", from: to }`, through the same revision check and steps 4–8.
- **DTOs.** `toLayout` and `toLayoutRevision` are explicit projections in `crm/dto.ts` style. An actor is reduced to `{ name, type }`. `Layout.object` carries the slug, which the web's cache write keys by.

**`objects.reorder`: `crm/objects.ts` (W2-L).**

- It mirrors `reorderAttributes` (`attributes.ts:285-325`): every object is named once, positions are written with a `CASE` update, and an unknown or missing object gets `listChanged(…)`.
- `crm/attributes.ts:285` switches to `listChanged`.

**`views.reorder`: `crm/views.ts` `reorderViews` (W2-V).**

- The same shape: every view the caller sees (shared, plus their own personal ones) is named once, by `resolveViewRow`; positions `0…n-1` are written with one `CASE` update; anything missing or extra is `listChanged(…)`.
- Other members' personal views keep their positions. Reads order by `position`, then `created_at`, so an interleaved personal view never displaces a shared one for anyone else.

**Views: `crm/views.ts` (W2-V).**

- **Visibility.** Every read (`loadViewRows`, `resolveViewRow`, `requireViewRow`) filters `owner_user_id IS NULL OR owner_user_id = workspace.userId`. Another member's personal view is NOT_FOUND. `crm/objects.ts:95-107,162` and `describe.ts` apply the same filter.
- **Create:**
  1. Resolve the type. An unknown type is BAD_REQUEST listing the types. A non-core type whose plugin is off is BAD_REQUEST: "Turn on the Board views plugin (Settings → Plugins) to make boards."
  2. Run `withAttributeIds` (`:42-68`) and sanitize the shared config.
  3. Resolve the options: `resolveAttributeRefs`, then `type.options.safeParse`. Store the result in `config.options[type]`. A missing `groupBy` lists the candidates: "A Board needs groupBy: one of Deals' select fields (stage)."
  4. `personal: true` sets `owner_user_id = workspace.userId`. A null `userId` is BAD_REQUEST.
- **Update:**
  - `nextType = input.type ?? stored.type`. A type change runs the same availability check as create.
  - Options are validated only when `options` is given or the type changes: merge `stored.config.options[nextType] ?? {}` with `input.options` (`mergeConfigPatch`), then resolve and parse.
  - Otherwise the stored entry is kept as is, so a board whose field was deleted can still be renamed.
  - `personal: true` makes the caller the owner. `false` is allowed only for the owner.
  - An object always keeps at least one shared view. Deleting it, or making it personal, is BAD_REQUEST.
- **Read.** `readViewConfig` parses, then `sanitizeViewConfig(…, { filterVariantOf, viewTypeOf: (t) => registry.viewTypes.get(t) })`. `typeState` is `unknown` when `registry.viewTypes` lacks the type, `plugin_off` when its plugin isn't in `enabledPluginIds(org)` (read once per request), else `available`.
- **Shared executor.** `insertViewFromInput(executor, { attributes, createdBy, object, organizationId, ownerUserId }, input)` is used by `createView` and the template executor. `insertDefaultView` (`:156-166`) sets `type: "table"`.

**`records.list` `group`: `crm/records.ts` `listRecords` (W2-V).**

1. The group attribute must have `filterVariant === "select"`. Otherwise BAD_REQUEST: "group takes a select field".
2. Build the condition:
   - `value: string` becomes `eq`, checked by `assertConditionAllowed`;
   - `null` becomes `notInArray(all option values)`, which includes NULLs, or `isEmpty` when the field has no options.
3. Compile the condition through the same column or overlay path as any filter condition (`:416-448`).
4. The filter becomes `{ join: "and", conditions: [viewFilter, groupCondition] }`, so `SourceFilter` nests (§6.2).
5. `pageAndCount` counts with the same filter.

**Field types.**

- Lookups (W1-P, so `resolveFieldType` and `getPlugin` can go in Wave 1): every caller reads `registeredFieldType` — `capabilities.ts:12,68`, `views.ts:25,36`, `records.ts:51,199-205` (its local helper becomes `definitionOf`), `attributes.ts:24,54,63` (the plugin's name from the registered type's `pluginName`), `managed-objects.ts:240-246` (the local helper inlined), `plugin-info.ts:16,55`; `installation-store.ts:42` reads `getPluginRegistry().plugins`.
- Semantics (W2-F):
  - `capabilities.ts:26,68`: `isSortable = isColumnAttribute(row) && definition.sortable`. An unknown type is not sortable and has a null filter variant.
  - `attributes.ts:53-87`: `assertPluginEnabled` skips core plugins. The check becomes `definition.columnOnly && !asColumn`, with the message unchanged.
- **Seams that stay** [views D8]:
  - The type-id checks in `import.ts`, `records.ts`, `objects.ts` and the presenters stay where they are: they encode record-service semantics (reference FKs, labels, related records, `REFERENCE_OPERATORS`, enum import).
  - The web replaces its type-id checks with `attribute.config.reference !== undefined`.

**Templates: `crm/bootstrap.ts` (W3-T).**

```ts
export interface AppliedTemplate { objects: ReadonlyMap<string, { attributes: AttributeRow[]; object: ObjectRow }>; template: RegisteredTemplate }
export interface BootstrappedWorkspace { source: DataSourceRow; templates: readonly AppliedTemplate[] }
/** In the workspace-creating tx: the managed source, then every bundled template's bound objects (createManagedObject,
 *  references to earlier objects) and views (insertViewFromInput). Reads `registry.templates[i].objects`, never the manifest. */
export const bootstrapWorkspace: (tx: DbTransaction, organizationId: string, options?: { registry?: PluginRegistry }) => Promise<BootstrappedWorkspace>;
/** After commit: rows through openSource(source).writer.insert(binding, rows, async () => null), in object order,
 *  refs resolved by row key, dates as today + n days. A failure is logged as today (:167-173). */
export const seedWorkspace: (bootstrapped: BootstrappedWorkspace) => Promise<void>;
```

- Callers keep their calls: `team.ts:342-364` and `testing/workspace-fixture.ts:81-83`.
- The template body lives in `plugins/crm-starter/src/sales.ts` and is bound in `src/server.ts` (`definePluginServer(manifest, (api) => api.templates.bind("sales", SALES))`); the manifest declares `{ id: "sales", title, description, objects: ["companies", "people", "deals"] }` (O32).
- Deleted: `option`, `COMPANY_ATTRIBUTES`, `DEAL_STAGES`, `companyReference` and `createDefaultObjects` (`bootstrap.ts:25-67,98-143`), and `crm/sample-data.ts`.

---

## 5. Web UI

### 5.1 Routes

No new routes. Every page stays under `apps/web/src/app/(app)/[workspace]` and gates itself with `requireMember`.

| Route                                            | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Cluster                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `[workspace]/layout.tsx`                         | W1-P: the signed-in branch wraps `AppShell` in `PluginHostProvider` and `CreateObjectProvider`, inside `PageContextProvider`. W3-H: adds `orpc.layouts.get.queryOptions({ input: { surface: "shell" } })` to the `prefetchSettled` set and the snapshot keys (`:34-37`), and passes the sidebar's `sections` slot (renamed from `objects`, `:46-52`). W3-C (after W3-H): passes `aside={<HydrateClient queries={snapshot}><ShellAside /></HydrateClient>}` to `AppShell`. | W1-P, W3-H, W3-C                         |
| `[workspace]/page.tsx` (home)                    | Prefetches `layouts.get { surface: "home" }` beside the settled `workspace.get` it already has (`:20-22`).                                                                                                                                                                                                                                                                                                                                                                | W3-H                                     |
| `[workspace]/objects/[slug]/page.tsx`            | Renders the view types; `workspace.get` stays settled (`:25`), and views carry `typeState`, so nothing else is prefetched.                                                                                                                                                                                                                                                                                                                                                | W2-V                                     |
| `[workspace]/objects/[slug]/[recordId]/page.tsx` | Prefetches, **in parallel with** `fetchOrMissing(objects.get)`, `layouts.get { object: slug, surface: "record" }` (keyed by the URL slug, like `objects.get`) and `prefetchSettled(workspace.get)` (the Customize button reads the role).                                                                                                                                                                                                                                 | W3-R                                     |
| `[workspace]/settings/plugins(/[id])`            | Plugin pages v2.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | W1-P                                     |
| `[workspace]/settings/data-sources(/[id])`       | Generic pages; the forms come from kind bindings.                                                                                                                                                                                                                                                                                                                                                                                                                         | W1-D (in place), W2-D (generic + plugin) |
| `[workspace]/settings/objects`                   | Move up / Move down (`objects.reorder`).                                                                                                                                                                                                                                                                                                                                                                                                                                  | W2-L                                     |

**Rule** (every cluster): a surface that renders `useMayCall` — `CustomizeButton` included — has `workspace.get` settled in its hydration scope. The sidebar's Customize button renders inside the layout's snapshot `HydrateClient`, which holds `workspace.get`.

### 5.2 Host chrome and providers

- **`[workspace]/layout.tsx`** mounts `PluginHostProvider` and `CreateObjectProvider` in the signed-in branch, inside `PageContextProvider` (W1-P, §2.7). `workspace-provider.tsx` is unchanged.
- **`app-shell.tsx`**
  - W2-K mounts `<CommandMenu />` and a `CommandMenuProvider` exposing `open()`.
  - W3-C adds `AppShellProps.aside: ReactNode` and replaces `<CopilotPanel />` (`:57`) with `{aside}`.
  - W3-C wraps the children in the shell `LayoutEditorProvider`, which holds only draft state.
- **`page-header.tsx`**: W3-C replaces `CopilotToggle` with `AsideToggle`.
- **`user-menu.tsx`**: W3-H adds a permanent "Settings" item (`settingsHref(slug, "workspace")`) (O36).
- **`page-context.tsx`** (W1-P):
  - the `PageContext` type, `EMPTY_PAGE_CONTEXT` and the `PageContextValue` context come from `@repo/plugin-sdk/app`; this module keeps `PageContextProvider` (which provides the SDK's context) and `useSetPageContext`, and its own `usePageContext` goes (callers read the SDK's);
  - `EMPTY_PAGE_CONTEXT` gains `page: null` and `sections: []`;
  - `useSetPageContext` handles `page` and `sections` (joined with NUL, like `selectedRecordIds`).
- **Pages.** `object-records.tsx:157` (by then `object-view.tsx`) sets `page: "object"`. The record and home pages set `page` and `sections` from the layout they show.

### 5.3 Layout runtime and edit mode (`apps/web/src/components/layout/*`, W2-L)

| File                          | Exports                                                                                                            | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slot.tsx`                    | `Slot`, `SlotTabs`                                                                                                 | `SLOT_FRAMES = { "home.main": "titled", "record.aside": "bare", "record.tabs": "tabs", "shell.aside": "bare", "shell.sidebar": "bare" } as const satisfies Record<SlotId, "bare" \| "tabs" \| "titled">`. `Slot<S extends Exclude<SlotId, "shell.aside">>({ context, slot })` renders shown sections, each as `ContributionBoundary` around `<panel.Component context={context} options={section.options} />` (no cast: `ClientPanel.Component` takes `HostPanelProps`), or `UnknownContribution` when the bundle lacks the id. In edit mode it renders a `Sortable` of `SectionFrame`s plus `AddSectionMenu`. `SlotTabs` are Base UI tabs from `@repo/ui/components/tabs`, one per shown section. `?tab=<id>` is kept in the URL with `history.replaceState`, like `selectView`. In edit mode the tabs become a sortable row of chips. |
| `draft.ts` (pure)             | `LayoutDraft`, `draftReducer`, `previewLayout`                                                                     | `LayoutDraft = { audience: Audience; configuring: string \| null; ops: LayoutOp[] }`. Actions: `start`, `op`, `undo`, `audience`, `configure`, `stop`. Ops don't depend on the layer, so switching audience keeps them and re-targets the draft. `previewLayout(layout, draft, parseOptions)` runs `applyLayoutOps` on `layers[draft.audience].doc`, then `resolveLayout` with `through: draft.audience`. It returns `{ ok, layout \| error }`.                                                                                                                                                                                                                                                                                                                                                                                         |
| `layout-editor.tsx`           | `LayoutEditorProvider`, `useLayoutEditor(target, parseOptions)`, `useSurfaceLayout(target)`, `LayoutEditorToolbar` | Reads the stored layout with `useSuspenseQuery(orpc.layouts.get.queryOptions({ input: target }))`, `target` naming a record page's object by its URL slug. The mutation is `orpc.layouts.update.mutationOptions({ meta: { errorToast: false }, onSuccess: stop })`: the effects write the answer into the cache before `onSuccess`, so the page goes from the preview straight to the saved layout. A CONFLICT keeps the draft, and the notice reads "This layout changed meanwhile: check it and save again." Reset menu items and "Reset this section" send a `reset` op through the same mutation.                                                                                                                                                                                                                                   |
| `section-frame.tsx`           | `SectionFrame`                                                                                                     | The edit frame: drag handle (`SortableItemHandle`), title, and badges (Hidden · Plugin off · Doesn't apply here · Set by Everyone/You, from `setBy`). Its menu holds Move up/down (left/right for tabs), Move to tabs/sidebar, Hide/Show, Configure…, and "Reset this section" when the current layer has an item or a pinned place for it (`layers[audience].doc`). The content renders `inert`.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `add-section-menu.tsx`        | `AddSectionMenu`                                                                                                   | "Add section" (or "Add tab") lists `offered` and hidden sections. A section whose plugin is off is disabled. If the viewer `useMayCallOnceKnown(["plugins","setEnabled"])` (the menu opens after a click), it links to `settingsHref(slug, "plugins/<pluginId>")`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `configure-section-sheet.tsx` | `ConfigureSectionSheet`                                                                                            | Shows the binding's `OptionsForm`, else `JsonSchemaForm` built from `optionsSchema` with `attributes`, and applies a `configure` op.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `layout-history-sheet.tsx`    | `LayoutHistorySheet`                                                                                               | `orpc.layouts.history`. Each row shows the actor, `TimeAgo` and `describeLayoutOp` lines (a restore reads "Restored version n"), plus Restore (`layouts.restore` with the current revision).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `customize-button.tsx`        | `CustomizeButton`                                                                                                  | `hidden md:inline-flex`. Shown when `useMayCall(["layouts","update"])` (§5.1's rule: `workspace.get` is settled wherever it renders).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `customized-chip.tsx`         | `CustomizedChip`                                                                                                   | "Customized for you · Reset" when `layers.me.customized`. Reset sends `layouts.update { audience: "me", revision, ops: [{ op: "reset" }] }`. Visible at every width.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `panel-options.ts`            | `panelOptionsParser(attributes)`                                                                                   | Parses with the bundled zod schema plus `sanitizeAttributeRefs`. Options for an id the bundle doesn't know pass through unparsed (deploy skew).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `shell-aside-store.ts`        | `useAsideOpen`, `setAsideOpen`, `toggleAside`, `DESKTOP_QUERY`                                                     | Moved from `components/copilot/copilot-store.ts`. Storage key `dataembed:aside-open`. Host chrome only: no plugin reads it (the dock closes through `SlotContexts["shell.aside"].close`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `shell-aside.tsx`             | `ShellAside`                                                                                                       | Reads the shell layout (`useSuspenseQuery`, prefetched in `[workspace]/layout.tsx`'s snapshot) and renders the `shell.aside` occupant inside `ContributionBoundary`, with `context={{ close: () => setAsideOpen(false) }}`: a desktop `<aside aria-label={title}>`, or a mobile `Sheet` (moved from `copilot-panel.tsx`). It owns ⌘J. With no occupant it renders nothing and ⌘J does nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `aside-toggle.tsx`            | `AsideToggle`                                                                                                      | Moved from `copilot-toggle.tsx`. It sits in each page's header, outside the layout's snapshot, so it reads the shell layout without suspending (`useQuery`), like `useMayCallOnceKnown`. It renders on the server and until hydrated as today's toggle does (`copilot-toggle.tsx:13-28`): a disabled icon button with a fixed `PanelRightIcon`, so the server and the first client render match. Once hydrated and the layout is known, its tooltip and `aria-label` name the occupant ("Copilot · ⌘J"); with no occupant it renders nothing.                                                                                                                                                                                                                                                                                           |

**Edit mode** behaves the same on all three surfaces.

- **Toolbar.**
  - It is sticky under the page header, with `role="toolbar"` and `aria-label="Customize <page>"`.
  - It holds "Apply to: Just me | Everyone" (`@repo/ui/components/toggle-group`), Undo, History, and a Reset menu ("Reset mine", "Reset for everyone").
  - Cancel; Save is disabled when there are no ops and shows `loading` while pending.
  - An `aria-live="polite"` region announces each op ("Related records hidden", "Activity moved to position 1 of 2").
- **Leaving edit mode.** Escape cancels; with ops pending, an `alertDialog` asks "Discard your changes?" first. Focus returns to the Customize button.
- **Layer note.** When Everyone is selected and the member layer is customized: "Your own changes to this page still apply to you · Reset mine".
- **Below `md`.** There is no Customize button. If the window narrows during an edit, the toolbar shows "Customize on a wider screen" with only Cancel, and frames render without controls.
- **Reordering.** Drag uses `Sortable` (`@dnd-kit`, with `KeyboardSensor`) [O11]. Every move also has a menu-button equivalent.

### 5.4 Surfaces

- **Record page** (`components/record/record-view.tsx`, W3-R).
  - It keeps the record query, the optimistic `records.update` (`:84-132`), delete, `usePluginRunner`, the header and `PluginSetupNotice`.
  - The fixed body (`:232-282`) becomes:

    ```tsx
    <LayoutEditorProvider editor={editor}>
      <PageHeader … actions={<>{notice}{deleteButton}<CustomizedChip /><CustomizeButton /></>} />
      <LayoutEditorToolbar />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside className="shrink-0 border-b p-4 lg:w-[400px] lg:overflow-y-auto lg:border-r lg:border-b-0">
          <RecordTitleCard object={object} title={title} />
          <Slot slot="record.aside" context={context} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col p-4 md:p-6 lg:overflow-y-auto">
          <Slot slot="record.tabs" context={context} />
        </div>
      </div>
    </LayoutEditorProvider>
    ```

  - `editor = useLayoutEditor({ object: slug, surface: "record" }, panelOptionsParser(attributes))`: the URL slug, as the page prefetches it and as `objects.delete` retires it.
  - `context: RecordSlotContext` is built from `save` (`:146`), `runner.runCell` and the row.
  - `useSetPageContext({ …, page: "record", sections: shownIds(editor.layout) })`.
  - Default (O7): the aside shows Fields then Related records; the tabs show Activity. Below `lg` the aside stacks above the tabs.
- **Home** (`components/home/home-view.tsx`, W3-H).
  - `PageHeader` gains `CustomizedChip` and `CustomizeButton`.
  - The name and counts block stays.
  - The three `Section`s (`:141-171`) become `<Slot slot="home.main" context={{}} />` inside `LayoutEditorProvider` (surface `home`).
  - Deleted: `RecentActivity`, `EVENT_VERBS`, `Section` and `objectSubtitle`.
- **Sidebar** (`components/app/app-sidebar.tsx`, W3-H).
  - Deleted: `ObjectLinks`, `ObjectLinksSkeleton` (`:62-96`) and the inline Home and Settings groups (`:126-169`). `SidebarNavigate` (`:34`) moves to `components/app/sidebar-navigate.ts` in W1-P (the host's `Link`/`NavLink` read it).
  - `<nav>` renders `<SidebarSections />`: the shell layout's `<Slot slot="shell.sidebar">`, read with `useSuspenseQuery` inside the layout's snapshot `HydrateClient` (W3-H adds the shell prefetch, §5.1), with a skeleton fallback.
  - The footer gets `CustomizeButton` ("Customize sidebar"), inside the same snapshot (it holds `workspace.get`).
  - In edit mode, a "Show side panel" `Switch` (O35): off hides every section of `shell.aside` (one `hide` op each); on shows the first by default order. It is absent when `shell.aside` has no candidate this workspace can show.
  - The `SidebarSlots.objects` slot prop is renamed `sections`.
- **Objects settings** (`components/objects/object-list.tsx`, W2-L, with `objects.reorder`).
  - Move up / Move down use `orpc.objects.reorder.mutationOptions()`, naming every listed object.
  - A `list-changed` refusal re-reads through the effects.

### 5.5 Command menu (Cmd-K, host chrome, W2-K)

- **Files.** `components/app/command-menu.tsx`, plus `command-items.ts`, which holds the pure `buildCommandGroups({ actions, mayRun, objects, results, settings, slug })`, with a test.
- **Opening.**
  - `Mod+K` toggles the menu from anywhere, through a keydown listener like `copilot-panel.tsx:27`. Cmd-J stays with the side panel.
  - The sidebar's "Search ⌘K" button (with `<Kbd>`) and the mobile header's search button open it.
- **Dialog.** `CommandDialog` from `@repo/ui/components/command`, with `title="Command menu"` and `description="Go to a page, find a record or run an action"`. It is full-screen below `sm`.
- **Groups**, in this order:
  1. **Records.** Shown while the deferred query isn't blank. `useQueries` runs `orpc.records.search.queryOptions({ input: { limit: 5, object: id, query } })` over at most 8 objects, in `objects.list` order, with `placeholderData: keepPreviousData`. Items go to `recordHref`.
  2. **Go to.** Home, each object (`Icon`), and each `SETTINGS_SECTIONS` entry (moved to `@repo/contract/workspace/workspace-paths`; `settings-nav.tsx` renders the same list).
  3. **Actions.** `orpc.plugins.listActions.queryOptions({ input: {} })`, enabled only while the menu is open and `useMayCallOnceKnown(["plugins", "runAction"])` holds. Selecting one closes the menu, then calls `useActionRunner(null).run(action, {})`.
  4. **Create.** "New object" when `useMayCallOnceKnown(["objects","create"])` (the menu renders only after a key press). It calls `useHost().createObject()`.
- **States.**
  - Nothing found: `CommandEmpty` reads "Nothing found".
  - A record search that fails hides its group.
  - A slow search shows cmdk's loading row.
- **Accessibility.** cmdk supplies the combobox and listbox roles. Focus returns to the trigger when the menu closes.

### 5.6 Views: frame, switcher, board (W2-V)

- **Frame.** `RecordsView` (`records-view.tsx:40-72`) picks the view (`?view=`, else the first by position) and renders `<ObjectView key={`${view.id}:${view.type}`} … />`.
- **`object-view.tsx`** owns:
  - `useViewDraft(view, schema.attributes)`, which now drafts a full `ViewConfig` and exposes `flush()` and `setOptions(type, value)`;
  - the search text;
  - `FieldEditorSheet` (`onEditField`);
  - the plugin runner dialog;
  - `useSetPageContext({ …, page: "object" })`;
  - the bound `Header` and `Toolbar`.

  It resolves the type from the server's `view.typeState` (O34) and the bundle's `appRegistry.viewType(view.type)`, so the server render and hydration agree:
  - `typeState === "plugin_off"`: `TableView` with "Board views are turned off, so this board shows as a table." Viewers who `useMayCall(["plugins","setEnabled"])` also get a "Turn on" link to `settingsHref(slug, "plugins/kanban")` (the page prefetches `workspace.get` settled).
  - `typeState === "unknown"`, or the bundle lacks the type (deploy skew): `TableView` with "This view's type (x) isn't available here, so it shows as a table."
  - Otherwise it renders `<ContributionBoundary id={type} title={title} fallback={({ error }) => <TableView … notice={`The board couldn't be shown (${error.message}); showing the table.`} />}><client.Component {...props} Original={(p) => <TableView {...props} notice={p.notice} />} /></ContributionBoundary>`, where `props: HostViewTypeProps` (no cast).
  - `TableView` is imported statically (O38): it is the default view and every type's `Original`.
  - A "Change to …" awaits `flush()` before `views.update({ type })`.

- **`table-view.tsx`** holds the body of `object-records.tsx:238-398`: the grid, the action bar and the column menus. It calls `useGridFields(attributes)` and `buildRecordColumns({ attributes, object, onEditField, workspace })`, the signatures W2-F leaves (§5.7).
- **`records-empty-state.tsx`** holds `RecordsEmptyState` (from `records-header.tsx:105-133`); `countLabel` moved to `@repo/contract/text` in W1-U.
- **`view-header.tsx`** holds the `PageHeader` content of `records-header.tsx:244-320` plus `add`. A second row holds `ViewSwitcher`.
- **`view-toolbar.tsx`** holds `SearchBox`, `DataGridFilterMenu` and `DataGridSortMenu`, then children, then `PluginSetupNotice` and `ActiveRuns`.
  - The table's children: `DataGridRowHeightMenu`, `DataGridViewMenu` and `DataGridRowCount`.
- **`view-switcher.tsx`** (from `view-tabs.tsx:89-217`):
  - Each tab shows its type's icon. A personal view also shows a `UserIcon` badge with the tooltip "Only you see this view".
  - The tabs are a horizontal `Sortable` (drag, with `KeyboardSensor`) for viewers who `useMayCall(["views","reorder"])`; a drop sends `views.reorder` with every tab in the new order (O33, O11).
  - The active tab's menu offers:
    - Rename;
    - Duplicate (copies type, options and config);
    - **Move left** / **Move right** (the same `views.reorder`);
    - **Change to →** each other available type;
    - **Share with everyone** / **Keep to me**;
    - Delete (disabled on the last shared view).
  - **New view** is a `DropdownMenu` of `appRegistry.viewTypes`:
    - A type whose `when` fails is disabled, with a tooltip ("Add a select field to group by").
    - A type whose plugin is off shows to admins as "Board — turned off · Turn on".
    - Table creates the view at once.
    - A type with required options opens `NewViewDialog`.
- **`new-view-dialog.tsx`** asks for:
  - a name;
  - the required options, rendered with `JsonSchemaForm` from `z.toJSONSchema(declaration.options, { io: "input" })`, with attribute pickers;
  - "Who sees it: Everyone / Just me".

  Creating calls `views.create` with `onSettled: readsRefreshed(client, [orpc.objects.get.key()])`, then selects the new view. The dialog is reused for "Change to → Board" when no board options are stored.

- **Board** (`plugins/kanban`):
  - **Manifest:**

    ```ts
    export const boardOptions = z.object({
      // Required (never defaulted, §2.1): view-type options may require fields (§0.2).
      groupBy: attributeRef({ types: ["select"] }).describe(
        "The select field whose options are the board's columns",
      ),
      hiddenGroups: z
        .array(z.string().min(1).max(200).nullable())
        .max(100)
        .default([])
        .describe("Columns to hide, by option value; null hides the No <field> column"),
      hideEmptyGroups: z.boolean().default(false).describe("Hide columns with no cards"),
    });
    export const manifest = definePluginManifest({
      category: "views",
      description:
        "Records as cards in columns, one per option of a select field; drag a card to change it.",
      icon: "square-kanban",
      id: "kanban",
      name: "Board views",
      tier: "default",
      contributes: {
        viewTypes: [
          {
            description:
              "Cards in columns by a select field (options.groupBy); moving a card sets that field.",
            icon: "square-kanban",
            id: "board",
            options: boardOptions,
            title: "Board",
            when: { attributeTypes: ["select"] },
          },
        ],
      },
    });
    ```

  - **`src/board/columns.ts`** (pure):
    - `boardColumnsOf(groupBy, options)` returns the options in order, then `{ value: null, label: "No <field>" }`, minus `hiddenGroups`;
    - `groupOf(column)`;
    - `cardFieldsOf(config, attributes, groupById, labelId)` returns the visible attributes in view-column order, minus the label and group fields, at most 6;
    - `withFieldHidden(...)`, `withGroupHidden(options, value)`.
  - **`use-board-column.ts`** runs one infinite `useHost().orpc.records.list.infiniteOptions` per column:
    - with `{ object, filter, sorts, search, timeZone, group: groupOf(column), limit: 25, cursor, attributeIds: [label, groupBy, ...cardFields] }`;
    - enabled once the column is near the viewport (IntersectionObserver);
    - at most 50 option columns, with a notice past that.
  - **Card order.** Cards in a column follow the view's sorts (then the source's order). Dragging within a column is disabled: only a move between columns changes data (it sets the group field). The "…" menu has no Move up/down.
  - **`use-move-card.ts`**: `useMutation(orpc.records.update.mutationOptions({ meta: { updated: loadedColumnKeys }, onMutate, onError, onSuccess }))`.
    - `meta.updated` lists every loaded column's key (§4.2): a move changes only the two columns it writes, so no other column refetches.
    - `onMutate` cancels both columns and moves the row with the pure `moveCardInPages`, adjusting the totals; the card lands at its sorted place when the sort field is loaded, else first.
    - `onError` restores the snapshot.
    - `onSuccess` writes the record read back into the target column.
    - Nothing calls `invalidateQueries`.
  - **`board-view.tsx`**:
    - If `options === null`, or `groupBy` names no select attribute, it renders `<Original notice={<>This board's group-by field is gone. <GroupByPicker/></>} />`.
    - Otherwise it renders `<Header add={…} />` without a count, then `<Toolbar>` (a Group by `Select`, a Fields menu, a Columns menu that hides and shows columns (`hiddenGroups`), and a "Hide empty columns" `Switch`), then the board.
    - Each column header shows its option, `countLabel(total, filtered)` (`@repo/contract/text`), and a "Hide column" menu item.
    - The board is built from `Kanban*` in `@repo/ui/components/kanban` (Dice UI, adapted to Base UI).
  - **Cards** (`board-card.tsx`):
    - the title is the label value, rendered with `RecordLink`;
    - fields render with `FieldValue compact`;
    - a "…" menu offers "Move to → <columns>" and "Open".
  - **New card** (`new-card.tsx`):
    - an inline input for the label;
    - Enter runs `records.create({ object, records: [{ values: { [label]: text, [groupBy]: value } }] })` through `.mutationOptions({ meta: { updated: loadedColumnKeys } })`, writing the created record into its column;
    - shown only when `object.canInsert && groupBy.writable.create`.
  - **Moves** are disabled, with a lock tooltip, when `!groupBy.writable.update`.
  - **Accessibility:**
    - Columns are `role="list"` with `aria-label="<Option>, <n> cards"`. Cards are `role="listitem"`.
    - With `KeyboardSensor`, Space picks a card up, the arrows move it, and Space drops it. A live region announces the move ("Moved Acme annual plan to Won").
    - Focus follows the moved card.
  - **Mobile:**
    - Columns are `w-[85vw] max-w-72` with `snap-x`, inside an `overflow-x-auto` board, so the page never scrolls sideways.
    - `TouchSensor` uses a 250 ms long press. "Move to" is the main path on touch.

### 5.7 Field types in the web (W2-F)

- **`core-fields` manifest.** Its `fieldTypes` are written as one literal array inside `definePluginManifest({ … contributes: { fieldTypes: [{ id: "text", … }, …] } })`, never built from a `Record` with `Object.entries`/`map` (that widens the ids to `string`, and `LocalIdsOf`, `bind()` and `AppBindings` would then accept any id). Each entry `satisfies` `FieldTypeContribution & { id: CoreAttributeType }`, and a type-level assertion holds `LocalIdsOf<typeof manifest, "fieldTypes">` equal to `CoreAttributeType` both ways; `app.type-test.ts` has a case for a missing core id.
- **`core-fields` app bindings** (`plugins/core-fields/src/app/bindings.tsx`): `CORE_FIELD_BINDINGS: { readonly [I in LocalIdsOf<typeof manifest, "fieldTypes">]: FieldTypeAppBinding }`.

  | Type(s)               | `grid.builtin` (was `cellOptsOf`, `attribute-types.ts:54-103`)                                                                                                       | `defaultWidth` (was `record-columns.tsx:31-50`) | `Editor` (was `field-value-editor.tsx:333-404`) | `ConfigForm` (was `field-editor-sheet.tsx:150-278`)                                                  |
  | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
  | text, email, phone    | short-text                                                                                                                                                           | 180                                             | `InlineInput` (text / email / tel)              | —                                                                                                    |
  | long_text             | long-text, `multiline`                                                                                                                                               | 260                                             | `InlineInput` multiline                         | —                                                                                                    |
  | json                  | long-text, `codec` (`jsonText`/`jsonFromText`; expected `{ name: "JSON", example: 'Write a JSON value, like {"plan": "pro"}, ["a", "b"] or "text".' }`), `multiline` | 260                                             | `InlineInput` json                              | —                                                                                                    |
  | number                | number                                                                                                                                                               | 140                                             | `InlineInput` number                            | —                                                                                                    |
  | currency              | number with currency format                                                                                                                                          | 140                                             | `InlineInput` number                            | `CurrencyConfig`                                                                                     |
  | rating                | number, min 1, max `config.max ?? 5`, step 1                                                                                                                         | 110                                             | `InlineInput` number                            | `RatingConfig`                                                                                       |
  | checkbox              | checkbox                                                                                                                                                             | 110                                             | `CheckboxEditor`                                | —                                                                                                    |
  | date / timestamp      | date / date-time                                                                                                                                                     | 140 / 180                                       | `InlineInput` date / datetime-local             | —                                                                                                    |
  | select / multi_select | select / multi-select                                                                                                                                                | 180                                             | `SelectEditor` / `MultiSelectEditor`            | `SelectOptionsConfig` (from `fields/select-options-editor.tsx`)                                      |
  | url                   | url                                                                                                                                                                  | 180                                             | `InlineInput` url                               | —                                                                                                    |
  | record_reference      | — (`Cell` = `ReferenceCell`, a chip plus a picker while `editing.active`, `editsInCell`)                                                                             | 180                                             | `ReferenceEditor`                               | `ReferenceTargetConfig` (managed objects through `useHost().orpc.objects.list`; locked once created) |
  - `format` moves from `lib/format-value.ts:131-185`.
  - `validateConfig` moves from `field-editor-sheet.tsx:116-136`.
  - `RecordPicker` moves from `records/record-picker.tsx` and calls `useHost().orpc.records.search`. The reference chip moves from `records/reference-chip.tsx`.
  - Pinned dates use `formatPinnedDate` and `formatPinnedDateTime` from `@repo/datagrid/lib/data-grid-values`.

- **`components/fields/field-value.tsx`.** `FieldValue` tries, in order:
  1. the binding's `Cell` with `editing: null`;
  2. `GenericOverlayValue`, for an overlay value without a `Cell` (moved from `grid-cells.tsx:85-119`);
  3. the `format` text;
  4. `valueText`, for an unknown type.
- **`field-input.tsx`.** If `writable.update`, the binding's `Editor`; otherwise `FieldValue`, with a lock icon on text that has no `Cell`.
- **`format-field-value.ts`.** The binding's `format`, else `valueText`. This backs `host.fields.format`.
- **Grid** (`record-columns.tsx`, `grid-fields.ts`). The final signatures, which W2-V's `table-view.tsx` codes against (the W2 fixup moves W2-F's call-site edits from `object-records.tsx` into it):
  - `useGridFields(attributes: readonly Attribute[]): { filterFields; sortFields }` (was `(attributes, pluginTypeInfo)`, `grid-fields.ts:49-52`);
  - `buildRecordColumns({ attributes, object, onEditField, workspace })` (was with `pluginTypeInfo`, `record-columns.tsx:147-157`).
  - Both read `appRegistry.fieldType` directly; column and filter icons are `iconComponent(binding icon)`.
- Each column:
  - `size = binding.grid.defaultWidth`;
  - `accessorFn` goes through `codec.toCell`;
  - with `builtin`, `meta.cell = builtin(attribute)` and `enableCellEditing = writable.update`;
  - with a `Cell`, `cell: GridFieldCell` (`grid-field-cell.tsx`, adapting TanStack's `CellContext`) and `enableCellEditing = writable.update && !!editsInCell`;
  - otherwise `GenericOverlayValue`, not editable.
- **Field editor sheet** (generic):
  - **Picker.** `appRegistry.fieldTypes`, filtered to plugins whose `state !== "disabled"` (`plugins.list`, read once the sheet opens) and `offered !== false`. Types with `storage.only` appear only on `origin === "managed"` objects. They are grouped as "Basic" (core) and "From plugins".
  - **Form.** Name and Description, then the binding's `ConfigForm`. With no `ConfigForm`, a declared `config` renders `JsonSchemaForm` over `value.plugin`. A storage note follows (`field-editor-sheet.tsx:280-303`).
  - **Validation**, in order: the name is taken; the binding's `validateConfig`; the declared config's first issue.
- **ai-enrich** (W2-F):
  - The manifest declares `fieldTypes: [{ cellAction: "run-cells", config: aiConfigSchema, description, filterVariant: "text", icon: "sparkles", id: "ai", label: "AI", storage: "overlay" }]`.
  - The server calls `api.fieldTypes.bind("ai", { value: (config) => storedAiValueSchema(aiConfigOf(config.plugin)) })`, with the new `output.ts` export.
  - The app binds `fieldTypes.ai = { Cell: AiCell, ConfigForm: AiConfigForm, Editor: AiEditor, grid: { defaultWidth: 220 }, validateConfig }`.
  - `AiEditor` is `AiCell` plus an "Edit value" popover. A value edited there gets the person as provenance and status `done`. The provenance popover says "Set by <name> — re-running replaces it".

### 5.8 Settings → Plugins (W1-P)

- **List** (`settings/plugins/_components/plugin-list.tsx`):
  - **Section "Plugins"** (tier `default`): the cards and switch from today (`plugin-list.tsx:25-87`; the switch is on while `state !== "disabled"`), plus "On by default" while `followsDefault` holds.
  - **Section "Built-in"** (an `h2`), with the description "What the app is made of. Always on." It holds **8** cards. Each shows the `BuiltInBadge`, no switch, an "Adds …" line (for example "2 views, 3 sections") and a Details link.
- **Badges.** `PluginStatusBadge` (`plugin-badges.tsx:18-44`) becomes `PluginStateBadge({ state })`, showing Off, Ready or Needs configuration. `CATEGORY_LABELS` follows O28.
- **Detail** (`plugin-detail.tsx`):
  - For a core plugin the header reads "Built-in · always on", with no switch.
  - `getPluginApp(...).SettingsPanel` (`:96,150`) is deleted.
  - Settings render as `<JsonSchemaForm schema={plugin.settings.schema} values={plugin.settings.values} readOnly={!mayChangeSettings} blank="reset" submitLabel="Save" />`, saved through `useUpdatePluginSettings`.
  - "What it adds" lists actions and contributions with per-kind labels: Field type, View, Record section, Home section, Sidebar section, Side panel, Connection type, Template.
- **States, accessibility and mobile.** Loading shows `Skeleton`; a missing plugin shows `NotFoundState`; a member sees `AdminOnlyNote`. Switches keep `aria-label="Turn off <name>"`, and badges always carry text. Cards drop to one column below `md`.
- **`components/forms/json-schema.ts` and `json-schema-form.tsx`** (W1-P) gain:
  - props `values?: JsonObject`, `readOnly?: boolean` and `blank?: "omit" | "reset"` (`reset` submits `null` for a cleared field);
  - `attributes?: readonly Attribute[]`: a property carrying `ATTRIBUTE_REF_KEY` renders as a `Select` of eligible attributes, or a checklist for `many`;
  - `examples[0]` as the placeholder.
- **Deleted:** `plugin-settings-form.tsx`, `setting-validation.ts` and its test.

### 5.9 Data-source pages (W1-D in place; W2-D generic)

- **List** (`data-source-list.tsx`):
  - one "Connect {title}" button for each `connectableKinds()` entry, shown with `useMayCall(["dataSources","create"])`;
  - rows show `Icon name={kind.icon}`, `KindPill` ("Built-in" when `connect` is null, else the kind's title), `StatusPill`, `AccessPill` (connectable kinds only) and `PendingWritesPill`;
  - the summary line is `appRegistry.dataSourceKind(kind).summarize(source)`, shown when `connection !== null`.
- **Detail** (`data-source-detail.tsx`):
  - the title pills;
  - `DATA_SOURCE_KINDS[kind].description`;
  - actions: Edit and Disconnect for connectable kinds, Sync when `!ddl`;
  - `SourceFacts`, then `<ConnectionDetails source/>` when the kind is connectable and the connection is shown;
  - Objects;
  - `ImportTables` when `!ddl`.

  `SSL_LABELS` (`:35`) and the `managed` variable (`:212`) are deleted.

- **`ConnectSourceDialog({ kind, onOpenChange, open, source? })`**:
  - the dialog shell is `connection-dialog.tsx:334-340` (`max-h-[calc(100dvh-2rem)]`, `sm:max-w-2xl`), with the title "Connect PostgreSQL" or "Edit {name}";
  - its body is the plugin's `ConnectionForm`;
  - `onSaved` on create toasts "{name} connected" and pushes `settingsHref(ws, `data-sources/${id}`)`; on edit it toasts "Connection saved" and closes.
- **Postgres `ConnectionForm`** (`plugins/postgres-source/src/connection-form.tsx`):
  - **Fields:**
    - Name;
    - Host and Port (`grid-cols-[1fr_6rem]`);
    - Database and User;
    - Password, with "Leave blank to keep…" when `secretsSet` ("host, port, database, user, encryption or CA");
    - Schemas;
    - an "Encryption (TLS)" radio `FieldSet`: "Verify (recommended)" (encrypts and checks the certificate and host name) or "Off" (development only, refused in production);
    - under Verify, a monospace `Textarea`, "CA certificate (optional)", 4 rows, placeholder `-----BEGIN CERTIFICATE-----`, described as "For a server whose certificate comes from its own CA (managed providers publish theirs). When set, only this CA is trusted.";
    - Access, with the read_write warning.
  - **Buttons:** Test connection; Connect or Save.
  - **Mutations:**
    - A change to the endpoint (the stored connection's fields, `ca` included) or a typed password goes through `updateConnection`. Name, schemas or access alone go through `update`.
    - Test calls `dataSources.test` on an unchanged stored source, else `testConnection`.
    - Every mutation sets `meta: { errorToast: false }` and shows its error under the form.
  - **States:**
    - field errors use `aria-invalid` and `FieldError`;
    - while testing, the Test button shows `loading` and every field is disabled;
    - the result panel (`role="status" aria-live="polite"`) shows `server` and "the server only allows reads", one `Warning` per warning, or a failure card titled by `ConnectionErrorKind`.
  - **Mobile:** at 390px there is no horizontal overflow, the content scrolls, and the footer stacks.
- **Postgres `ConnectionDetails`.** A `dl` of:
  - Host (`host:port`, monospace);
  - Database;
  - User;
  - Password ("Set (encrypted)" / "Not set");
  - Encryption ("Verify" / "Off");
  - CA ("Custom CA" / "System CAs").

  The CA PEM itself is never printed.

### 5.10 UI plugins (packages; host API only)

Each package follows the shape of `plugins/ai-enrich/package.json`:

- exports `./manifest` and `./app`;
- dependencies `@repo/contract`, `@repo/plugin-sdk`, `@repo/ui`, `lucide-react`, `zod`, `cn`, and `@base-ui/utils` where a panel waits for hydration (`useIsHydrated`: activity, the fields editor, get-started);
- peers `react` and `@tanstack/react-query`; devDependency `react-dom` for component tests.

Core-tier panels bind `Component` (eager); `copilot/dock` and `ai-enrich/evidence` bind `load` (O38).

| Package                                      | Contributions (slot, default order)                                                                                                                                                                                                                                                                                                                     | Files (moved from)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Host API used                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `plugins/core-record` (W3-R)                 | `fields` (record.aside, 10). Options `{ attributes: z.array(attributeRef()).max(200).default([]).meta({ title: "Fields to show, in order (none: every visible field)" }) }`, plus `OptionsForm`. `related` (record.aside, 20). `activity` (record.tabs, 10). (O7: Twenty's arrangement.)                                                                | `src/fields-panel.tsx` (the `dl` of `record-view.tsx:243-276`, rendering `FieldInput`, plus the "Manage fields" link). `src/fields-options-form.tsx`. `src/fields.ts` `fieldsToShow(attributes, option)`, with a test. `src/activity-panel.tsx` (from `components/record/activity-timeline.tsx`). `src/related-panel.tsx` (from `components/record/related-records.tsx`, excluding `config.reference !== undefined` and `host.fields.type(t)?.multiline`; compact in the aside).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `orpc`, `slug`, `Link`, `TimeAgo`, `FieldValue`, `FieldInput`, `RecordLink`, `fields.format/type`, `RecordSlotContext.save/runCell`      |
| `plugins/core-home` (W3-H)                   | `objects` (home.main, 10), `get-started` (20), `activity` (30)                                                                                                                                                                                                                                                                                          | `src/objects-panel.tsx` (`home-view.tsx:141-161`, `objectSubtitle`). `src/get-started-panel.tsx` and `src/steps.ts` (from `components/home/get-started.tsx`; generic copy "Turn on plugins — add features to this workspace"; **no copilot step**: the header's side-panel toggle is the copilot's entry point, and a copilot home section can come later from the copilot plugin itself [R4]), with a test. Its steps read `useMayCall` (the home page prefetches `workspace.get` settled, `page.tsx:20-22`). `src/activity-panel.tsx` (`home-view.tsx:22-117`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `orpc`, `useMayCall`, `Link`, `TimeAgo`, `fields.format`                                                                                 |
| `plugins/core-nav` (W3-H)                    | `home` (shell.sidebar, 10). `objects` (20; options `{ hidden: z.array(slugSchema).max(500).default([]).meta({ title: "Hidden objects", description: "Object slugs left out of the sidebar" }) }` (O37: slugs never change, so people and agents write the same value), `OptionsForm`: an object checklist labelled "Show in sidebar"). `settings` (30). | `src/home-link.tsx`, `src/objects-section.tsx` (from `app-sidebar.tsx:71-96,132-155`; "New object" shown with `useMayCall(["objects","create"])` inside the layout's snapshot), `src/objects-options-form.tsx`, `src/settings-section.tsx` (`app-sidebar.tsx:156-169`, reading `SETTINGS_SECTIONS`), `src/visible-objects.ts` (filters by slug; an unknown slug is ignored), with a test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `orpc`, `slug`, `useMayCall`, `NavLink`, `createObject`                                                                                  |
| `plugins/copilot` (W3-C; `requiresAi: true`) | `dock` (shell.aside, 10)                                                                                                                                                                                                                                                                                                                                | `src/*` from `apps/web/src/components/copilot/*`, except `copilot-store.ts`, `copilot-toggle.tsx` and `copilot-panel.tsx`, which became host files in W2-L. The dock's close button calls `context.close` (was `setCopilotOpen(false)`, `copilot-chat.tsx:289`). `copilot-writes.ts` keeps only the finished-call tracker and calls `useHost().applyAgentCalls`. `ASK_ADMIN_FOR_AI*` comes from `@repo/contract/ai/ai-setup-copy`. Tokens: `createThreadTokens((threadId) => host.orpc.agent.token.call({ threadId }, { context: { workspace: host.slug } }))` — a raw call, so the credential never enters the query cache and `thread-tokens.ts` stays the only token cache (`copilot-chat.tsx:37`). Markdown links render through the host `Link`, and `sameOriginPath` comes from the contract. New `src/layout-approval.tsx`: the approval card shows the `describeLayoutOp` lines, "For everyone / Only for you", and Before → After per affected slot, computed with `applyLayoutOps` and `resolveLayout` and the contract's `keepOptions` parser from the cached or fetched `layouts.get` (falling back to the op lines). `turn-context.ts` adds `page` and `sections` (capped at 30), read with `usePageContext()`. Role checks use `useMayCallOnceKnown` (the dock renders outside a page's prefetch). Depends on `eve` 0.71.0, `streamdown` and `@repo/ui/components/ai/*`. | `orpc`, `slug`, `usePageContext`, `useMayCallOnceKnown`, `applyAgentCalls`, `readsRefreshed`, `navigate`, `showError`, `Link`, `TimeAgo` |
| `plugins/ai-enrich` evidence (W3-R)          | `evidence` (record.tabs; no default, so offered; `when: { attributeTypes: ["ai-enrich/ai"] }`; title "AI evidence", icon `sparkles`)                                                                                                                                                                                                                    | `src/app/evidence-panel.tsx`. For each AI field of the record (`context.attributes` of type `ai-enrich/ai`): the value (`FieldValue`), the status, and `context.record.cells[id]` provenance, evidence text and sources. Empty state: "No AI values yet: run a field to see where its answer came from."                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `FieldValue`, `TimeAgo`                                                                                                                  |

- **Deleted from `apps/web`:**
  - `components/copilot/` and `components/home/get-started.tsx`;
  - `components/record/activity-timeline.tsx`, `related-records.tsx` and `record-title.ts`;
  - `lib/ai-setup-copy.ts`, once the copilot moves (W3-C).
- **The eve agent stays in `apps/web/agent`.** `eve build` compiles the Next app's `agent/` directory, so it can't move. The copilot plugin owns the UI and the manifest.

---

## 6. Data sources

Owner: W1-D, except §6.6 (W2-D).

### 6.1 Kind registry: declaration, then contribution, then server map

- **Declaration.** Each kind is declared once, in the contract (§2.3). Generic UI and services read `DATA_SOURCE_KINDS`, and **no code outside the kind modules names a kind**.
  - Sanctioned exceptions: `crm/bootstrap.ts`, which finds and creates the built-in source, and the managed partial unique index.
- **Contribution.** `managed-source` is manifest-only, in `bundled-plugins/src/core/managed-source.ts` (O12), and declares `contributes.dataSourceKinds: [managedKind]`. `plugins/postgres-source` declares `[postgresKind]` and binds its UI (W2-D). The plugin registry keeps no kind map (§2.6).
- **Server map.** `packages/service/src/datasource/kinds/`:

```ts
// kind-server.ts
export interface OpenSourceInput {
  accessMode: AccessMode;
  /** `<dataSourceId>:<secretVersion>`: what a kind caches instances (pools) by. */
  cacheKey: string;
  connection: JsonObject;      // data_source.connection, parsed by the kind
  credentials: JsonObject;     // the opened data_source.secrets ({} when none), parsed by the kind
  organizationId: string;
}
export interface DdlTarget { schemaOf: (connection: JsonObject) => string }
export interface DataSourceKindServer<Ddl extends boolean = boolean> {
  ddl: Ddl extends true ? DdlTarget : null;
  /** Opens a stored source; cheap per call. */
  open: (input: OpenSourceInput) => SourceHandle;
  /** Its workspace is gone: release what it holds outside our metadata (a pool; a schema). */
  release: (input: Pick<OpenSourceInput, "cacheKey" | "connection">) => Promise<void>;
  typeMap: SourceTypeMap;
}
export interface ConnectableKindMembers {
  evict: (cacheKey: string) => Promise<void>;
  /** Tests details before they're saved, on a one-off instance released after. */
  testConnection: (input: { accessMode: AccessMode; connection: ConnectionInput }) => Promise<TestConnectionResult>;
}
// index.ts
type DdlOf<K extends DataSourceKindId> = (typeof DATA_SOURCE_KINDS)[K]["capabilities"]["ddl"];
type KindServerOf<K extends DataSourceKindId> = DataSourceKindServer<DdlOf<K>> & (K extends ConnectableKindId ? ConnectableKindMembers : unknown);
export const DATA_SOURCE_KIND_SERVERS = { managed: managedKindServer, postgres: postgresKindServer }
  satisfies { [K in DataSourceKindId]: KindServerOf<K> };
export const kindServerOf = <K extends DataSourceKindId>(kind: K) => DATA_SOURCE_KIND_SERVERS[kind];
```

The map is keyed by the contract's `DataSourceKindId`, not by ids derived from manifests: the contract can't import bundled-plugins. `bundled-plugins/src/data-source-kinds.test.ts` ties the two together (each kind is contributed exactly once, by a core plugin).

- **Fallback** (DS Risk 1). If the mapped typing can't be written without `as`, use `Record<DataSourceKindId, DataSourceKindServer & Partial<ConnectableKindMembers>>`, plus a runtime test, plus narrowing through `isConnectableKind`.

`kinds/postgres.ts`:

- holds 3 connections and a 15 s statement timeout (from `crm/adapters.ts:27-30`);
- `open` parses the connection and credentials and returns `createExternalSource(…)`;
- `testConnection` uses `unsaved:<uuid>` with `maxConnections: 1`, then evicts in a `finally`;
- before connecting, every PEM block of `ca` must pass `new X509Certificate(block)`, else `validationError("The CA certificate can't be read.", "ca")`.

`kinds/managed.ts`:

- holds the share semaphore (from `crm/adapters.ts:31-53`);
- `admit` maps a `DataSourceError` that isn't `outcome_unknown` and that `isDatabaseUnavailable` matches to the new `unavailableError`. That error code is `"unavailable"`, mapped to SERVICE_UNAVAILABLE, with the message "The database isn't available right now. Try again in a moment.";
- `test` answers `warnings: []`;
- `ddl.schemaOf` returns `connection.schema`;
- `release` drops the schema.

These calls replace the branch `records.ts:243-246`.

**Capabilities are `{ ddl: boolean }` only** [R1]. `ddl` decides four things:

- whether objects are created by DDL or imported;
- whether import and sync are allowed or refused;
- whether the kind server has a `ddl` member;
- the UI actions shown.

`connect` (null or `{ credentials }`) decides whether people connect a source of the kind. It is structural, not a flag.

### 6.2 Reader/writer split

| Module                                                              | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `datasource/source.ts` (neutral; imports nothing from `./postgres`) | `ColumnKind`, `ColumnBinding { column, isArray, kind, sourceType }`, `ObjectBinding`, `SourceCondition` (`column` \| `records`), **`SourceFilter { conditions: readonly (SourceCondition \| SourceFilter)[]; join }`** (recursive, for `group`), `SourceSort`, `ListQuery` (adds `now: Date`), `CountQuery`, `SourceRow` (was `AdapterRow`), `CountResult`, `KeyCheck`, `MatchedId`, `IntrospectedColumnDetail` (no `cast`), `IntrospectedTableDetail`, `StoredColumn`, `SourceTypeMap { attributeType, bindColumn }`, and `SourceReader { checkKey, count(query, { cap, timeoutMs }), getMany, introspect, list, matchIds, test }` |
| `datasource/handle.ts`                                              | `SourceHandle { commitChecks: CommitChecks; reader: SourceReader; writer: PostgresWriter }`: every shipped kind is Postgres                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `datasource/postgres/writer.ts`                                     | `WriteContext { identity, xid }`. `RecordIntent<T, R> = (written: T, tx: WriteContext) => Promise<R>`, **required** (DS D8): its result is the call's `recorded`. `Committed<T, R> { recorded; written }`. `InsertedRow`, `RowUpdate`, `UpdatedRows`, `DeletedRows`. `PostgresWriter { delete, insert, proveRecords, updateMany }`: `proveRecords` takes the object's **shared advisory key in both access modes**, in a READ ONLY transaction. `CommitChecks`                                                                                                                                                                      |
| `datasource/postgres/reader.ts`                                     | `createPostgresReader` (from `adapter.ts:276-310,528-540,651-676`). `test()` builds `server` and `warnings`. `count` uses `statementTimeoutMs = Math.min(timeoutMs, own)`                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `datasource/postgres/open.ts`                                       | `createExternalSource(connection, options): SourceHandle` and `createManagedSource(admit): SourceHandle`. Shared helpers live in `postgres/operation.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `datasource/postgres/pool-cache.ts`                                 | Moved from `datasource/pool-cache.ts`. `ExternalConnection` gains `ca: string \| null` and `sslMode: PostgresSslMode`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `datasource/postgres/binding.ts`                                    | `PgColumn = ColumnBinding & { cast; orderAsText }`. `pgColumnOf(column)` is memoized by `sourceType`. Every `.cast`/`.orderAsText` read goes through it                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `datasource/postgres/transaction.ts`                                | `missingFunctionsSql(fns)`. A write needs `WRITE_FUNCTIONS`; a prove needs only `pg_advisory_xact_lock_shared(bigint)` (DS D9 refinement, `:231-232,309-313,367`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `datasource/postgres/compile-filter.ts`                             | `FilterContext.now` is bound as `($n::timestamptz AT TIME ZONE tz)::date`, replacing `now()` at `:463`. `compileFilter` recurses into nested groups, emitting `(a OR b) AND c`                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `datasource/postgres/driver-error.ts`                               | Receives `isDatabaseUnavailable` and `UNAVAILABLE_SQLSTATES` (from `crm/errors.ts:124-138`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `datasource/managed/schema-manager.ts`                              | `ManagedSchemaManager` and `MANAGED_COLUMN_TYPES`. `MANAGED_DDL_TYPES` comes from the contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/semaphore.ts`                                                  | Moved from `crm/semaphore.ts`, with its test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Deleted: `datasource/adapter.ts` and `datasource/postgres/adapter.ts` (split into `reader`, `writer` and `open`).

### 6.3 The record service

**`crm/sources.ts`** replaces `crm/adapters.ts`:

```ts
export type ConnectableSourceRow = DataSourceRow & { kind: ConnectableKindId };
export const isConnectableSource = (row: DataSourceRow): row is ConnectableSourceRow => isConnectableKind(row.kind);
export const dataSourceSecretAad: (organizationId: string, dataSourceId: string) => string;          // unchanged
export const openSource: (row: DataSourceRow) => SourceHandle;     // opens secrets (PRECONDITION_FAILED on SecretBoxError)
export const canOpenSecrets: (row: DataSourceRow) => boolean;
export const sealSecrets: (credentials: JsonObject, organizationId: string, id: string) => string | null;
export const testConnection: (input: TestConnectionInput) => Promise<TestConnectionResult>;
export const evictSource: (row: ConnectableSourceRow) => void;    // background drain
export const releaseSource: (row: DataSourceRow) => Promise<void>; // workspace teardown
export const typeMapOf: (row: Pick<DataSourceRow, "kind">) => SourceTypeMap;
```

- **`crm/records.ts`**
  - `RecordScope.handle` replaces `.adapter`, and `binding` becomes `bindingOf(source, object, attributes)`.
  - Reads go through `scope.handle.reader.*`. One `now = new Date()` per call feeds `ListQuery`, `CountQuery` and the overlay conditions.
  - `pageAndCount` calls `countOrNone` with `COUNT_TIMEOUT_MS = 5_000`: a `timeout` gives `total: null`, and any other failure goes through `run`.
  - Writes read `recorded` from the hook result. `IntentHolder`/`recordingIntent` (`:837-853`) and the throw at `:1061-1063` are deleted.
  - Proves call `scope.handle.writer.proveRecords`.
  - `adapterSortsOf`/`adapterFilterOf` become `sourceSortsOf`/`sourceFilterOf`.
- **`crm/data-sources.ts`**
  - `requireConnected` narrows with `isConnectableSource`.
  - Create uses `storedPartsOf` and `sealSecrets`.
  - `updateConnection` tests, then saves the connection and secrets, bumps `secretVersion`, and calls `evictSource`.
  - `testStored` uses `canOpenSecrets`, with the message "The stored credentials can't be read anymore. Enter them again."
  - `schemasOf` is deleted.
- **Other crm modules**
  - `crm/dto.ts`: `toDataSource` exposes `connection` (`connectionOfStored`) and `secretsSet`.
  - `crm/metadata.ts`: `bindingOf(source, …)` goes through `typeMapOf(source).bindColumn`.
  - `crm/import.ts`: when `ddl` is true, imports are refused with "Objects of the workspace database are made in dataembed: there are no tables to import."
  - `crm/objects.ts`: `scanKey` reads through `openSource(source).reader.checkKey`.
  - `crm/managed-objects.ts`: `managedSchemaOf` uses `kindServerOf(kind).ddl`.
  - `crm/bootstrap.ts`: inserts `connection: { schema }`.
  - `crm/team.ts`: `tearDownSources` calls `releaseSource` for each source.
  - `crm/bookkeeping-recovery.ts`: `openSource(source).commitChecks`.
  - `crm/errors.ts`: maps `unavailable` to `SERVICE_UNAVAILABLE`.
- **Testing and agent tools**
  - `testing/connected-source.ts` returns the nested connection.
  - `access-table.test.ts` (`inputProperties`) and `agent-tools/agent-surface.test.ts` (`writeOnlyPaths`) walk `properties` and `oneOf`, so `SECRET_FIELDS` still finds `password` and the `secretInputs === 5` count still holds.
  - `writeOnly` is `["connection.password"]` for the three connection procedures.

### 6.4 Storage, TLS, and what's in or out

- **Storage.** `connection jsonb` holds the kind's settings, parsed on every read. Credentials live in `secrets` (§3).
  - Guard: a committed fixture of every kind's stored connection must still parse (`kinds/stored-connections.fixture.ts`).
- **TLS.** `connect.ts tlsOptionsFor(sslMode, target, ca, production)`.
  - `require` is removed (`:154-156`).
  - `verify-full` gives `{ rejectUnauthorized: true, ...identity, ...(ca ? { ca } : {}) }`. A `ca` **replaces** the system store, matching libpq `sslrootcert`.
  - `disable` is refused in production (`:157-162`).
  - The `tls` message (`:28`) mentions the CA.
- **In:**
  - the count's own 5 s budget;
  - `ListQuery.now`;
  - the required write hook;
  - the shared key for every prove;
  - the managed kind's own `unavailable` classification;
  - the `kinds/**` lint fence.
- **Out** [R4]:
  - the `KEY_NOT_UNIQUE` warning and page extension;
  - key verification as a run;
  - `DATA_SOURCE_ENCRYPTION_PREVIOUS_KEYS` (envelopes already carry `kid`);
  - refusing ambiguous ids and `setCells` `skipped`;
  - `facts[]`, `keyEnforced`, per-kind identifier caps;
  - a `dataSources.kinds` procedure.

### 6.5 Reader conformance suite

`datasource/conformance/{dataset,cases,reader-suite}.ts`, run against Postgres through `datasource/postgres/conformance.test.ts` (needs the DB).

- **Dataset.** Created in `crm_cf_<hex>` on `customerDatabaseUrl()` from neutral column specs:
  - column types: `text`, `integer`, `decimal`, `bigint`, `boolean`, `date`, `timestamp`, `uuid`, `json`, `textArray`;
  - `deals`: single key, with NULLs, empty strings, case variants, int8 values beyond 2^53, mixed-scale decimals, and dates around DST in two time zones;
  - `memberships`: composite key;
  - `events`: no key, tied sort values;
  - `dupes`: for `checkKey`.

  It is introspected through the reader and bound with `postgresTypeMap.bindColumn`.

- **Cases.** Each lists the literal expected ids, with a fixed `now`:
  - every filter operator per `FilterVariant`, **including a nested group** (views Q8);
  - search and sorts;
  - keyset pages: concatenated, they equal the unpaged read, with each row exactly once;
  - keyless pages: disjoint and covering;
  - `count`, exact and capped;
  - `getMany`;
  - `matchIds`: `"01"` → `"1"`, and an uppercase uuid;
  - `checkKey`;
  - refusal of names outside the binding.
- **Moved out of `postgres/adapter.test.ts`**, which is renamed `postgres-source.test.ts`: `:500-683`, `:685-797`, `:799-832`, `:999-1023` and part of `:1423-1494`. The PR description maps each removed test to its case.

### 6.6 Kind plugins and generic pages (W2-D)

- `plugins/postgres-source`:
  - exports `./manifest` and `./app`;
  - `src/manifest.ts`: `{ category: "data", contributes: { dataSourceKinds: [postgresKind] }, description: "Connect your own Postgres: records are read and written live, never copied.", icon: "database", id: "postgres-source", name: "PostgreSQL", tier: "core" }`;
  - `src/app.tsx`: `definePluginApp(manifest, { dataSourceKinds: { postgres: { ConnectionDetails, ConnectionForm, summarize } } })`;
  - moved from `apps/web/src/components/data-sources/*`: `src/connection-form.tsx`, `src/connection-draft.ts` (with test), `src/test-result.tsx`, `src/connection-details.tsx` and `src/summarize.ts` (with test).
- `packages/bundled-plugins/src/core/managed-source.ts`: `{ category: "data", contributes: { dataSourceKinds: [managedKind] }, id: "managed-source", name: "Workspace database", tier: "core", … }`.
- `apps/web/src/components/data-sources/connect-source-dialog.tsx` is new; the list, badges and detail become generic (§5.9).
- Deleted: `connection-dialog.tsx`, `connection-form.tsx` and `connection-draft.ts` (with its test).

---

## 7. Deletions (everything removed by the end)

No shim, alias or re-export is left behind. W4-S runs the grep gates in §8.5 to prove it.

**Plugin core**

- Both hand-kept plugin lists:
  - `service/plugins/registry.ts:43` `PLUGIN_SERVERS`;
  - `web/plugins/registry.ts:18-22`.
- `getPlugin` (`:300`), `resolveFieldType` (`:303-306`), and the unregister call (`:141`).
- In `crm/field-types.ts`:
  - the global `registry` Map, `registerFieldType`, `unregisterPluginFieldTypes` and `getRegisteredFieldType` (`:52-80`);
  - `CORE_TYPES`, `CONFIG_BY_TYPE`, `CoreTypeSpec`, the value validators (`:84-293`, moved to core-fields), the import-time loop (`:279-293`) and `TEXT_TYPES` (`:313`).
- `event-dispatch.ts:119-136` (`stopDefault`, `startPluginEventDispatch`).
- Deadlines: `plugins/deadline.ts`, `datasource/postgres/deadline.ts` and both of their tests.
- In the SDK:
  - `SettingDescriptor`, `SettingBase`, `TextSetting` and `defaultEnabled`;
  - `FieldTypeDefinition` and `api.fieldTypes.register`;
  - `FieldTypeAppDefinition`, `PluginAppDefinition.id`, `SettingsPanel` and `PluginSettingsPanelProps`;
  - the re-exports `server.ts:45` (`CellWrite`) and `:193` (`ObjectCapability`), with ai-enrich's three imports repointed to the contract.
- In the contract:
  - `PluginSettingInfo`, `PluginSettingType`, `pluginStatusSchema` and `PluginStatus`;
  - `PluginInfo.enabled`, `PluginInfo.fieldTypes` and `PluginFieldTypeInfo` (§2.1);
  - the categories `integrations` and `productivity`;
  - `CORE_TYPE_META`, `CoreTypeMeta` and `isCoreAttributeType`;
  - `ATTRIBUTES_CHANGED_REASON` and `attributesChangedData`;
  - the "in sidebar order" phrasing;
  - the plugin copy in `object-contract.ts:110` and `plugin-contract.ts:128`.
- Plugins:
  - `web-search/src/settings.ts` (`parseSettings`);
  - `copilot-instructions/src/app.tsx` and its `./app` export.
- Dependencies: the three `@repo/plugin-*` entries in `service/package.json:25-28` and `apps/web/package.json:29-32`, replaced by `@repo/bundled-plugins`.

**Web**

- `components/app/app-icon.tsx` (`OBJECT_ICONS`, `OTHER_ICONS`, `getAppIcon`, `AppIcon`).
- `orpc/procedure-access.ts` and its test (moved to the contract); `useMayCall`/`useMayCallOnceKnown` in `hooks/use-may-call.ts` (the SDK's replace them); `usePageContext` in `components/app/page-context.tsx`; `MutationMeta` and its `Register` augmentation in `orpc/mutation-effects.ts` (moved to the SDK).
- `inWorkspace` and the `export` of the raw `client` in `orpc/client.ts` (W3-C): `copilot-chat.tsx:17,37` was their only user, and its token call becomes `host.orpc.agent.token.call`. `client` stays module-local, building `orpc`.
- `settings/plugins/_components/plugin-settings-form.tsx`, `setting-validation.ts` and its test.
- `parsePluginFieldType`, `getPluginApp`, `getFieldTypeApp` and `getActionForm`.
- `components/records/object-records.tsx`, `view-tabs.tsx`, `records-header.tsx`, `grid-cells.tsx`, `record-picker.tsx` and `reference-chip.tsx`.
- `usePluginCatalog().isEnabled` as a view-type availability check (views carry `typeState`).
- `components/record/field-value-editor.tsx`, `input-text.ts` and its test.
- `components/fields/select-options-editor.tsx`.
- `lib/format-value.ts` and its test, `lib/record-values.ts`, and `lib/attribute-types.test.ts`.
- `lib/attribute-types.ts`, whose last two helpers move to the contract.
- `hooks/use-debounced-value.ts`.
- `cellOptsOf`, `CREATABLE_CORE_TYPES`, `defaultWidthOf`, `typeLabelOf`, `typeIconOf`, `PluginTypeInfo`, `selectOptionsOf` and `numberFormatOf`.
- The field-editor branches: `configOf`, `createConfigOf`, `draftError`, `TypeConfig`, `isSelectType`, and the `StorageNote` type check.
- `formatAttributeValue`'s switch and `inputKindOf`.
- `enabledFieldTypes` and `fieldTypeInfo`.
- `components/copilot/`, including `CopilotPanel`, `CopilotToggle` and `copilot-store`.
- `components/home/get-started.tsx`.
- `components/record/activity-timeline.tsx`, `related-records.tsx` and `record-title.ts`.
- The fixed record body (`record-view.tsx:232-282`), the fixed home sections (`home-view.tsx:141-171`) and the hard-coded sidebar groups (`app-sidebar.tsx:62-96,126-169`).
- The app-local `PageContext` interface.
- `lib/ai-setup-copy.ts`.
- `components/data-sources/connection-dialog.tsx`, `connection-form.tsx` and `connection-draft.ts` (with its test), plus `SSL_LABELS`, `connectionAddress`, `connectionSummary` and the "Encrypt only" option.

**Service and data sources**

- `crm/sample-data.ts`, and bootstrap's hard-coded specs (`bootstrap.ts:25-67,98-143`).
- `datasource/adapter.ts`, `datasource/postgres/adapter.ts` and `crm/adapters.ts`.
- `crm/semaphore.ts` and `datasource/pool-cache.ts` at their old paths.
- `DataSourceAdapter`, `WriteOptions`/`beforeCommit`, `CommitCheck` and `TypeMapper`.
- `adapterForDataSource`, `adapterForConnection`, `closeDataSourcePool`, `canOpenSecret`, `storedPassword`, `requireField`, `poolCacheKey` and `schemasOf`.
- `IntentHolder`/`recordingIntent` and the "committed without recording its intent" throw.
- The `udt` parameter, the public `ColumnBinding.cast`/`orderAsText`, and `IntrospectedColumnDetail.cast`.
- The managed branch in `clientErrorOf`, and `isDatabaseUnavailable` from `crm/errors.ts` (moved).
- Every `kind === "managed"` branch outside `kinds/` and bootstrap:
  - `crm/adapters.ts:105,114`;
  - `crm/data-sources.ts:117,200,362`;
  - `crm/records.ts:244`;
  - `crm/team.ts:737`;
  - `crm/managed-objects.ts:35`;
  - `crm/import.ts:369`;
  - `data-source-list.tsx:74`;
  - `data-source-badges.tsx:39,67`;
  - `data-source-detail.tsx:212`.

**Contract and DB**

- In the data-source contract: `DATA_SOURCE_KINDS` (the array), `DataSourceKind`, `SSL_MODES`, `SslMode`, the flat `connectionInput`, `DataSource.{host,port,database,username,sslMode,hasPassword}` and `TestConnectionResult.{missingWriteFunctions,overprivileged,serverVersion}`.
- `pgType` everywhere.
- In the database: the `ssl_mode` enum, the `data_source` endpoint columns and `secret`, `attribute.pg_type`, and `plugin_installation.id` with its index.

---

## 8. Tests, end-to-end and docs

All tests use `node:test`. DB suites need `TEST_POSTGRES_URL`. Nothing is module-mocked; tests inject a registry through `EngineOptions.registry` / `{ registry }`, as they do today.

### 8.1 Unit and DB tests by package

**contract**

- **`plugin/type-id.test.ts`**
  - Bare and qualified ids parse.
  - `contributionId` follows tier × kind: `core-record/fields` but `text`.
  - The schemas refuse `/ai`, `ai-enrich/` and `Ai/x`.
- **`icon.test.ts`**: `iconNameSchema` accepts `building` and refuses `not-an-icon`; `OBJECT_ICON_NAMES` ⊂ `ICON_NAMES`; no duplicates. (That every name is a Lucide name is checked by the compiler: `satisfies readonly LucideIconName[]`.)
- **`procedure-access.test.ts`**: moved from `apps/web/src/orpc/procedure-access.test.ts`.
- **`plugin/when.test.ts`**
- **`crm/attribute-ref.test.ts`**
  - The meta reaches the JSON Schema.
  - `attributeRefFields` finds single and `many` fields, and ignores nested ones.
  - `resolveAttributeRefs` resolves by slug, label or id and returns `wrong_type`/`unknown`.
  - `sanitizeAttributeRefs` drops entries from lists.
  - `presentAttributeRefs` turns ids into slugs.
- **`plugin/slots.test.ts`**
  - `SLOT_IDS` equals `Object.keys(SLOTS)`, in order.
  - Every surface has at least one slot.
  - The only exclusive slot is `shell.aside`.
  - Every slot id matches `<surface>.<region>`, and its prefix is its `surface`.
- **`layout/resolve-layout.test.ts`**
  - Order: default order (order, then rank); the exclusive slot's occupant is its first shown section; hiding it leaves no occupant.
  - Layers: `everyone` then `me`; `through: "everyone"`.
  - Hidden sections are listed with `shown: false`; showing an offered section places it.
  - A slot move; a pinned order with a later contribution appended.
  - Diagnostics: `UNKNOWN_SECTION` is kept and skipped; `PLUGIN_OFF` is reported only when the section is referenced; `NOT_APPLICABLE`; `WRONG_SLOT`; `OPTIONS_INVALID` falls back.
  - `setBy`, `hiddenBy` and `optionsFrom` per layer; `offered` excludes `not_applicable`; `keepOptions` passes options through.
- **`layout/apply-layout-ops.test.ts`**
  - Each op; before, after and end; a cross-slot move updates both order lists; `show` with a position; `reset` of the whole layer and of one section, with later ops applied on top.
  - Indexed errors: an anchor outside the slot; an unknown id, which lists the valid ids.
  - `configure` validation and size limit; refusal past 100 sections; normalization.
  - `withoutSection`; `describeLayoutOp` text (reset lines included).
- **`layout/layout-schema.test.ts`**
  - `record` needs an object; `shell` and `home` refuse one.
  - Ops are strict; giving both `before` and `after` is refused; `reset` takes an optional id.
  - Document limits; a document with an unknown key (a `version`) is refused (strict).
- **`agent-catalog.test.ts`**
  - The `callTitle` of `layouts.update` is "Change a page layout: record · companies · everyone · 2 changes"; the one of `views.reorder` ends "deals · 3 views" (COUNTED_FIELDS `views`).
  - No subject field is `writeOnly`.
  - `writeOnly` for the three connection procedures is `["connection.password"]`, and `maskWriteOnly` masks only `connection.password`.
- **`crm/view-schema.test.ts`**
  - Options default to `{}`; `reorderViewsInput` bounds.
  - Sanitize drops a deleted or retyped ref and keeps an unknown type's entry verbatim.
  - The patch schema has no `options`.
- **`crm/value-text.test.ts`**: the moved cases.
- **`data-source/kinds.test.ts`**
  - Every declaration matches its id.
  - The connectable set equals the union's members.
  - The stored-connection fixture parses (widen-only).
  - `storedPartsOf` keeps no password or `kind`.
- **`data-source/kinds/postgres.test.ts`**
  - `require` is refused, and the message names `verify-full` and `ca`.
  - PEM `ca` is accepted, both single and as a chain; a non-PEM or oversized value is refused.
  - The host refinements hold.

**plugin-sdk**

- **`manifest.test.ts`**: each of these throws its `PluginLoadError` code:
  - a bad plugin or local id → `invalid_manifest`;
  - an empty `when.attributeTypes` → `invalid_manifest`;
  - a duplicate local id within a kind → `duplicate_id`;
  - the result is frozen shallowly, and its zod schemas still `parse` and convert (`toJSONSchema`).
- **`app.type-test.ts`**: compiled by typecheck and never run. Each case below carries `// @ts-expect-error -- <reason>`:
  - a declared view type, panel, field type or connectable kind missing from the bindings;
  - a missing core field type in core-fields' bindings (the literal-id case, §5.7);
  - an undeclared id in the bindings;
  - `panels` bound when the manifest declares none;
  - a mistyped options prop (the board's `options.groupBy` is `string`);
  - `api.fieldTypes.bind("undeclared", {})` and `api.templates.bind("undeclared", …)`;
  - a panel in `home.main` with a `when`; a slot that isn't a `SlotId`; an icon that isn't an `IconName`; `requiresAnySecret` naming an undeclared secret;
  - `ctx.settings.maxResults` typed for web-search;
  - `meta: { update: [] }` on a plugin's `mutationOptions` (the SDK's `MutationMeta` augmentation reaches plugin packages).

**bundled-plugins**

- **`bundled.test.ts`**
  - Ids are unique, and listed in display order with core first.
  - `IN_APP_PLUGIN_IDS` equals `["core-views"]` (pinned with `deepEqual`).
  - Every **panel** options schema parses `{}`; every view-type options schema converts to JSON Schema (`kanban/board` requires `groupBy`).
  - Full ids are pinned to lists, because ids are API (customization R9, O4): the panel ids, and every type id (the 15 bare core field types, `ai-enrich/ai`, `table`, `kanban/board`, `managed`, `postgres`). A removed or renamed id fails the test.
  - Every plugin that owns a bare type id is `core`.
- **`boundaries.test.ts`**: reads `plugins/*/package.json` and checks:
  - every directory is in `BUNDLED_MANIFESTS`, and every manifest is either a package or a `src/core/*` module;
  - `./manifest` is exported;
  - `./server` exists exactly when `BUNDLED_SERVERS[id] !== null`, and `./app` exactly when `BUNDLED_APPS[id] !== null`; an in-app id never has `./app`;
  - dependencies stay within the allowed set (§1.1): `react` and `@tanstack/react-query` only as peers, `react-dom` only as a devDependency, `@base-ui/utils` allowed;
  - a regex scan finds no forbidden import (belt and braces with the lint);
  - `.call(` appears in plugin sources only as `orpc.agent.token.call(` (§2.8).
- **`data-source-kinds.test.ts`**
  - Each `DATA_SOURCE_KIND_IDS` entry is contributed exactly once, by a core plugin.
  - Every connectable kind has an app binding.

**service**

- **`plugins/registry.test.ts`** (rewritten)
  - It loads all 13 plugins in bundled order.
  - `fieldTypes` holds the 15 core ids owned by `core-fields`, plus `ai-enrich/ai` as an overlay type.
  - Two `createPluginRegistry` calls don't interfere with each other, and the app registry never sees test types.
  - Each load code fires once (`bad_options_schema` for a panel whose options don't parse `{}`, but not for a view type with a required option).
  - The registry is frozen shallowly; after load, every options schema still parses and converts.
  - `createPluginRegistry(manifests, servers)` refuses a server entry built from another manifest object (`invalid_manifest`) and a declared template that no server binds (`unbound_contribution`).
  - The old tests `:67-125` are deleted.
- **`plugins/runtime.test.ts`**
  - The manifest uses zod settings.
  - Composition is `onWorkspaceEvent((e) => dispatchWorkspaceEvent(e, options))`.
  - Saving settings on an untouched plugin leaves `enabled` NULL; this reads the database.
  - `setEnabled(false)` then `setEnabled(true)` stores booleans, and `followsDefault` turns false.
  - `setEnabled` on a core plugin is BAD_REQUEST and stores nothing.
  - A plugin that is off gets `state: "disabled"` without a readiness call; a status check that would throw is never called.
  - A bad stored key falls back with one warning and keeps the other keys.
- **`plugins/plugin-settings.test.ts`**: fallback key by key; an undeclared key; an invalid value names the `.meta` title; `null` resets.
- **`plugins/first-party.test.ts:66-119`**: 13 plugins with `state`, `stateMessage` and `tier`.
- **`plugins/event-dispatch.test.ts`, `runs/engine.test.ts`**: test manifests move to v2.
- **`deadline.test.ts`** (merged): a signal plus grace; ms with `onExpire` called first; a custom `error`; settling first leaves no timer.
- **`crm/field-types.test.ts`**
  - Every `CORE_ATTRIBUTE_TYPES` id is bound, with the managed column from the ARCHITECTURE table.
  - The value cases.
  - `""` clears non-text values and is kept for text and long text.
  - Config defaults: USD, max 5, unique options.
  - The AI config error reads "AI settings: Write a prompt."
  - `json` and `record_reference` are not sortable.
  - `core_only` and `unknown_action` fire.
  - A test that `core-fields` declares exactly `CORE_ATTRIBUTE_TYPES`.
- **`crm/view-types.test.ts`**: `bad_options_schema` for a nested or defaulted ref; a view type whose options require a field loads (no `{}` rule); the `describeViewType` JSON Schema.
- **`crm/views.test.ts`** (DB)
  - A table is the default view type.
  - A board stores `groupBy` as an id; `groupBy: "notes"` gets a BAD_REQUEST that names the select fields; an object with no select field is BAD_REQUEST.
  - Board → table → board restores the options, and an options patch merges.
  - Deleting Stage drops `groupBy` on read, and renaming still works.
  - With kanban off: create is refused, an existing board can still be renamed, switching to a board is refused, and `objects.get` reports the board's `typeState: "plugin_off"`; a view of a type no plugin declares reads `unknown`.
  - `views.reorder`: the order applies to `objects.get`; a missing or extra view is BAD_REQUEST `list-changed`; another member's personal view keeps its position.
  - Personal views:
    - another member gets NOT_FOUND from `objects.get`, `describe`, `records.list({ viewId })` and `views.update`;
    - the last shared view can be neither deleted nor made personal;
    - removing the member cascades their views;
    - an API key acting for the owner sees them.
- **`crm/records.test.ts`, `connected-records.test.ts`** (DB), for `group`:
  - managed `eq`;
  - `null` catches empty and removed options;
  - an `or` view filter is honoured;
  - an overlay select works on a connected object;
  - a non-select field, or a value that isn't an option, is BAD_REQUEST;
  - each group has its own total;
  - a count delayed past 5 s returns rows with `total: null`.
- **`datasource/postgres/compile.test.ts`**: nested groups compile with bound parameters.
- **`crm/layouts.test.ts`** (DB)
  - Defaults at revision 0 for each surface.
  - `everyone` then `me` with `setBy`/`hiddenBy`/`optionsFrom`; a second member sees only `everyone`.
  - A stale write is CONFLICT `layout-changed`; of two concurrent revision-0 inserts, exactly one wins (`Promise.allSettled`).
  - A `reset` op (whole layer and one id) is a new revision; a reset of an uncustomized layer writes nothing; history kinds and actor names.
  - Restore creates a new revision; restoring a pruned version is NOT_FOUND; 52 writes keep 50.
  - Cascades: `removeMember` and `leave` delete the member's layers; `objects.delete` deletes its record layouts.
  - A record layout read by slug and by id answers the same layout; `Layout.object.slug` is set.
  - Isolation: another workspace's object is NOT_FOUND; a keyless object is BAD_REQUEST.
  - With a test registry holding a panel plugin: turning it off keeps the document entries and marks the sections `plugin_off`; turning it back on restores them.
  - `configure` with a slug stores the id; a deleted attribute is dropped on read.
  - `me` with a plugin context is FORBIDDEN.
- **`crm/objects` reorder**: the order applies to `listObjects`; a missing or extra object is BAD_REQUEST `list-changed`.
- **`crm/templates.test.ts`**
  - The bundled templates validate.
  - Fixtures fail `bad_template` for: bound objects whose slugs differ from the declared list, a duplicate slug, a forward reference, a json field, an unknown field in a view, a duplicate row key, and an unknown view type.
  - Every sample value passes `parseFieldValue`.
- **`crm/bootstrap.test.ts`** (DB)
  - (W1-P, `:98-105`) every plugin is on in a new workspace: `isEnabled(manifest, { enabled: null, … })` is true for each (no `defaultEnabled`).
  - Each object gets "All …"; Deals also gets "Pipeline" (`kanban/board` by stage).
  - Samples come to 3/4/3; people point at the sample companies.
  - A failure still leaves nothing behind (`:66-120`).
- **`crm/capabilities.test.ts`**: json and reference columns are unsortable.
- **`routers/contract-inputs.test.ts`**: the layout refinements; `listChanged` data on `attributes.reorder`; the `createViewInput` defaults; the bounds of `group`.
- **`workspace/access-table.test.ts`**: six new rows; the walk recurses into `oneOf`.
- **`agent-tools/agent-surface.test.ts`**: `AGENT_TOOLS.length` is 70 (`:153`) and `excluded.size` stays 10; the `writeOnlyPaths` walk recurses into unions (W1-D).
- **`agent-tools/presenters.test.ts`**
  - The compact `layouts_get` (slugs, `hiddenBy`, `optionsFrom`, `optionsSchemas`).
  - `presentView` (with `typeState` only when not `available`).
  - `plugins_list` for the bundled registry stays under 60,000 characters. If this trips, `plugins.list` returns a summary without schemas (DTO-only).
- **`agent-tools/call.test.ts`**
  - A records-only key gets FORBIDDEN naming `schema:write` on `layouts_update`.
  - The copilot's `views_create` builds a board by stage in one call.
  - `objects_get` presents `type` and `options.groupBy: "stage"`.
  - `views_update` to a table and back restores the board.
- **`mcp/server.test.ts`**: the instructions line.
- **Data sources**
  - `datasource/kinds/kinds.test.ts`
  - `postgres/connect.test.ts`: `verify-full` + `ca`; an IP literal + `ca`; `disable` in production.
  - `postgres/tls.test.ts`, using `testing/tls-server.ts` and `testing/tls/*`. The `openssl` command that regenerates the certificates is in its comment.
  - The conformance suite (§6.5).
  - `postgres/postgres-source.test.ts`, new cases:
    - a prove on a read-only handle waits for an in-flight delete;
    - a count honours its own timeout;
    - relative dates count from the query's `now`;
    - the hook's result is returned, and a throwing hook rolls back.
  - `routers/data-sources-router.test.ts`
    - Create stores no password in `connection`; `secrets` opens to `{password}`.
    - The DTO's `connection` is null for a key without `credentials:manage`.
    - `updateConnection` without a password is a validation BAD_REQUEST, and so is `sslMode: "require"`.
    - `update` and `delete` on the workspace database are refused.
    - `secretVersion` bumps and the old source is evicted.
  - A managed outage answers SERVICE_UNAVAILABLE.
  - `team.test.ts`: deleting a workspace calls `releaseSource`.

**plugins**

- **`core-fields`**:
  - the moved tests: `values.test.ts`, `app/format.test.ts`, `app/grid.test.ts` (widths and the json codec), `app/input-text.test.ts`;
  - new: `app/validate.test.ts`.
- **`kanban`**:
  - `columns.test.ts`: option order plus "No Stage"; `hideEmptyGroups`; `hiddenGroups` (an option value and `null` for "No Stage").
  - `move.test.ts`: `moveCardInPages` moves a card and adjusts totals, and a snapshot restore works.
- **`ai-enrich`**: `value` refuses a non-number for a number output and a non-option for a select; the shape of the config form value.
- **`core-record`**: `fieldsToShow`.
- **`core-home`**: `steps` by role (no copilot step).
- **`core-nav`**: `visibleObjects` (by slug; an unknown slug is ignored).
- **`copilot`**: `turn-context.test.ts` (`page`, sections cap); `tool-display.test.ts` (layout tool titles); the `layout-approval` diff builder (with `keepOptions`); `copilot-markdown.test.tsx` (moved; `renderToString` from `react-dom/server`, a devDependency); `thread-tokens.test.ts` (moved).
- **`postgres-source`**: `connection-draft.test.ts` (nested input; errors at `["connection", field]`; a blank `ca` becomes null); `summarize.test.ts`.
- **`web-search`**: `manifest.test.ts` (JSON Schema `type: "integer"` with min and max).
- **`copilot-instructions`**: `instructions.test.ts` takes a typed object.

**web (node:test)**

- **`plugins/registry.test.ts`**
  - `PLUGIN_APPS` keys equal the bundled ids.
  - The runtime twin of `AppBindings`: for every bundled manifest, every declared field type, view type, panel and connectable kind has a binding in `PLUGIN_APPS`, and no binding names an undeclared id. `createAppRegistry` itself never throws (a crafted input with a missing binding yields `null` for that id).
  - `fieldType("ai-enrich/ai")` has a `Cell`, an `Editor` and a width; every core id has a binding.
  - `actionForm("web-search","find-records")` is set.
  - `viewType("kanban/board")` returns the same lazy component twice; `viewType("table").Component` is `TableView` itself (eager).
  - Every bundled panel has a component (core-tier eager, the dock and evidence lazy); an unknown id is null.
- **`components/forms/json-schema.test.ts`**: `examples` becomes the placeholder; the attribute kind and `many` work; `blank: "reset"` sends null.
- **`components/app/command-items.test.ts`**
  - Groups and their order.
  - Actions appear only when `mayRun`; records only for a non-blank query.
  - Hrefs carry the slug.
- **`components/plugins/plugins-needing-setup.test.ts`**: reads `state`.
- **`orpc/mutation-effects.test.ts`**
  - The new entries hold to the access meta (`views.reorder` included).
  - `layouts.update` writes its answer into the `layouts.get` read of its target (a record layout keyed by slug), invalidates only that surface's history, and refreshes the surface's layouts on CONFLICT.
  - `plugins.setEnabled` refreshes layouts and `objects.get`.
  - `objects.delete` retires the record layout read by the slug it was called with.
- **`components/layout/draft.test.ts`**: the reducer; switching audience keeps the ops; the "Everyone" preview leaves out `me`; undo.
- **`orpc/agent-calls.test.ts`** (moved): effects are applied; `workspace_leave` navigates.
- **`components/records/view-config.test.ts`, `view-saves.test.ts`**: options live in the draft and are sent only when they change.
- **`page-context`**: the `page` and `sections` join and split; the provider supplies the SDK's `PageContextValue`.
- **`agent/lib/copilot-tools.test.ts`** (DB): the copilot's `views_create` for a board succeeds; `copilotLabel` reads "Create a view: deals · Pipeline" (`SUBJECT_FIELDS` order, `agent-catalog.ts:193-214`).
- **`lib/docs/catalog-tables.test.ts`** (W4-G): the docs use exactly `CATALOG_COMPONENTS` (now with `Slots`), and each renders.
- **Server-render parity** (Playwright 14): a second request to a page renders identical icons and role-gated controls on the server and after hydration, with no hydration warning.

### 8.2 MCP e2e (`apps/web/scripts/mcp-e2e/*`)

**Counts.** `mcp-e2e.ts:190` becomes `[70, 69, 24]` and `mcp-leg.ts:545` becomes `43` (each W2 cluster pins its own partial counts; the W2 fixup sets these, §4.1). The run still ends with "all 70 tools called".

**`scratch-database.ts:12-22`** (W1-D): `scratchConnection()` returns `{ database, host, kind: "postgres", password, port, sslMode: "disable", username }`.

**`mcp-leg.ts`**

- **Data-source steps** (`:131-184`, W1-D)
  - `data_sources_test_connection`, `data_sources_create` and `data_sources_update_connection` send the nested `connection`.
  - The result checks: `{ ok: true, server: string, warnings: array }`.
  - The owner reads `connection.host` without a `password`; the default key reads `connection: null`.
- **Plugin steps** (after `:125`, W1-P; then `runPlugins` `:380`)
  - `plugins_get { pluginId: "core-views" }` has `tier: "core"` and `state: "enabled"` (W1-P).
  - The contribution `{ kind: "viewTypes", id: "table" }` lands with W2-V, once `core-views` declares it.
  - `plugins_get { pluginId: "kanban" }` has `contributions[0].options.properties.groupBy["x-dataembed-attribute"].types` equal to `["select"]`, and `groupBy` is in `options.required`. This also lands in W2-V.
  - `plugins_set_enabled kanban false` makes the Pipeline view read `typeState: "plugin_off"` in `objects_get` (W2-V's step, run after the view steps).
  - `plugins_set_enabled { core-views, false }` fails, mentioning "built in".
  - `plugins_set_enabled kanban false`, then `true`, both succeed.
  - `plugins_update_settings { web-search, { maxQueries: 2.5 } }` fails, naming "Queries per run".
- **View steps** (step 2.3, W2-V)
  - `views_create { type: "kanban/board", options: { groupBy: "stage" } }` returns the presented `type`, `options.groupBy` and `url`.
  - In 2.4, `records_list { group: { attributeId: "stage", value: "won" } }` returns only Beta.
  - `views_update` to a table and back restores `groupBy`.
  - `groupBy: "notes"` gets an error that mentions `stage`.
  - A view created with `personal: true` is missing from the invitee's `objects_get`.
  - `views_reorder` puts the board first; `objects_get` lists it first; a call naming one view too few fails with `list-changed`.
  - Step 2.10 deletes both views.
- **`customizeLayouts(owner, made, leg)`**, after `buildSchema`
  - In W2-L it is a minimal version that calls its five tools on an empty catalog:
    - `layouts_get` on shell;
    - an unknown-id update gets `callFails`;
    - an update with `[{ op: "reset" }]` at revision 0 answers revision 0 (nothing written);
    - history comes back empty;
    - restore fails NOT_FOUND;
    - `objects_reorder` reverses the order, then restores it.
  - W4-E replaces it with the full flow:
    1. `layouts_get` (record): revisions 0; `record.aside` holds `fields` then `related`, `record.tabs` holds `activity`.
    2. Update `everyone` at revision 0 with: hide `related`; move `activity` to `record.aside` after `fields`. The result shows `hiddenBy: "everyone"`.
    3. The same call again fails with `/changed since it was read/`.
    4. Update `me` with: configure `fields` with `{ attributes: ["name","stage"] }`. The result shows slugs.
    5. History lists one entry by "K_owner".
    6. Update `everyone` (revision 1) with `[{ op: "reset" }]`, then restore `everyone` (revision 2, `to: 1`): Related is hidden again.
    7. On the shell surface, `me`: hide `core-nav/settings`.
    8. `objects_reorder` reversed shows in `objects_list`; then restore the order.

**`copilot-leg.ts`**

- **Re-scripted** (W1-D, O27; the mock fills only top-level fields)
  - "Call tools in parallel: data_sources_test, workspace_members" with `dataSource: "Workspace database"`: an open-world read asks first; approve it; the reply says "Used".
  - "Please ai_set_api_key" with `provider`, `model` and a typed `apiKey`: the card contains `MASK` and never the key; deny it.
- **Views** (W4-E; needs W3-T's Pipeline board)
  - Open `/<slug>/objects/deals?view=<Pipeline>` and assert `role="list"` columns Lead…Lost plus "No Stage".
  - `views_update … type: "table"`: approve, and the grid appears without a reload.
  - `… type: "kanban/board"`: the columns are back.
- **Layouts** (W4-E): on a record page, the member's copilot runs `layouts_get surface: "record" object: "<slug>"` without approval, and the reply says "Used layouts_get".
- **Copilot off** (W3-C): with the copilot plugin off, `agent.token` is FORBIDDEN.

### 8.3 Playwright runtime checks (W4-E runs them all; each cluster runs its own)

The dev server runs with `DATA_SOURCE_ALLOW_PRIVATE_HOSTS=true`. Sign in without a browser, as described in AGENTS.md.

1. **Plugins page.** Settings → Plugins shows the "Built-in" heading with 8 cards and no switches, and a "Plugins" section with 5 switched cards. Turn web-search off: a toast appears, the badge reads Off, and "On by default" disappears. Turn it back on.
2. **Workspace instructions.** On the copilot-instructions detail page, type text, Save and reload: the text persists. A member sees the form read-only.
3. **Command menu.** `Meta+K` opens it. Typing a company name shows it under Records, and Enter opens it. With a dummy Exa key, Actions → "Web search" opens its schema form, and Cancel closes it. At 390px the header button opens the menu full-screen.
4. **Board.** After sign-up, Deals has "All deals" and "Pipeline"; the board shows 3 sample deals.
   - Drag "Globex pilot" to Won: the change persists after a reload, and the record page shows Stage = Won.
   - Move a card with the keyboard (Space, ArrowRight, Space): the move is announced.
   - At 390px, "Move to" works, with no horizontal page scroll.
5. **Group-by and the plugin switch.**
   - New view → Board → the dialog offers Group by: Stage.
   - Delete Stage: the view shows the table with a notice and a picker. Re-create a select field: the board is back.
   - Turn Board views off: Pipeline renders as a table with a "Turn on" link, already in the server-rendered HTML (no flip after hydration). Turn it back on.
   - Hide the "Lost" column from the board's Columns menu: it stays hidden after a reload.
6. **Personal views and view order.** "Just me": a second member doesn't see it. "Share with everyone": they do. Drag the Pipeline tab before "All deals" (and Move left with the keyboard): the order persists after a reload and shows for the second member.
7. **Field editor.**
   - A Currency field in EUR shows €.
   - A Select with options edits in the grid.
   - Add an AI field: the record page shows its Cell plus "Edit value".
   - A Company reference: Enter in the grid opens the picker, and the record-page editor links and clears.
   - A JSON cell with invalid text toasts "Notes takes JSON".
8. **Record-page customization.** The default shows Fields then Related records in the aside and Activity as the one tab (O7). Customize, then:
   - drag Related into the tabs after Activity; hide Activity; configure Fields (uncheck one);
   - Just me → Save: the page updates without a reload, and the change survives a reload;
   - a second member sees the defaults;
   - the "Customized for you · Reset" chip restores them.
   - Everyone → Save: other members see it. History lists the change, and Restore works.
9. **Home and sidebar.**
   - Hide Get started for me. Move Recent activity above Objects for everyone.
   - Customize the sidebar: hide Settings (me) — the user menu's Settings item still opens settings; configure Objects to hide Deals; turn "Show side panel" off. The side-panel toggle disappears and ⌘J does nothing.
   - In Settings → Objects, Move Deals up: the sidebar and home follow.
10. **Conflict.** Two tabs edit the same layer: the second Save shows the conflict notice and re-applies the draft, and the next Save works.
11. **Evidence and the copilot.**
    - On a company with an AI field, "Add tab" offers "AI evidence", and placing it shows evidence.
    - An admin turns Copilot off: the dock and toggle are gone, and `agent.token` is refused.
12. **Data sources.**
    - The list shows "Workspace database · Built-in" and "Connect PostgreSQL".
    - Encryption offers exactly Verify and Off; the CA field shows only under Verify.
    - Test with the scratch database (Off) shows "PostgreSQL 1x.y".
    - Connect navigates to the source page, whose details show Password "Set (encrypted)" and Encryption "Off".
    - Saving a name edit needs no password. A host change without a password says "Enter the password…".
    - The Workspace database page has no Edit, Sync, Disconnect or Import.
    - The table picker shows `· int4`.
    - A member sees no connection details.
13. **Mobile (390px).** No Customize button; the aside sits above the tabs and the tabs scroll; the reset chip works; no page has horizontal scroll.
14. **Console, icons and hydration.** No console errors or hydration warnings anywhere, on a first and on a second request to the same page. The sidebar object icons are real SVG paths in the server-rendered HTML. Role-gated controls (Customize, Get started steps, "New object") render on the server as they do after hydration.

### 8.4 Docs (W4-G; each cluster leaves a docs TODO list in its PR notes)

- **`ARCHITECTURE.md`**
  - Packages (`:31-55`): `packages/bundled-plugins` and all 13 plugins.
  - Dependency direction (`:51-54`).
  - The data model:
    - `plugin_installation`: nullable `enabled`, composite primary key;
    - `layout` and `layout_revision`;
    - `view`: `type`, `owner_user_id`, `config.options`;
    - `data_source`: `connection`, `secrets`;
    - `attribute`: `source_type`.
  - Principles #1 (`:13-16`).
  - The "Attribute types" section (`:326-352`): declared by core-fields; references and options stay record-service semantics; `sortable`.
  - "Filters, sorts, paging": `group`; the count budget.
  - "Data sources" (`:410-463`):
    - the new tree;
    - a Kinds paragraph;
    - TLS and `ca`;
    - read-only proves need `pg_advisory_xact_lock_shared(bigint)`.
  - "Plugins" (`:465-563`):
    - a manifest v2 example and the id rule;
    - typed bindings (eager `Component` or lazy `load`, O38) and the host API (a stable host plus hooks, O31);
    - the registry and its `PluginLoadError` codes (only what `tsc` can't see);
    - templates declared in the manifest and bound on the server (O32);
    - the curated icon set (O22);
    - events, not hooks (and the direction for future rules);
    - `instructions.contribute`, with no skills and why;
    - data-source kinds;
    - the bundled list (replacing "Registries:" `:561-563`);
    - the deferred edge in `plugins/events.ts`.
  - A new section, "Layouts and slots":
    - the slot catalog table, generated from `SLOTS`;
    - surfaces and layers;
    - delta documents and resolution diagnostics;
    - ops and revisions;
    - the side panel (`shell.aside`: its first shown section; "Show side panel"), view types and their `Original` (the table), and the deferred `LayoutDoc.choices` (O5);
    - edit mode and agents.
  - "Agents": the layout tools; page context's `surface` and `sections`.
  - "Web app": the record page is an aside plus tabs; the shell aside; the records page renders view types.
  - "The web app's cache": layout effects; board moves pass `meta.updated`.
  - "Workspaces are set up as they are made" (`:749-754`): templates.
  - "Not in v1": add dashboards, the all-objects record layer, slot groups, options versioning and `plugins.query`; remove Kanban (`:890`).
- **`AGENTS.md`**
  - The tool count: 70 (`:261,277`).
  - The boundary rule and lint (`:324-326`).
  - The tree (`:377-383`).
  - Tests include `packages/bundled-plugins` (`:215`).
  - New "Adding a plugin" steps: a package with `./manifest`, an entry in `BUNDLED_MANIFESTS` and the server/app maps, then `pnpm verify`.
  - Runtime step 2: Customize, boards and views.
  - The Pipeline board in the "no db:seed" paragraph.
  - The e2e paragraph: copilot leg masking through `ai_set_api_key`.
- **`CLAUDE.md`, Structure (`:35-37`)**
  - the plugin-sdk exports (`./errors`, `./contributions/*`);
  - `packages/bundled-plugins` (the composition root);
  - the 13 plugins (core-views' table binding is in-app);
  - `packages/contract/src/layout` and `plugin/slots.ts`;
  - the service's `src/datasource` (kinds, Postgres reader and writer);
  - one line: "plugins import only plugin-sdk, contract, ui, datagrid (lint-enforced)".
- **`apps/web/content/docs/`** (bump `lastModified` on each)
  - New `customize.mdx`, added to `meta.json` after objects-and-fields.
  - `plugins.mdx`:
    - Built-in vs default plugins;
    - writing a plugin with the v2 manifest (zod settings with `.meta`, `contributes`, `definePluginApp` with exhaustive bindings, `useHost`/`FieldValue`/`RecordLink`, `api.fieldTypes.bind`);
    - "Panels and slots", with the generated `<Slots />` table;
    - view types and templates;
    - data-source kinds;
    - remove the settings-types paragraph (`:93`) and `SettingsPanel` (`:181`).
  - `objects-and-fields.mdx`: view types, boards, personal views, `group`, object order, field types as a built-in plugin.
  - `data-sources.mdx`:
    - the CA in step 2 and "encryption" in step 3;
    - the Encryption table (Verify, Off) replacing "SSL modes" (`:53-60`);
    - the grant `pg_advisory_xact_lock_shared(bigint)`;
    - "What dataembed stores".
  - `agents.mdx`: tool counts, layout tools, `state`/`stateMessage`, and the example "make a board of deals by stage".
  - `getting-started.mdx:11,19`.
  - `index.mdx:14`.
- **Generated catalog.** `apps/web/src/lib/docs/catalog-tables.ts` gets `slotsTable()`, `components/docs/catalog-tables.tsx` gets `Slots`, `apps/web/src/lib/docs/catalog-components.ts:7` gains `"Slots"` in `CATALOG_COMPONENTS`, and `catalog-tables.test.ts:160-170` expects it. The agent-tool tables regenerate from the contract.
- **Counts and versions.** `agents.mdx:102`: 70 / 24 / 42 (§4.1); `AGENTS.md:261,277`: 70; `AGENTS.md` and `ARCHITECTURE.md` state that dataembed's own database needs PostgreSQL 15+ (O23).

### 8.5 Grep gates (W4-S, in the PR checklist)

Each command must return nothing, or only the allowed hits listed. The patterns are narrow on purpose: each one names only what this work removes, so legitimate code (`SettingsPanel` the settings layout component at `settings-nav.tsx:132`, `pg_catalog.pg_type` in `introspect.ts:175`, `split("/")` on paths in `site-link.tsx:13`, `openapi-spec.ts:35`, `lib/agent/accept.ts:69`, `og/pages/[...slug]/route.tsx:23`) never matches.

- `rg -n '"record_reference"|isCoreAttributeType|CORE_TYPE_META' apps/web/src --glob '!*.test.*'` (test fixtures may name the type).
- `rg -n 'kind === "(managed|postgres)"|kind !== "(managed|postgres)"|\bpgType\b|"pg_type"|attribute\.pg_type|DataSourceAdapter|beforeCommit|adapterFor|closeDataSourcePool' packages apps plugins`. Allowed hits: `datasource/kinds/**`, `crm/bootstrap.ts`, and `pgTypeInfo` in `datasource/postgres/*`.
- `rg -n --type ts '"require"' packages apps plugins --glob '!*.test.*'` (the refusal tests in `kinds/postgres.test.ts` and `data-sources-router.test.ts` keep it).
- `rg -n 'AppIcon|getAppIcon|registerFieldType|unregisterPluginFieldTypes|startPluginEventDispatch|defaultEnabled|SettingDescriptor|getPluginApp\(|PluginSettingsPanelProps|attributesChangedData|copilot-store|PLUGIN_SERVERS|resolveFieldType|ExclusivePanelProps|SurfaceSlotId|layouts\.reset|inWorkspace' packages apps plugins`
- `rg -n '\.type\.(split|includes|startsWith)\(|startsWith\(`\$\{plugin' apps/web/src plugins packages/service/src`, for ad-hoc type-id parsing.

---

## 9. Implementation plan

### 9.0 Rules for every cluster

**Base and isolation**

- One worktree per cluster, branched from the integrated result of the previous wave. Wave 1 starts from `126bd9b`.
- One exception, stated where it applies: W3-C branches from integrated W2 **plus merged W3-H** (it reuses W3-H's shell prefetch in `[workspace]/layout.tsx`).
- Each worktree uses its own database: `POSTGRES_URL` and `TEST_POSTGRES_URL` point at `dataembed_<cluster>`, which the cluster pushes fresh.

**Cluster gate** (on the cluster's branch, before handing it back)

- `pnpm install`, then `pnpm verify` (typecheck, lint, format, test) and `pnpm -F db push:check`.
- `pnpm build`, and `pnpm -F @repo/web build:eve` when the cluster touches `apps/web/agent`, the copilot, `@repo/service` or plugins.
- The Playwright checks from §8.3 that the cluster owns.
- The MCP e2e is not part of a cluster gate (it runs at wave integration), so a count that only the e2e asserts is written once, by the cluster named for it, at its final value.

**Wave integration gate**

- The orchestrator merges the clusters in the order listed for the wave.
- It applies the wave's integration fixups (below), re-runs `pnpm install` so the lockfile is regenerated rather than hand-merged, then runs every cluster gate.
- It also runs the MCP e2e (`pnpm -F web mcp:e2e`, which must call every tool) and the Playwright checks for that wave.
- The next wave starts only once this gate is green.

**Seed files**

- A seed file is a small, dependency-free contract file that two or three Wave-1 clusters create byte-identical, exactly as §2 gives it, so git merges it with no conflict.
- The seeds are `packages/contract/src/icon.ts` (W1-P, W1-D, W1-U; with the identical `lucide-react` devDependency line in `packages/contract/package.json`), `packages/contract/src/crm/field-type-schema.ts` and `packages/contract/src/data-source/kind.ts` (W1-P, W1-D). `icon.test.ts` is W1-P's alone.

**Ownership**

- Each file has exactly one owning cluster per wave.
- A file listed as **shared** gets disjoint hunks; the wave's merge order is the edit order, and the fixup list names how each conflict resolves (almost always: keep both sides' import lines).
- A cluster never reformats lines it doesn't own.

**Deferred edits**

- When a cluster needs a change in a file another cluster owns in the same wave, it does not make the change.
- It records the change in its PR notes, and the integration fixup applies it.

**Intermediate states** — exactly these, all gone within this PR:

1. **Wave 1:** core field types are built from service code under `pluginId: "core-fields"`, and the `core-fields` manifest declares none. W2-F removes this.
2. **Waves 1–2:** skeleton plugins whose manifests declare `contributes: {}` (`core-record`, `core-home`, `core-nav`, `copilot`, `crm-starter`, `kanban`, `postgres-source`, and the `src/core/` modules `core-views`, `managed-source`), with `core-views`' empty app binding (`definePluginApp(manifest, {})`). They are valid plugins that add nothing; each is filled by the cluster named in §2.5's table (W2-V, W2-D, W3-*).
3. **Wave 2:** the minimal `customizeLayouts` e2e step runs on an empty catalog. W4-E replaces it.
4. **Wave 2:** the copilot's dock files (`copilot-panel`, `copilot-toggle`, `copilot-store`) stay wired while the new shell-aside host files (`shell-aside-store`, `shell-aside`, `aside-toggle`) exist unwired. W3-C wires the new ones and deletes the old.

- No other placeholder or shim is allowed.

### Wave 1: foundations (parallel; base `126bd9b`; merge order W1-P, W1-D, W1-U)

| Id       | Title                                        | Size |
| -------- | -------------------------------------------- | ---- |
| **W1-P** | Plugin platform core and the host            | L    |
| **W1-D** | Data-source kinds (backend + in-place forms) | L    |
| **W1-U** | UI kit, icons and shared counts              | M    |

**W1-P: Plugin platform core and the host**

- **Owns.**
  - **Contract:**
    - `plugin/{type-id,when,slots}.ts` (with tests), `crm/attribute-ref.ts` (with test), `procedure-access.ts` (with test, moved from `apps/web/src/orpc/`), `icon.test.ts`;
    - `plugin/plugin-schema.ts`, `plugin/plugin-contract.ts` (descriptions);
    - `object/object-schema.ts` (`objectIconSchema`, the `slugSchema` export), `object/object-contract.ts:110`;
    - `crm/attribute-schema.ts` (the `pluginAttributeTypeSchema` hunk; shared with W1-D);
    - `index.ts` (`CallContext`);
    - the seeds.
  - **`packages/plugin-sdk/**`**, all files (manifest, server, app with `MutationMeta` and the hooks, errors, contributions, testing, the two re-exports removed), except `testing.ts:29` (W1-D's line; shared).
  - **`packages/bundled-plugins/**`** (new): `manifests.ts`, `server.ts`, `app.ts` (every entry on its own line), `src/core/{core-views,managed-source}.ts` (identity only), `bundled.test.ts`, `boundaries.test.ts`.
  - **Plugins:**
    - new skeleton packages `plugins/{core-fields,core-record,core-home,core-nav,postgres-source,crm-starter,kanban,copilot}`, each with `package.json`, `tsconfig.json` and a `src/manifest.ts` holding its identity from the §2.5 table, `contributes: {}` and `./manifest` only;
    - migration of `plugins/ai-enrich` (manifest v2 with `fieldTypes: [ai]`, `bind`, the app's `fieldTypes.ai` with `grid.defaultWidth: 220`, `AiCell` and `AiConfigForm` on the new props (`context.object.id`, `value.plugin`), `./manifest`, its instructions note, and the three imports of the removed SDK re-exports repointed to the contract), except `src/testing/fixtures.ts:13` (W1-D's line; shared);
    - the two web call sites those props reach: `PluginCell` in `components/records/grid-cells.tsx` and the plugin `ConfigForm` branch in `components/fields/field-editor-sheet.tsx` (shared with W1-U's icon lines);
    - migration of `plugins/web-search` (zod settings, typed `ctx.settings`, delete `settings.ts`);
    - migration of `plugins/copilot-instructions` (zod settings, typed instructions, delete `app.tsx`).
  - **Service:**
    - `src/plugins/**` (registry, installation-store, plugin-settings, plugin-info, readiness, runtime, events, event-dispatch, context, and all their tests);
    - `crm/field-types.ts` (`RegisteredFieldType`, `toRegisteredFieldType`; core types are built from the module's existing table plus `CORE_TYPE_META` under `pluginId: "core-fields"`; the global map and the loop are deleted), except its `ManagedDdlType` import line (W1-D; shared);
    - new `crm/view-types.ts` (`RegisteredViewType`, `toRegisteredViewType`) and new `crm/templates.ts` (`RegisteredTemplate`);
    - every `resolveFieldType`/`getPlugin` caller, switched to `registeredFieldType` (§4.4): `crm/attributes.ts:23-24,54-63`, `crm/capabilities.ts:12,68`, `crm/views.ts:25,36`, `crm/records.ts:51,199-205` (shared with W1-D), `crm/managed-objects.ts:240-246` (shared with W1-D), `plugins/plugin-info.ts:16,55`, `plugins/installation-store.ts:42`;
    - `runs/engine.ts` (`isEnabled`, at `:374,583,664`) and the v2 test manifests in `runs/engine.test.ts`;
    - `crm/bootstrap.test.ts:98-105` (every plugin on in a new workspace; shared with W1-D);
    - `package.json`.
  - **DB:** `plugin_installation`.
  - **Web:**
    - `src/plugins/{registry,plugin-host-provider,create-object-provider,contribution-boundary,core-views}.ts(x)` (with the registry test);
    - `components/fields/{field-value,field-input}.tsx` (first version, built on today's code);
    - `orpc/agent-calls.ts` (with its test moved from `copilot-writes.test.ts`), and the trimmed `components/copilot/copilot-writes.ts`;
    - `orpc/mutation-effects.ts` (imports `MutationMeta` from the SDK; the local type and augmentation go);
    - `orpc/procedure-access.ts` and its test (deleted: moved), with `settings/ai/page.tsx` and `components/team/workspace-general.tsx` repointed;
    - `hooks/use-may-call.ts` (keeps `useIsWorkspaceAdmin`, built on the SDK's `useWorkspaceRole`) and the `useMayCall`/`useMayCallOnceKnown` import lines of its 11 callers; four of those lines are shared (`components/data-sources/{data-source-list,data-source-detail}.tsx` with W1-D, `components/records/use-column-menu.tsx` and `components/objects/object-settings.tsx` with W1-U);
    - `components/app/{page-context.tsx,sidebar-navigate.ts}` and the `usePageContext` import lines in `components/copilot/{copilot-chat,thread-conversation}.tsx`;
    - `components/app/app-sidebar.tsx` (lifts `CreateObjectDialog` and `SidebarNavigate` out; shared with W1-U's icon lines);
    - `[workspace]/layout.tsx` (mounts `PluginHostProvider` and `CreateObjectProvider` in the signed-in branch);
    - `components/plugins/*`, `settings/plugins/_components/*` and `components/forms/json-schema*`;
    - the parser lines in `records/use-plugin-runner.ts:22`, `records/record-columns.tsx:47` (shared with W1-U) and `record/record-view.tsx:220` (shared with W1-U);
    - `apps/web/package.json` (`@repo/bundled-plugins` and `react-error-boundary` in; the three `@repo/plugin-*` out).
  - **Repo:** `oxlint.config.ts` (the plugins override; shared with W1-D), `pnpm-workspace.yaml` (the `react-error-boundary` catalog entry).
  - **E2E:** `scripts/mcp-e2e/mcp-leg.ts` (the plugin steps; shared with W1-D's data-source steps; the kanban options assertion waits for W2-V).
- **Provides.** Everything in §2.1 (except data sources), §2.4, §2.5, §2.6 (registry, installation, settings) and §2.7 (registry, host, boundary); `appRegistry`; the stable `PluginHost` and the SDK hooks; `PluginLoadError`; `MutationMeta` in the SDK.
- **Acceptance.**
  - All 13 plugins load in bundled order; `createPluginRegistry(manifests, servers)` raises each load code in its test.
  - `PluginInfo` v2 is served (`state` is the on/off truth; field types are contributions).
  - A core plugin refuses `setEnabled`. Saving settings leaves `enabled` NULL.
  - Settings → Plugins shows the Built-in section (8) and the Plugins section (5). Settings use zod and `JsonSchemaForm`. `ctx.settings` is typed in web-search.
  - The type tests fail on a wrong binding, a `when` outside a record slot, a bad icon and an undeclared secret.
  - Role-gated controls render identically on the server and after hydration (the SDK's `useMayCall` suspends on a prefetched `workspace.get`).
  - The lint rejects a probe import from `plugins/**` into `@repo/service`; remove the probe before the PR.
- **Tests:** §8.1 contract (type-id, icon, when, attribute-ref, slots, procedure-access), plugin-sdk, bundled-plugins (`bundled`, `boundaries`), service registry, runtime, settings, first-party and bootstrap `:98-105`, web registry, forms and plugins-needing-setup. Playwright 1 and 2.

**W1-D: Data-source kinds**

- **Owns.**
  - **Contract:** `data-source/**` (the `kind.ts` seed, `kinds.ts`, `kinds/*`, `data-source-schema.ts`, `data-source-contract.ts`, tests and fixture); the `icon.ts` and `field-type-schema.ts` seeds; the `sourceType` renames in `crm/attribute-schema.ts` (shared with W1-P), `crm/view-schema.ts` (with its test) and `workspace/describe-schema.ts`; `agent-catalog.ts` (with its test: `writeOnlyPaths` walks unions).
  - **Fixture lines in W1-P's files** (shared): `plugin-sdk/src/testing.ts:29` and `plugins/ai-enrich/src/testing/fixtures.ts:13` (`sourceType`).
  - **DB:** `data_source`, `attribute.source_type` and the `ssl_mode` enum.
  - **Service:**
    - `src/datasource/**` (all of §6.2, including the recursive `SourceFilter` and the `compileFilter` recursion, with their tests);
    - `src/semaphore.ts`;
    - `crm/{sources,data-sources,dto,metadata,import,bookkeeping-recovery,bookkeeping,bookkeeping-plan,overlay,errors}.ts`, `crm/records.ts` (all but W1-P's lookup lines; shared), `crm/objects.ts` (`scanKey`, `plainTypeOf`), `crm/managed-objects.ts` (`managedSchemaOf`, `sourceType`; shared with W1-P), `crm/bootstrap.ts` (`createManagedSource`), `crm/team.ts` (`tearDownSources`), `crm/sample-data.ts` (the insert call), with `crm/adapters.ts` deleted;
    - `crm/field-types.ts`, the `ManagedDdlType` import line only (shared with W1-P);
    - `agent-tools/presenters.ts` (`presentColumn`);
    - `routers/data-sources-router.ts`;
    - `testing/{connected-source,people,workspace-fixture,tls-server}.ts` and `testing/tls/*`.
  - **Tests and fixtures that name the renamed or removed APIs** (Wave 1): `crm/{bookkeeping,bookkeeping-connection,bookkeeping-order,bookkeeping-recovery,key-designation,source-functions,team-flow,capabilities,connected-records,import}.test.ts`, `crm/bootstrap.test.ts` (its `managedSchema` lines; shared with W1-P), `datasource/**/*.test.ts`, `routers/{data-sources-router,api-key-access}.test.ts`, `workspace/{access-middleware,membership,access-table}.test.ts` (the last with the `oneOf` walk), `agent-tools/{call,agent-surface}.test.ts` (the data-source cases and the `writeOnlyPaths` walk); web `components/records/{grid-fields,view-config}.test.ts`, `lib/{attribute-types,format-value}.test.ts` and `orpc/mutation-effects.test.ts` (their `pgType` fixture lines), `components/data-sources/connection-draft.test.ts`.
  - **Repo:** `oxlint.config.ts` (the kinds fence; shared with W1-P).
  - **Web:**
    - `components/data-sources/**`, updated in place for nested inputs, TLS with CA, the neutral test result, `secretsSet` and `sourceType` (the `useMayCall` import lines in `data-source-list.tsx` and `data-source-detail.tsx` are W1-P's, and the `formatCount` import lines in `data-source-list.tsx` and `table-picker.tsx` are W1-U's; shared);
    - `components/objects/{object-settings,record-key-form}.tsx` (the `sourceType` lines; `object-settings.tsx` shared with W1-P and W1-U).
  - **E2E:** `scripts/mcp-e2e/{scratch-database,copilot-leg}.ts` and the data-source steps of `mcp-leg.ts` (shared with W1-P).
- **Provides.** `DATA_SOURCE_KINDS`, `DataSourceKindId`, `ConnectableKindId`, `SourceHandle`, `openSource`, `bindingOf(source, …)`, `SourceTypeMap`, the recursive `SourceFilter`, `ListQuery.now`, and `sourceType`.
- **Acceptance.**
  - The §8.5 data-source grep gate passes, apart from the allowed hits.
  - TLS: `require` is refused, and `verify-full` with a CA works against the test TLS server.
  - The conformance suite is green, including nested groups.
  - A slow count gives `total: null`.
  - Playwright 12, with the forms still in `apps/web`.
- **Tests:** §8.1 data-source tests (contract and service), and every test listed under Owns.

**W1-U: UI kit, icons and shared counts**

- **Owns.**
  - `packages/ui/src/components/{icon,tabs,toggle-group,kanban}.tsx` and `packages/ui/package.json` (`@repo/contract`, for the `IconName` type). Tabs and toggle-group come from `pnpm dlx shadcn@latest add tabs toggle-group`. Kanban is Dice UI's, adapted to Base UI the way `sortable.tsx:1-30` was; time-box it to half a day, and if that fails, record it so W2-V builds the board directly on `@dnd-kit`.
  - `packages/ui/src/hooks/use-debounced-value.ts`, moved from `apps/web/src/hooks/`, with its callers repointed.
  - `packages/datagrid/src/lib/data-grid-values.ts` (`formatPinnedDate`, `formatPinnedDateTime`, with a test).
  - **Contract:** the `icon.ts` seed; `text.ts` (`formatCount`, `countLabel`, with tests).
  - `apps/web/src/lib/format.ts` (drop `formatDate`, `formatDateTime` and `formatCount`) and every caller: the 4 date callers; `formatCount` in `home/home-view.tsx`, `record/related-records.tsx`, `objects/object-list.tsx`, `records/active-runs.tsx`, `records/records-header.tsx`, and the import lines in `data-sources/{data-source-list,table-picker}.tsx` (shared with W1-D); `countLabel`, moved out of `records-header.tsx`, in `records/object-records.tsx`.
  - Every `AppIcon`/`getAppIcon` user except the five W1-P and W1-D own (`settings/plugins/_components/{plugin-detail,plugin-list}.tsx`, `components/plugins/plugin-setup-notice.tsx`, `components/data-sources/{data-source-detail,table-picker}.tsx`): `app/app-sidebar.tsx` (shared with W1-P), `fields/{field-editor-sheet (shared with W1-P),field-type-picker}.tsx`, `home/home-view.tsx`, `objects/{icon-picker,object-list,object-settings (shared)}.tsx`, `record/{record-view (shared),related-records}.tsx`, `records/{grid-fields,object-records,record-columns (shared),records-header,reference-chip,use-column-menu (shared)}.ts(x)`. `grid-fields.ts:31,42` and `record-columns.tsx:119` use `iconComponent`.
  - `components/objects/icon-picker.tsx` offers `OBJECT_ICON_NAMES`.
- **Provides.** `Icon`, `iconComponent`, `Tabs`, `ToggleGroup`, `Kanban*`, `useDebouncedValue`, the pinned-date formatters, `formatCount` and `countLabel` in the contract.
- **Acceptance.** Icons render in the server HTML and match after hydration (Playwright 14, first and second request). The kanban primitive renders in a test page, which is not committed.

**W1 integration fixups**

1. Merge W1-P, then W1-D, then W1-U. In each shared file keep both sides' hunks: the import lines of `data-source-list.tsx`, `data-source-detail.tsx`, `table-picker.tsx`, `use-column-menu.tsx`, `object-settings.tsx`, `app-sidebar.tsx`, `record-columns.tsx`, `record-view.tsx`, `field-editor-sheet.tsx`; the hunks of `crm/{records,managed-objects,field-types}.ts`, `crm/attribute-schema.ts`, `crm/bootstrap.test.ts`, `plugin-sdk/src/testing.ts`, `ai-enrich/src/testing/fixtures.ts`, `mcp-leg.ts` and `oxlint.config.ts`.
2. Swap `AppIcon` to `<Icon name>` in the five files W1-P and W1-D own, then delete `components/app/app-icon.tsx`.
3. Re-run `pnpm install`.

### Wave 2: feature verticals (parallel; base = integrated W1; merge order W2-F, W2-V, W2-L, W2-D, W2-K)

| Id       | Title                                                 | Size |
| -------- | ----------------------------------------------------- | ---- |
| **W2-F** | Field types: core-fields, both halves                 | L    |
| **W2-V** | View types, kanban, personal views, view order, group | L    |
| **W2-L** | Layout engine, object order and host runtime          | L    |
| **W2-D** | Data-source plugins and the one deadline              | M    |
| **W2-K** | Command menu and settings sections                    | S    |

**W2-F: Field types**

- **Owns.**
  - **Plugins:**
    - `plugins/core-fields/**` (the manifest's literal `fieldTypes` array (§5.7), server bindings `SERVER_BINDINGS: Record<CoreAttributeType, FieldTypeServerBinding>`, `values.ts`, `config.ts`, the app bindings of §5.7, `./server` and `./app`, and tests);
    - `plugins/ai-enrich/**` (`Editor`, `value` bind, `output.ts`, config-form value shape).
  - **Bundled:** the `core-fields` lines in `bundled-plugins/src/{server,app}.ts` (shared, one line each).
  - **Contract:** `crm/{select-options,value-text}.ts`; `crm/attribute-schema.ts` (the deletions and `isVisibleAttribute`); `text.ts` (`listSome`); `record/record-schema.ts` (`referenceLabelOf` and `isAddressableRecordId`, appended; shared with W2-V); `plugin-sdk/src/contributions/field-types.ts` (if refined).
  - **Service:**
    - `crm/field-types.ts` (the core table removed), `crm/capabilities.ts` (sortable), `crm/attributes.ts` (`assertPluginEnabled`, `columnOnly`; shared with W2-L's `:285`);
    - `crm/filter-operators.ts`, `crm/import.ts:25`, `crm/errors.ts:79-80` and `crm/describe.ts:36` (the `selectOptionText` line; shared with W2-V);
    - `plugins/plugin-info.ts` (field types as contributions), with `crm/{field-types,capabilities}.test.ts`.
  - **Web:**
    - `components/fields/**` (with `select-options-editor.tsx` deleted);
    - `components/records/{record-columns,grid-fields,grid-field-cell,records-context,use-plugin-runner}.ts(x)` (the final `useGridFields`/`buildRecordColumns` signatures, §5.7), with `grid-cells`, `record-picker` and `reference-chip` deleted;
    - the call-site lines of those helpers and of `isVisibleAttribute` in `components/records/object-records.tsx` (`:41,118,135,143,181-188`; W2-V deletes the file, and the W2 fixup moves the edit into `table-view.tsx`);
    - `components/record/record-view.tsx` (`:32,198,250-263`: `FieldInput`, `isVisibleAttribute`), `related-records.tsx`, `activity-timeline.tsx` and `record-title.ts`, with `field-value-editor` and `input-text` (and its test) deleted;
    - `components/objects/object-settings.tsx:307-356` (shared with W2-L's import line) and `components/data-sources/table-picker.tsx:77-80`;
    - `components/plugins/use-plugins.ts`;
    - `lib/{attribute-types,format-value,record-values}.ts` and their tests, deleted;
    - `src/plugins/plugin-host-provider.tsx` (`fields.format` and `fields.type` from bindings).
- **Provides.** Field types as registry data; `FieldValue`, `FieldInput` and `fields.*` driven by bindings; the final grid helper signatures.
- **Acceptance.**
  - The §8.5 `"record_reference"` grep gate passes.
  - Adding a core type touches only `core-fields` and the contract; `app.type-test.ts` rejects a missing core id.
  - `json` and `record_reference` aren't sortable.
  - An AI value can be edited where `writable.update` holds.
  - Playwright 7.
- **Tests:** §8.1 field types (service, core-fields, ai-enrich, web registry field cases).

**W2-V: Views, kanban and view order**

- **Owns.**
  - **Contract:** `crm/view-schema.ts` (with test; `typeState`, `reorderViewsInput`), `record/record-schema.ts` (`group`; shared with W2-F), `workspace/describe-schema.ts`, `view/view-contract.ts` (`reorder`, descriptions), `record/record-contract.ts` (description); `plugin-sdk/src/contributions/{view-types,templates}.ts`.
  - **DB:** `view` (shared `drizzle-schema.ts` with W2-L).
  - **Service:** `crm/{views,view-types}.ts` (with `reorderViews` and `typeState`), `crm/describe.ts` (views; shared with W2-F), `crm/objects.ts:95-107,162` (shared with W2-L), `crm/records.ts` `listRecords` (`group`), `routers/views-router.ts` (`reorder`), `agent-tools/presenters.ts` (`presentView`; shared with W2-L), `workspace/access-table.json` (the `views.reorder` row; shared with W2-L), `agent-tools/call.test.ts`, `agent-tools/agent-surface.test.ts:153` (65 on this branch; shared with W2-L; the fixup sets 70), and the `crm/views.test.ts` and records `group` tests.
  - **Plugins:** `bundled-plugins/src/core/core-views.ts` (`contributes.viewTypes: [table]`, with `options: z.object({})`); `plugins/kanban/**` (with `./app`); the `kanban` line in `bundled-plugins/src/app.ts` (shared).
  - **Web:**
    - `src/plugins/core-views.tsx` (the eager table binding);
    - `components/records/{records-view,object-view,table-view,view-header,view-switcher,new-view-dialog,view-toolbar,records-empty-state,use-view-draft,view-saves,view-config}.ts(x)` (with tests), deleting `object-records`, `view-tabs` and `records-header`;
    - `orpc/mutation-effects.ts` (the `"views.reorder"` entry and its test case; shared with W2-L).
  - **Agent:** `agent/instructions.md:9`, `agent/lib/copilot-tools.test.ts`, and the view steps in `scripts/mcp-e2e/mcp-leg.ts` (shared with W2-L). The copilot-leg view steps wait for W4-E, which needs the Pipeline template.
- **Provides.** `View.type`/`typeState`/`personal`, `views.reorder`, `ViewTypeProps` final, `insertViewFromInput`, `group`, and the `kanban/board` type.
- **Acceptance.**
  - One `views_create` makes a board of Deals by stage.
  - Card moves persist; other columns don't refetch on a move.
  - With kanban off, the view is a table with a notice in the server HTML (`typeState`).
  - Personal views are invisible to others; view order persists and is shared.
  - Playwright 4 (with a board made by hand, since the template lands in W3-T), 5 and 6.
- **Tests:** §8.1 views (contract, service, kanban, web view-config/saves, copilot-tools).

**W2-L: Layout engine, object order and host runtime**

- **Owns.**
  - **Contract:**
    - `layout/**` (with tests), `error-data.ts`, `access.ts` (copy) and `agent-catalog.ts` (subjects and counted fields, `views` included, with the test);
    - `object/object-contract.ts` (`reorder`, the list description) and `object/object-schema.ts` (`reorderObjectsInput`);
    - `index.ts` (`layouts`);
    - `plugin-sdk/src/contributions/panels.ts`.
  - **DB:** `layout`, `layout_revision`, `layout_surface` (shared `drizzle-schema.ts` with W2-V), and the `drizzle-schema-auth.ts` comment.
  - **Service:** `crm/layouts.ts` (with test), `crm/objects.ts` (`reorderObjects`; shared with W2-V), `crm/attributes.ts:285` (`listChanged`; shared with W2-F), `routers/{layouts-router,objects-router}.ts`, `root-router.ts`, `agent-tools/presenters.ts` (`presentLayout`; shared with W2-V), `mcp/instructions.ts` (with the server test), `workspace/access-table.json` (five rows, with its test; shared with W2-V), and `agent-tools/agent-surface.test.ts:153` (69 on this branch; shared with W2-V).
  - **Web:**
    - `orpc/mutation-effects.ts` (with test; shared with W2-V);
    - `components/layout/**` (with `draft.test.ts`), including `shell-aside-store.ts`, `aside-toggle.tsx` and `shell-aside.tsx` as **new** host files behaving like `copilot-store.ts`, `copilot-toggle.tsx` and `copilot-panel.tsx`; the old copilot files stay wired into `app-shell` and `page-header` until W3-C (intermediate state 4);
    - `components/objects/object-settings.tsx` (the `listChangedData` import; shared with W2-F) and `components/objects/object-list.tsx` (Move up / Move down).
  - **E2E:** `scripts/mcp-e2e.ts:190` → `[70, 69, 24]` and `mcp-leg.ts:545` → `43` (the integrated totals: the e2e runs only at integration, §9.0), and the minimal `customizeLayouts` (shared `mcp-leg.ts` with W2-V).
- **Provides.** The `layouts.*` procedures and `objects.reorder`; `Slot`, `SlotTabs`, `LayoutEditorProvider`, `useLayoutEditor`, `LayoutEditorToolbar`, `CustomizeButton`, `CustomizedChip`, `ShellAside`, `AsideToggle` and `panelOptionsParser`.
- **Acceptance.**
  - The first task is a fresh push plus `push:check` with `NULLS NOT DISTINCT` and both `withRLS` tables. Apply the §3 fallback if the check loops.
  - Five tools are callable.
  - A test registry with a panel plugin goes through the full get, update (reset op included), conflict, restore and history cycle.
  - Layout writes put their answer in the cache; history and refusals are scoped by surface.
  - Settings → Objects reorders objects (Playwright 9's last step).
- **Tests:** §8.1 layouts (contract, service, web draft and effects, presenters, access table, MCP instructions), objects reorder.

**W2-D: Data-source plugins and the one deadline**

- **Owns.**
  - **Plugins:** `plugins/postgres-source/**` (with `./app`); `bundled-plugins/src/core/managed-source.ts` (`dataSourceKinds: [managedKind]`); the `postgres-source` line in `bundled-plugins/src/app.ts` (shared); `bundled-plugins/src/data-source-kinds.test.ts`.
  - **Web:** `components/data-sources/**` (generic pages, `connect-source-dialog.tsx`, deletions), except `table-picker.tsx`.
  - **Service:**
    - `src/deadline.ts` (with test);
    - the deadline call sites in `plugins/{readiness,runtime,event-dispatch,plugin-errors}.ts`, `runs/engine.ts`, `crm/bookkeeping.ts` and `datasource/postgres/{outcome,transaction}.ts`;
    - deletion of both old deadline modules and their tests.
- **Acceptance.**
  - `appRegistry.dataSourceKind("postgres")` binds.
  - The data-source pages name no kind.
  - The §8.5 data-source grep gate passes in `apps/web`.
  - Playwright 12 (now plugin-driven).
  - The deadline tests merge into one.

**W2-K: Command menu and settings sections**

- **Owns.**
  - `components/app/{command-menu.tsx,command-items.ts(+test)}`, and the mount, the provider and the mobile header's search button in `components/app/app-shell.tsx`;
  - the "Search ⌘K" button in `components/app/app-sidebar.tsx`;
  - `components/settings/settings-nav.tsx` and `contract/workspace/workspace-paths.ts` (`SETTINGS_SECTIONS` with `icon: IconName`).
- **Acceptance.** Playwright 3; `command-items.test.ts`.

**W2 integration fixups**

1. Merge W2-F, W2-V, W2-L, W2-D, W2-K, keeping both sides in the shared hunks: `record/record-schema.ts`, `crm/{describe,objects,attributes}.ts`, `agent-tools/presenters.ts`, `workspace/access-table.json`, `orpc/mutation-effects.ts`, `drizzle-schema.ts`, `mcp-leg.ts`, `object-settings.tsx`, `bundled-plugins/src/{server,app}.ts`.
2. `components/records/object-records.tsx` (modified by W2-F, deleted by W2-V): delete it, and apply W2-F's call-site changes there (`useGridFields(attributes)`, `buildRecordColumns` without `pluginTypeInfo`, `isVisibleAttribute` from the contract) to `table-view.tsx`.
3. `agent-tools/agent-surface.test.ts:153` → `70`.
4. Re-run `pnpm install`.
5. Add the W2-V `plugins_get kanban` options assertion to `mcp-leg.ts` if W2-V left it in its notes.

### Wave 3: UI plugins and surfaces (base = integrated W2; W3-R, W3-H, W3-T in parallel; W3-C after W3-H)

| Id       | Title                                                 | Size |
| -------- | ----------------------------------------------------- | ---- |
| **W3-R** | Record page: core-record and AI evidence              | M    |
| **W3-H** | Home and sidebar: core-home, core-nav, shell prefetch | M    |
| **W3-C** | Copilot plugin and side panel (after W3-H)            | L    |
| **W3-T** | Starter template: crm-starter                         | M    |

Merge order: W3-R, W3-H, W3-T, then W3-C (which already contains W3-H).

**W3-R: Record page**

- **Owns.**
  - `plugins/core-record/**` (with `./app`), plus the `core-record` line in `bundled-plugins/src/app.ts`;
  - `plugins/ai-enrich/src/{manifest.ts (panel),app.tsx (panels.evidence),app/evidence-panel.tsx}`;
  - `contract/record/record-title.ts`;
  - `components/record/record-view.tsx` (the surface);
  - `[workspace]/objects/[slug]/[recordId]/page.tsx` (the slug-keyed layout prefetch and the settled `workspace.get`, in parallel with `objects.get`);
  - deletion of `components/record/{activity-timeline,related-records,record-title}.ts(x)`.
- **Consumes.** W2-L's `Slot` and editor; W2-F's `FieldInput`, `FieldValue` and `fields.*`; W1-U's `formatCount`.
- **Acceptance.**
  - The default is the deliberate new arrangement (O7): Fields then Related records in the aside, Activity as the one tab.
  - Customize works; a throwing panel shows the crash chip.
  - The server HTML has the Customize button exactly when the hydrated page does.
  - Playwright 8, 11 (evidence) and 13 (record).

**W3-H: Home and sidebar**

- **Owns.**
  - `plugins/{core-home,core-nav}/**` (with `./app`), plus their lines in `bundled-plugins/src/app.ts`;
  - `components/home/home-view.tsx`, with `get-started.tsx` deleted;
  - `components/app/app-sidebar.tsx` (sections, Customize sidebar, the "Show side panel" switch, the `sections` slot);
  - `components/app/user-menu.tsx` (the permanent Settings item, O36);
  - `[workspace]/page.tsx` (home prefetch);
  - `[workspace]/layout.tsx` (the shell `layouts.get` prefetch and snapshot key, and the `sections` slot).
- **Acceptance.**
  - The home page and sidebar defaults are unchanged (minus get-started's copilot step).
  - Edits persist per layer; hiding the sidebar's Settings leaves the user menu's.
  - The object order flows to the sidebar and home.
  - Playwright 9, except the side-panel step (W3-C's branch has the dock; W4-E runs it).

**W3-C: Copilot plugin and side panel** (branches from integrated W2 plus merged W3-H)

- **Owns.**
  - `plugins/copilot/**` (with `./app`), plus its line in `bundled-plugins/src/app.ts`;
  - deletion of `apps/web/src/components/copilot/`;
  - `components/app/{app-shell,page-header}.tsx` (`aside` prop, `AsideToggle`);
  - `[workspace]/layout.tsx` (the `aside` prop only; W3-H's prefetch is already in its base);
  - `orpc/client.ts` (`inWorkspace` and the `client` export removed);
  - `packages/service/src/routers/agent-router.ts` (the guard, with its test) and `apps/web/agent/{channels/eve.ts,instructions.md}`;
  - `lib/ai-setup-copy.ts` (with test), moved to `packages/contract/src/ai/ai-setup-copy.ts`, with its web users repointed: `components/plugins/plugin-setup-notice.tsx`, `settings/ai/_components/model-settings.tsx`, `settings/plugins/_components/{plugin-list,plugin-detail}.tsx`;
  - `sameOriginPath`, moved from `apps/web/src/lib/paths.ts` to `contract/workspace/workspace-paths.ts`, with `(auth)/_components/next-path.ts` repointed;
  - `scripts/mcp-e2e/copilot-leg.ts` (the copilot-off check).
- **Acceptance.**
  - The dock renders through `shell.aside`, ⌘J works, and the toggle's server HTML matches its hydrated state.
  - With the copilot off, the dock and toggle are gone and `agent.token` is FORBIDDEN.
  - `build:eve` is green.
  - The layout approval card shows its diff.
  - Playwright 9's side-panel step, 11 (copilot off) and the mobile part of 13.

**W3-T: Starter template**

- **Owns.**
  - `plugins/crm-starter/**`: the manifest declaration `{ id: "sales", objects: ["companies", "people", "deals"], … }`, `src/sales.ts` (the body of §4.4, verbatim from `bootstrap.ts:31-51,109-141` and `sample-data.ts:28-108`; Deals gets `views: [{ name: "Pipeline", options: { groupBy: "stage" }, type: "kanban/board" }]`), `src/server.ts` (`api.templates.bind`), `./server`;
  - the `crm-starter` line in `bundled-plugins/src/server.ts`;
  - `service/crm/{templates,bootstrap}.ts` (with tests), with `crm/sample-data.ts` deleted;
  - the `validateTemplate` call in `plugins/registry.ts`.
- **Acceptance.**
  - A new workspace has Companies, People and Deals with 3/4/3 rows and the Pipeline board.
  - No template body is in a browser bundle (the client manifest carries slugs only).
  - Playwright 4 at sign-up.

**W3 integration fixups**

1. Re-run `pnpm install`.
2. Check that `IN_APP_PLUGIN_IDS` is still `["core-views"]` and that every `BUNDLED_SERVERS`/`BUNDLED_APPS` entry matches §2.5.

### Wave 4: finish (parallel; base = integrated W3; merge order W4-G, W4-E, W4-S)

| Id       | Title                   | Size |
| -------- | ----------------------- | ---- |
| **W4-E** | End-to-end and runtime  | M    |
| **W4-G** | Docs and generated docs | M    |
| **W4-S** | Dead-code sweep         | S    |

**W4-E: End-to-end and runtime**

- **Owns.**
  - `scripts/mcp-e2e/**`: the full `customizeLayouts`, plus the copilot leg's view steps (on the Pipeline board) and its `layouts_get` step;
  - running all of §8.3;
  - bug fixes found by those runs, in the owning files, each with a regression test. A fix never removes code W4-S is sweeping; W4-S rebases on W4-E.
- **Acceptance.** "all 70 tools called"; every Playwright check passes; no console errors or hydration warnings.

**W4-G: Docs and generated docs**

- **Owns.**
  - `ARCHITECTURE.md`, `AGENTS.md` and `CLAUDE.md`;
  - `apps/web/content/docs/**`;
  - `apps/web/src/lib/docs/{catalog-tables,catalog-components}.ts`, `catalog-tables.test.ts`, and `components/docs/catalog-tables.tsx` (`Slots`).
- **Acceptance.** Every item in §8.4; the docs build; counts match the catalog (70 / 24 / 42).

**W4-S: Dead-code sweep**

- **Owns.** Removals only, anywhere:
  - the grep gates in §8.5;
  - a scan for unused exports (`knip`, run from the scratchpad, never committed);
  - leftovers listed in §7;
  - confirming there are no re-exports;
  - the PR description section that maps the removed `adapter.test.ts` cases to conformance cases.
- **Acceptance.** Every grep gate is empty or shows only its allowed hits; `pnpm verify` and all gates are green on the integrated branch.

**Final gate** (orchestrator, on PR #48):

- a frozen-lockfile install, `pnpm verify`, `pnpm -F db push:check`, `pnpm build` and `pnpm -F @repo/web build:eve`;
- the MCP e2e and the Playwright suite;
- then push.

---

## 10. Risks and mitigations

| #   | Risk                                                                                                                                                                       | Mitigation                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **W1-P is the largest cluster, and every later wave depends on it.**                                                                                                       | §2 gives its surfaces as exact TypeScript, so its agent implements rather than designs. If it can't finish, it may split internally into a service half and a web half, as long as the cluster gate passes once at the end.                                                                                                                                                                  |
| 2   | **`NULLS NOT DISTINCT` and `push:check` idempotency** (drizzle-kit rc.4).                                                                                                  | It is the first task in W2-L. If the check loops, use the four partial unique indexes (§3), a pattern already proven in this schema.                                                                                                                                                                                                                                                         |
| 3   | **The mapped types fight inference** (`AppBindings<M>`, `FullIdOf`, `KindServerOf<K>`, the core-fields literal ids).                                                       | `app.type-test.ts` pins the intended errors. For the kind map, fall back to `Record<…> & Partial<ConnectableKindMembers>` plus a runtime test (§6.1). Never `as` outside the two documented SAFETY erasures (`definePluginServer`, `definePluginApp`); render sites need none, because the registries hold components typed by what the host passes (`HostPanelProps`, `HostViewTypeProps`). |
| 4   | **The erasure casts trip `no-unsafe-type-assertion`.**                                                                                                                     | One `// oxlint-disable-next-line … -- reason` at each of the two SAFETY sites only.                                                                                                                                                                                                                                                                                                          |
| 5   | **A curated icon set needs an edit to add an icon** (a plugin can't use an arbitrary Lucide name).                                                                         | Intended [bb]: one line in `ICON_NAMES` and one in the ui map, both checked by the compiler. In exchange icons render on the server and the first paint, no chunk per icon, and agents see an enum.                                                                                                                                                                                          |
| 6   | **`plugins_list` grows** (13 plugins, option schemas).                                                                                                                     | The presenter guard test holds it under 60,000 characters. If it trips, `plugins.list` returns a summary without schemas and `plugins_get` keeps them. That is a DTO change only.                                                                                                                                                                                                            |
| 7   | **The `no-restricted-imports` override drops preset patterns.**                                                                                                            | Run a probe import in W1-P and merge the preset patterns into the entry.                                                                                                                                                                                                                                                                                                                     |
| 8   | **Adapting Dice UI's kanban to Base UI.**                                                                                                                                  | Time-boxed in W1-U. The fallback is a board on `@dnd-kit/core` inside `plugins/kanban`; `@dnd-kit` is already a `@repo/ui` dependency.                                                                                                                                                                                                                                                       |
| 9   | **The eve mock can't author arrays, numbers or nested inputs.**                                                                                                            | The copilot leg uses only flat-string tools (O27). Layout approval diffs and nested inputs are unit-tested. `revision` stays required: making it optional for the mock would weaken stale-write safety.                                                                                                                                                                                      |
| 10  | **The copilot as a package needs many host members**, and `eve build` must stay green.                                                                                     | Each member has a shipped consumer (§2.4 table). The eve agent stays in `apps/web/agent`. `build:eve` is part of the W3-C gate.                                                                                                                                                                                                                                                              |
| 11  | **Deploy skew**: an older client meets a newer contribution, or the reverse.                                                                                               | Unknown panels render `UnknownContribution`. Unknown view types render the table with a notice. Unknown field types render `GenericOverlayValue`. Options for unknown ids pass through. The server always validates.                                                                                                                                                                         |
| 12  | **The `AsideToggle` sits outside the layout's snapshot.**                                                                                                                  | It renders on the server and until hydrated exactly as today's toggle does (a disabled button with a fixed icon), and names the occupant once the shell layout is known; with no occupant it disappears after hydration (only when the copilot is off).                                                                                                                                      |
| 13  | **FKs to better-auth's `member(organization_id, user_id)`** rely on the hand-added `member_org_user_uidx`.                                                                 | A comment on both sides. The layout and view cascade tests fail if the index is lost.                                                                                                                                                                                                                                                                                                        |
| 14  | **A renamed panel id orphans stored entries.**                                                                                                                             | Panel ids are API. `bundled.test.ts` pins them, and an orphaned entry is a harmless `UNKNOWN_SECTION` diagnostic.                                                                                                                                                                                                                                                                            |
| 15  | **Board query fan-out.**                                                                                                                                                   | Columns load lazily, capped at 50, 25 rows per page; each counts its own total. A move or a new card names every loaded column in `meta.updated`, so a write refetches no column (the two it touched hold the answer; the rest are only marked stale). Per-column aggregates wait for an aggregate read (O15).                                                                               |
| 16  | **Read-only proves now need `pg_advisory_xact_lock_shared(bigint)`.**                                                                                                      | It is granted to PUBLIC by default. `test()` warns with the GRANT, and the docs say so.                                                                                                                                                                                                                                                                                                      |
| 17  | **`ca` replaces the system store**, so pasting only an intermediate certificate fails.                                                                                     | This matches libpq. The TLS error message mentions the CA, and the form says "only this CA is trusted".                                                                                                                                                                                                                                                                                      |
| 18  | **The 5 s count budget hides totals on slow sources.**                                                                                                                     | Accepted: `countLabel` (`records-header.tsx:14-25`) already shows nothing for `null`.                                                                                                                                                                                                                                                                                                        |
| 19  | **Merge conflicts in hot files** (`mutation-effects.ts`, `presenters.ts`, `drizzle-schema.ts`, `crm/records.ts`, `app-sidebar.tsx`, the bundled maps).                     | One owner per file per wave, disjoint hunks, the bundled maps pre-filled with `null`, and integration fixups listed per wave. The lockfile is regenerated, never hand-merged.                                                                                                                                                                                                                |
| 20  | **The intermediate states** (§9.0: core types in service code during W1; skeleton manifests in W1–W2; the minimal layout e2e and the unwired shell-aside files during W2). | Named in §9.0 with the cluster that removes each; the §8.5 grep gates prove it.                                                                                                                                                                                                                                                                                                              |
| 21  | **Models must send `connection.kind`.**                                                                                                                                    | `kind` is a JSON-Schema `const`, the descriptions name it, and the MCP e2e proves the shape.                                                                                                                                                                                                                                                                                                 |
| 22  | **The contract checks icon names against `lucide-react`'s types.**                                                                                                         | The import is `import type` from `lucide-react/dynamic` (a devDependency): erased from every bundle, so the server, the eve build and `packages/db` carry nothing. A Lucide rename fails `tsc` on upgrade, which is when it should.                                                                                                                                                          |
| 23  | **A nested `SourceFilter` widens what future readers compile.**                                                                                                            | It is trivial for SQL kinds and covered by the conformance suite's nested-group case.                                                                                                                                                                                                                                                                                                        |
| 24  | **A stale flush after another tab switches a view's type.**                                                                                                                | Our own UI awaits `flush()` before switching. Zod strips unknown keys, so the impact is small. A `type` precondition can come later.                                                                                                                                                                                                                                                         |
| 25  | **`schema:write` gates personal layouts.**                                                                                                                                 | Accepted for v1 (one declared access per procedure). A separate scope or a split procedure can be added later.                                                                                                                                                                                                                                                                               |
| 26  | **The deferred `import("./event-dispatch")`.**                                                                                                                             | It is the only cycle-free shape that can't silently drop events in a process that skipped a boot step. Revisit it only if announcement delivery moves into the engine's claim path.                                                                                                                                                                                                          |
| 27  | **W3-C waits on W3-H** inside Wave 3 (it reuses the shell prefetch in `[workspace]/layout.tsx`).                                                                           | W3-H is M and has no other dependant; W3-R and W3-T run alongside both. Owning the prefetch twice would have meant two clusters writing the same hunk.                                                                                                                                                                                                                                       |
| 28  | **`NULLS NOT DISTINCT` needs PostgreSQL 15+** for dataembed's own database.                                                                                                | CI runs 17; Supabase runs 15+; the docs state it. The four-partial-index fallback (§3) lifts the floor if a host needs it.                                                                                                                                                                                                                                                                   |
| 29  | **Shared hunks across Wave-1 clusters** (11 files, mostly import lines).                                                                                                   | Each is listed with its owner per hunk and the merge order; the W1 fixup keeps both sides. The alternative, serializing W1, would idle two of three clusters.                                                                                                                                                                                                                                |
