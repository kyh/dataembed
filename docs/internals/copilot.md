# Copilot threads and jobs

Rules for the AI side: sessions, the relay, tokens, budgets. [overview.md](./overview.md) (The
agent) has the map.

A thread is an agent session (`packages/service/src/thread/threads.ts`): the `threads` namespace
starts, steers and deletes it, for people only. The browser reads what it says only from the relay
(`threads.events`, an oRPC stream of the contract's `ThreadEvent`, history then live, resumed
by `lastEventId`; served at its own route for its longer `maxDuration`, which the stream ends
before), never from the platform; the panel folds them in one view machine
(`plugins/copilot/src/thread-state.ts`). Every session starts through `agent/launch.ts`;
its eve sessions are short (a thread idle a week, or on an eve session a week old, goes on in a
new one: eve keeps a session's events on the deployment that started it, which Vercel deletes in
time; its history is ours: `thread_events`, which only the hooks write, as eve records each event;
nothing copies an ended session into it), and a delete tombstones the row first and purges after
the response.

The app is eve's only client: every call goes through `agent/platform.ts` (tests:
`testing/fake-agent-platform.ts`; `next dev` with `AGENT_MOCK_MODEL=true`: eve's mock model), signed
with a token minted for that call (`agent/eve-token.ts`, a key derived from the auth secret) that
the channel admits only for its own session (`agent/eve-admission.ts`). The agent reaches dataembed
only through its dataembed tools, built in process from the agent catalog
(`apps/web/agent/tools/dataembed.ts`), the same ones MCP serves: dataembed is the gate, so an
irreversible call waits as an approval (`approval/approval-requests.ts`) whoever asks. eve's own
tools are the sandbox (`apps/web/agent/sandbox.ts`), fetch, the model's own web search and
`fan_out`. A plugin action starts a job with `ctx.agent.startJob` and answers `{ kind: "job" }`; the
host sets its budget (`agent/budgets.ts`, checked by `hooks/budget.ts` against the model spend eve
records; eve adds a `fan_out` copy's spend to its session only when `fan_out` returns, so each
copy's own counts beside the session's until then: `copy_cost_cents`), and it acts as the person who
ran the action with that call's scope. Its progress is the records its session's activity entries
name. The model is the workspace's (`ai.setModel`, read on every call: `ai/models.ts`). eve's hooks
move the row as turns start and settle (`agent/session-state.ts`, the only writer of its status);
cron routes answer through `serveCron` (`agent/cron.ts`: the bearer, one 401), and the agent cron retries
what a response or a hook didn't finish: eve runs a hook once, so a job silent past `JOB_SILENT_MS`
is moved by what its eve session last recorded (`reconcileJob`). A finished job's eve session is
ended and its row kept; a removed member's and a leaver's are retired; a deleted workspace's are
deleted before it is, or the delete is refused (with AI off, those left are logged and the delete
goes on).

The SQL console's inline AI (`sql.assist`, `sql/sql-assist.ts`) and Ask AI filter
(`views.askFilter`, `view/ask-filter.ts`) are no sessions: each request is one `generateText`
call through the gateway (`ai/one-shot.ts`), with no tools, no history and nothing outbound.
Completion runs on a quick model (`quickModel`: 200 tokens, temperature 0, stopping at a blank
line), edit, fix and filter on the workspace's model (`workspaceStrongModel`), each with a gateway
fallback; the person's abort reaches the call. `requireOneShotRuntime` refuses them as a session
would be refused (no gateway, the copilot plugin off), and `callModelOnce` writes one `ai_spend`
row per call under its feature (`sql_complete`, `sql_edit`, `sql_fix`, `filter`), with no
`agent_session_id`, priced from the gateway's reported cost or the listing's price. Ask AI filter
reads the object's fields and the request, never a record, and applies the JSON it answers through
`views.update`. Where the call comes from is a seam (`OneShotRuntime`): the gateway on a
deployment, eve's mock model on `next dev` with `AGENT_MOCK_MODEL` (`ai/mock-one-shot.ts`), and in
tests the same mock, answering what the test says (`testing/one-shot-models.ts`).

The editor's side (`sql/_components/ghost-text.ts`, its pure rules in `ghost-offer.ts`) asks after
a 150 ms pause in typing, or at once on ⌥\ / Alt+\, and aborts when the caret moves. What it shows
is cut to the caret's statement, gets a space where it would run into the word before, and stays
while what is typed matches it, without asking again.

An automation (`automation/automations.ts`, `automation/automation-runs.ts`) is a row that wakes
the agent: a records trigger, a schedule or a webhook (`/api/hooks/automations/<automationId>`,
its secret's sha256 stored). A logged record write (`logActivity`) queues what its triggers match
after the response; a schedule ticks from the agent sweep; a webhook's body is queued as data.
`drainAutomation` starts the next run, a job of kind `automation` with `automation_id` set, only
while none of its runs is starting or running, claiming the queue and the run's row in one
transaction on the automation's row; a run that settles drains it again (`session-state.ts`),
and the sweep drains whatever a drain missed. What a trigger queued is that trigger's alone: a
change joins the queue, or comes back from a start that failed, only while the automation still has
the trigger that matched it. A start whose answer is lost leaves alone a run eve has begun. Its
status is derived, never stored
(`automationStateOf`): an automation whose maker is no longer a member reads `maker_left`. Leaving
pauses what they made (`pauseAutomationsMadeBy`), so a maker who comes back finds it paused, and a
drain pauses one that left another way (`pauseQueue`); resume refuses it rather than make it
someone else's, since that would change whom it spends as. A run acts as the automation's person
at most with write, is refused the sandbox, fetch and file tools (`sessionReachesOut`) and gets only the
workspace MCP servers its automation names (`agent/connections/workspace.ts`, `sessionConnections`);
the copilot and other jobs get every server that is on, its headers opened per connection.
