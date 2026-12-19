# Glossary

An AI-native app that is a client for a team's own Postgres database: it shows and edits their
tables as they are, and keeps only its own configuration and an activity log.

Each word here is the name in UI, docs, code, the database and tools alike;
[naming.md](./naming.md) says how it is spelled in each, and names the one exception.

## Language

### Data

**Data source**:
A connected Postgres database, the demo database included.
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

**Bridge**:
A computer paired to a workspace that runs the statements of the data sources only it reaches
(local sources), and keeps their passwords: the Mac app or `pnpm bridge`.
_Avoid_: agent, tunnel (for the whole), connector

**Saved query**:
SQL a person keeps by name in the SQL console, for themselves or, from an admin, for everyone.
_Avoid_: snippet, report

### AI

**Agent**:
Software that acts in a workspace over MCP for a person or a key: dataembed's own agent or an
outside one.
_Avoid_: assistant, bot

**Copilot**:
The panel beside every page where a person talks to dataembed's agent.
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

### Views and layouts

**Layer**:
A sparse set of changes over a view's, a page layout's or a workspace plugin's defaults: Everyone's,
or one person's Just me. Defaults, then Everyone, then Just me.
_Avoid_: override, fork, preference

**Place**:
A named place in a page layout that sections fill (`record.tabs`), from a closed catalog. An
additive place shows every shown section, an exclusive one only its first.
_Avoid_: region, zone, aside

**Section**:
A panel as a page layout places it: shown or hidden, in a place, in order, with options. People
move, hide and configure sections.
_Avoid_: widget, block, card

**Beside**:
The shell's exclusive place, a column docked on the right of every page; the copilot fills it.
_Avoid_: side panel, aside, drawer, sidebar (the shell's left column)

**Record sheet**:
A record's page in a sheet over the current page, opened by a plain click on a link to it. Back or
another page closes it; a reload opens the full page.
_Avoid_: peek, preview, drawer

### Plugins

**Bundled plugin**:
A plugin that ships with dataembed; an admin turns it on or off for a workspace.
_Avoid_: built-in plugin, system plugin

**Core plugin**:
A bundled plugin that is always on and can't be turned off.
_Avoid_: built-in plugin, required plugin

**Workspace plugin**:
A plugin made inside a workspace, by a person or an agent, with no server code of its own.
_Avoid_: custom plugin, user plugin

**Slot**:
An object or field a workspace plugin names by role rather than by table, mapped onto a
workspace's own objects and fields when it is installed.
_Avoid_: placeholder, variable, binding (for the declaration)

**Template**:
A workspace plugin that ships with a demo, written over slots, so its JSON installs onto any
workspace's tables. An installed one is a copy, linked to nothing. It is never a frame, a theme or
a shell layout.
_Avoid_: preset, starter, kit, set, fork

**Demo**:
A made-up database dataembed hosts for a workspace to try a template on before connecting its
own, one schema per workspace.
_Avoid_: sample, demo data, seed (for the whole), fixture

**Contribution**:
What a plugin's manifest adds, by kind: view types, panels, data source types and demos.
_Avoid_: extension, feature

**Panel**:
A contribution to a place: a title, an icon, where it goes by default, and what it draws. A workspace
plugin's panel draws a spec or a frame.
_Avoid_: widget, section (for the declaration)

**Spec**:
A workspace plugin's panel as JSON: nodes from dataembed's closed catalog, drawn with the app's
components, reading and calling procedures as the viewer.
_Avoid_: template, JSON UI, schema

**Frame**:
A workspace plugin's panel as HTML in a sandboxed iframe, calling only the procedures it declares,
for what a spec can't draw. Nothing else in dataembed is a frame.
_Avoid_: iframe (in prose), embed

**View link**:
A view published read-only at its own URL, for anyone with the link (and its password, if set),
until revoked or expired.
_Avoid_: share, public view, embed

### Access

**Connected app**:
An outside app, such as an MCP client, that a person signed in to one workspace over OAuth, with a
scope up to their role, until it is revoked.
_Avoid_: OAuth app, integration, consent

### Apps

**Mac app**:
Dataembed in a window of its own on a Mac: the web app in a native shell, signed in as the
person, with no records kept on the Mac.
_Avoid_: desktop client, native app, desktop app (in prose)
