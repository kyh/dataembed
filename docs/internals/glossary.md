# Glossary

Dataembed is malleable software on a team's own Postgres, the way an editor is on a team's own
code: people compose the app they work in from the pieces named here. The data stays in their
database. What dataembed keeps is the shape of the app around it (views, pages, buttons, the look),
an activity log, and the agents that can do anything a person can.

Each word here is the name in the UI, docs, code, the database and tools alike;
[naming.md](./naming.md) says how it is spelled in each, and names the one exception.

## How it fits together

- A **workspace** connects one or more **data sources** (Postgres databases). Each table shows up
  as an **object**, each column as a **field**, each row as a **record**. Nothing is copied.
- How the workspace looks and works is config, stored by dataembed: **views** of each object,
  **pages**, **sections** in page layouts, **actions**, a **theme**. Each piece is resolved in
  **layers**: the defaults, then **Everyone**'s changes, then the viewer's **Just me** changes.
- **Plugins** add to that config. A **workspace plugin** is plain JSON that a person or an agent
  writes. A **template** ships with a **demo**: a **workspace document** written over **slots**,
  so it installs onto anyone's tables.
- The **copilot** and outside **agents** reach the workspace through the same tools. What they
  know beyond the tools comes from **instructions**, **skills** and **profiles**. A write they
  make shows **Undo**; one that can't be undone waits as an **approval**.

## Language

### Workspace and people

**Workspace**:
A team's space in dataembed: its members, data sources, config and agents.
_Avoid_: organization, team, account, project

**Member**:
A person in a workspace, with one role: owner, admin, member or viewer. Viewers read, members also
write, owners and admins also change settings.
_Avoid_: user (in the UI), seat, collaborator

**Scope**:
How much a credential may do: read, write or admin, each including the one before, never more than
its person's role allows.
_Avoid_: permission level, access level

**API key**:
A secret that lets an outside agent or script act in one workspace, with a scope, until it is
revoked.
_Avoid_: token, secret (for the whole)

**Connected app**:
An outside app, such as an MCP client, that a person signed in to one workspace over OAuth, with a
scope up to their role, until it is revoked.
_Avoid_: OAuth app, integration, consent

### Data

**Data source**:
A connected Postgres database, the demo included.
_Avoid_: connection, integration

**Connection**:
How dataembed reaches a data source: its host, port, database, user and TLS settings. The password
is sealed apart, and the word never means the data source itself.
_Avoid_: connection string, DSN, credentials (for the whole)

**Table**:
A table in a data source, as the database itself has it.

**Object**:
A table as dataembed shows it; it is that table, never a copy of it.
_Avoid_: entity, model, collection

**Field**:
A column of an object's table as dataembed shows it, with a label and a type.
_Avoid_: attribute, property

**Record**:
One row of an object's table.
_Avoid_: row (outside the database itself), entry

**Drift**:
A data source's tables changing under dataembed: a table or column dropped or renamed, a key or a
grant changed. What vanished is flagged missing and refused, never deleted.
_Avoid_: desync, schema mismatch

**Local source**:
A data source that dataembed's servers can't reach, such as one behind a VPN or a tailnet, whose
statements run on a bridge's computer instead.
_Avoid_: on-prem source, private source

**Bridge**:
A computer paired to a workspace that runs the statements of its local sources and keeps their
passwords: the Mac app or `pnpm bridge`.
_Avoid_: agent, tunnel (for the whole), connector

**Demo**:
A database of real, public data dataembed hosts for a workspace to try a template on before
connecting its own, one schema per workspace.
_Avoid_: sample, demo data, seed (for the whole), fixture

**Saved query**:
SQL a person keeps by name in the SQL console, for themselves or, from an admin, for everyone. It
only reads.
_Avoid_: snippet, report

**Activity**:
The log of what changed through dataembed, record values and config alike: who, what, before and
after. Undo writes an entry's before back.
_Avoid_: audit log, history, events

### Shaping the app

**Layer**:
A sparse set of changes over a view's, a page layout's or a workspace plugin's defaults. The
defaults come first, then Everyone, then Just me.
_Avoid_: override, fork, preference

**Everyone**:
The layer every member of a workspace sees. Only an admin saves to it.
_Avoid_: shared, team, global

**Just me**:
One person's own layer over Everyone. Every click a person makes to shape the app saves here, and
Reset drops it.
_Avoid_: personal, private, my settings

**View**:
A saved way to look at one object's records: its view type, columns, filter, sort and row height.
_Avoid_: report, saved search, tab (for the view)

**View type**:
How a view draws its records: a table, a map, a timeline, a queue, a board, a
calendar, documents or a chart.
_Avoid_: layout, mode, display

**View link**:
A view published read-only at its own URL, for anyone with the link (and its password, if set),
until revoked or expired.
_Avoid_: share, public view, embed

**Page**:
A whole page of the app that a workspace plugin adds, with its own URL and sidebar entry, drawn as
a spec or a frame.
_Avoid_: screen, route, dashboard (for the page itself)

**Place**:
A named spot in a page layout that sections fill (`record.tabs`), from a closed catalog. An
additive place shows every section in it, an exclusive one only its first.
_Avoid_: region, zone, aside

**Section**:
A panel as a page layout places it: shown or hidden, in a place, in order, with options. People
move, hide and configure sections.
_Avoid_: widget, block, card

