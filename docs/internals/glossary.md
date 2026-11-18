# Glossary

An AI-native CRM that is a client for a team's own Postgres database: it shows and edits their
tables as they are, and keeps only its own configuration and an activity log.

## Language

### Data

**Data source**:
A connected Postgres database, the sample database included.
_Avoid_: connection, integration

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

### AI

**Agent**:
Software that acts in a workspace over MCP for a person or a key: dataembed's own agent or an
outside one.
_Avoid_: assistant, bot

**Copilot**:
The side panel where a person talks to dataembed's agent.
_Avoid_: chat, assistant

**Thread**:
One copilot conversation.
_Avoid_: chat, session, conversation history

**Job**:
AI work a person starts from a plugin action, which then runs on its own within a budget.
_Avoid_: run, task, session

**Approval**:
An irreversible call from anything but a person's own session, held until an admin decides it, or
run at once under an allowance.
_Avoid_: request, confirmation

**Allowance**:
An admin's standing answer for one agent and one tool: its later calls run at once, until its
thread or job ends or the allowance is revoked.
_Avoid_: permission, rule, auto-approve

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

### Apps

**Mac app**:
Dataembed in a window of its own on a Mac: the web app in a native shell, signed in as the
person, with no records kept on the Mac.
_Avoid_: desktop client, native app, desktop app (in prose)
