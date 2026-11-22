# Copilot threads and jobs

Rules for the AI side: sessions, the relay, tokens, budgets. [overview.md](./overview.md) (The
agent) has the map.

A thread is an agent session (`packages/service/src/agent/sessions.ts`): the `agent` namespace
starts, steers and deletes it, for people only. The browser reads what it says only from the relay
(`agent.threadEvents`, an oRPC stream of the contract's `ThreadEvent`, history then live, resumed
by `lastEventId`; served at its own route for its longer `maxDuration`, which the stream ends
before), never from the platform; the panel folds them in one view machine
(`plugins/copilot/src/thread-state.ts`). Every session starts through `agent/launch.ts`;
its eve sessions are short (a thread idle a week, or on an eve session a week old, goes on in a
new one: eve keeps a session's events on the deployment that started it, which Vercel deletes in
time; its history is ours: `thread_event`, which only the hooks write, as eve records each event;
nothing copies an ended session into it), and a delete tombstones the row first and purges after
the response.

The app is eve's only client: every call goes through `agent/platform.ts` (tests:
`testing/fake-agent-platform.ts`; `next dev` with `AGENT_MOCK_MODEL=true`: eve's mock model),
signed with a token minted for that call (`agent/eve-token.ts`, a key derived from the auth secret) that the
channel admits only for its own session (`agent/eve-admission.ts`). The agent reaches dataembed
only through its dataembed tools, built in process from the agent catalog
(`apps/web/agent/tools/dataembed.ts`), the same ones MCP serves: dataembed is the gate, so an
irreversible call waits as an approval (`approval/approval-requests.ts`) whoever asks. eve's own tools
are the sandbox (`apps/web/agent/sandbox.ts`), fetch, the model's own web search and `fan_out`. A
plugin action starts a job with `ctx.agent.startJob` and answers `{ kind: "job" }`; the host sets
its budget (`agent/budgets.ts`, checked by `hooks/budget.ts` against the model spend eve records;
eve adds a `fan_out` copy's spend to its session only when `fan_out` returns, so each copy's own
counts beside the session's until then: `copy_cost_cents`),
and it acts as the person who ran the action with that call's scope. Its progress is the records
its session's activity entries name. The model is the workspace's (`ai.setModel`, read on every
call: `ai/models.ts`). eve's hooks move the row as turns start and settle
(`agent/session-state.ts`, the only writer of its status); cron routes answer through `serveCron`
(`cron.ts`: the bearer, one 401), and the agent cron retries what a response or a hook didn't
finish: eve runs a hook once, so a job silent past `JOB_SILENT_MS` is moved by what its eve
session last recorded (`reconcileJob`). A finished job's eve session is ended and its row kept; a removed member's and a leaver's are retired; a
deleted workspace's are deleted before it is, or the delete is refused (with AI off, those left are
logged and the delete goes on).

The SQL console's inline AI (`sql.assist`, `sql/sql-assist.ts`) is a session too, one per request,
of kind `sql`: the agent with no tools, MCP servers, sandbox or fetch and a short context (no tool
guide), under `SQL_ASSIST_BUDGET_CENTS`. It ends once its turn settles, like a job, and is no job:
its spend is metered under its own kind. A one-shot model call outside eve would skip the budget
hook and the ledger, so it goes through eve like every other.

Ask AI filter (`views.askFilter`, `view/ask-filter.ts`) starts
a `filter` session (no dataembed tools, no outbound tools or MCP servers, no guide in its
instructions), sends the object's fields and the request, reads the stream to the turn's settle
and applies the JSON it answers through `views.update`. It ends like a job (finished on its settle,
its eve session released), is metered in `ai_spend` as `filter`, and isn't listed with jobs
(`jobKindSchema`). eve's mock model answers it (`mockFilterReply`), so it runs on `next dev`.

An automation (`automation/automations.ts`, `automation/automation-runs.ts`) is a row that wakes
the agent: a records trigger, a schedule or a webhook (`/api/hooks/automations/<id>`, its
secret's sha256 stored). A logged record write (`recordActivity`) queues what its triggers match
after the response; a schedule ticks from the agent cron; a webhook's body is queued as data.
`drainAutomation` starts the next run, a job of kind `automation` with `automation_id` set, only
while none of its runs is starting or running, claiming the queue and the run's row in one
transaction on the automation's row; a run that settles drains it again (`session-state.ts`),
and the cron drains whatever a drain missed. A run acts as the automation's person at most with
write, is refused the sandbox, fetch and file tools (`sessionReachesOut`) and gets only the
workspace MCP servers its automation names (`agent/connections/workspace.ts`, `sessionConnections`);
the copilot and other jobs get every server that is on, its headers opened per connection.