**Chat bar**:
The shell's exclusive place `bar`, at the bottom center of every page; the copilot fills it, and
its conversation unfolds over the page from there. Folded, a few lines (`peek`) or `full`.
_Avoid_: side panel, beside, dock, prompt box

**Shell frame**:
What shows around the page: `page`, nothing but the chat bar, or `editor`, the rail, sidebars and
tabs. A person picks it by picking a view: the SQL editor brings the editor, any other the page.
_Avoid_: mode, chrome, full screen

**Record sheet**:
A record's page in a sheet over the current page, opened by a plain click on a link to it. Back or
another page closes it; a reload opens the full page.
_Avoid_: peek, preview, drawer

**Workspace document**:
Everyone's setup of a workspace as one JSON file: object names and icons, field names and
displays, views, page arrangements, the theme and workspace plugins. Settings, General exports and
imports it; a template is one written over slots. It holds no records and nobody's Just me
changes.
_Avoid_: workspace config, settings file, manifest (for the whole)

**Theme**:
How the app looks: colors for light and dark, fonts, corner radius, spacing and text size. It never
moves or hides anything.
_Avoid_: skin, style, appearance (for the theme itself)

### Plugins

**Plugin**:
A package of additions to the app: view types, panels, pages, actions, themes and what agents are
told. Bundled plugins ship with dataembed; workspace plugins are made in a workspace.
_Avoid_: extension, add-on, app

**Bundled plugin**:
A plugin that ships with dataembed as code; an admin turns it on or off for a workspace.
_Avoid_: built-in plugin, system plugin

**Core plugin**:
A bundled plugin that is always on and can't be turned off.
_Avoid_: built-in plugin, required plugin

**Workspace plugin**:
A plugin made inside a workspace, by a person or an agent, as JSON with no server code of its own.
_Avoid_: custom plugin, user plugin

**Slot**:
An object or field a workspace plugin or a template names by role rather than by table, mapped onto a
workspace's own objects and fields when it is installed.
_Avoid_: placeholder, variable, binding (for the declaration)

**Template**:
A workspace document that ships with a demo, written over slots, so its JSON installs onto any
workspace's tables. An installed one is a copy, linked to nothing.
_Avoid_: preset, starter, kit, set, fork

**Contribution**:
What a plugin's manifest adds, by kind: view types, panels, data source types and demos.
_Avoid_: extension, feature

**Panel**:
A contribution to a place: a title, an icon, where it goes by default, and what it draws. A
workspace plugin's panel draws a spec or a frame.
_Avoid_: widget, section (for the declaration)

**Spec**:
A panel or page as JSON: nodes from dataembed's closed catalog, drawn with the app's components,
reading and calling procedures as the viewer.
_Avoid_: template, JSON UI, schema

**Frame**:
A panel or page as HTML in a sandboxed iframe, calling only the procedures it declares, for what a
spec can't draw, such as an embedded page.
_Avoid_: iframe (in prose), embed

**Action**:
A button a plugin adds, with a form for its inputs. People and agents run it on a record, on
selected records or from the command menu. A workspace plugin's action makes one call; a bundled
plugin's may start a job.
_Avoid_: command, macro, workflow, script

### AI

**Agent**:
Software that acts in a workspace over MCP for a person or a key: dataembed's own agent or an
outside one.
_Avoid_: assistant, bot

**Copilot**:
The panel in the chat bar where a person talks to dataembed's agent, on every page.
_Avoid_: chat, assistant

**Thread**:
One copilot conversation.
_Avoid_: chat, session, conversation history

**Agent session**:
What a thread or a job runs as: who it acts for, its scope, budget and status, and the one eve
session it is on at a time. It is also the credential the agent's tool calls carry.
_Avoid_: run, session (alone), eve session (the platform's half)

**Job**:
AI work a person starts from a plugin action, or an automation starts for them, which then runs on
its own within a budget.
_Avoid_: run, task, session

**Instructions**:
Notes every agent session in a workspace is given up front: its conventions, what its objects
mean, how to answer. Everyone's, plus each person's Just me.
_Avoid_: system prompt, rules, memory

**Skill**:
Steps for one task that an agent loads only when the task comes up, such as importing records or
building a plugin. Dataembed ships some; a workspace plugin can add more.
_Avoid_: recipe, playbook, tool

**Profile**:
A named setup a thread, an automation or an MCP connection picks, telling its agent more and
narrowing which MCP servers it uses. It never changes which tools the agent has.
_Avoid_: persona, mode, role

**Approval**:
An irreversible call from anything but a person's own session, held until an admin decides it, or
run at once under an allowance.
_Avoid_: request, confirmation

**Allowance**:
An admin's standing answer for one agent and one tool: its later calls run at once, until its
thread or job ends or the allowance is revoked.
_Avoid_: permission, rule, auto-approve

**Automation**:
A prompt the agent runs on its own when an object's records change, on a schedule or on a webhook
call, as the person who set it up; each run is a job of kind `automation`.
_Avoid_: workflow, trigger (for the whole), rule

**MCP server**:
Another service's MCP server whose tools the workspace's agents may use, its headers sealed.
_Avoid_: connection, integration, tool server

### Apps

**Mac app**:
Dataembed in a window of its own on a Mac: the web app in a native shell, signed in as the
person, with no records kept on the Mac. It can also be the workspace's bridge.
_Avoid_: desktop client, native app, desktop app (in prose)
