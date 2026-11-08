/**
 * Claude Managed Agents, as dataembed uses it: sessions of the deployment's one agent, the events
 * sent to them and the events they produce, the vaults holding their MCP bearer, and the webhooks
 * the platform posts. The only module that imports the Anthropic SDK; the rest of the app sees the
 * types below, so no SDK shape reaches a router, the relay or the browser, and tests swap in
 * `testing/fake-agent-platform.ts`.
 */
import Anthropic, { APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import type { BetaMonetaryAmount } from "@anthropic-ai/sdk/resources/beta";
import type {
  BetaManagedAgentsEventParams,
  BetaManagedAgentsSession,
  BetaManagedAgentsStreamSessionEvents,
  SessionCreateParams,
} from "@anthropic-ai/sdk/resources/beta/sessions";
import type { BetaManagedAgentsVault } from "@anthropic-ai/sdk/resources/beta/vaults";
import type {
  BetaWebhookEvent,
  BetaWebhookEventData,
} from "@anthropic-ai/sdk/resources/beta/webhooks";

import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";

import { agentSettings } from "./availability";

/** The name agents/dataembed/agent.md gives our MCP server; its toolset is keyed on it. */
export const DATAEMBED_MCP_SERVER = "dataembed";

export type AgentSessionStatus = "idle" | "rescheduling" | "running" | "terminated";

export interface AgentSession {
  id: string;
  status: AgentSessionStatus;
  title: string | null;
  /** The version of the agent it runs: pinned at create, or the latest then. */
  agentVersion: number;
  vaultIds: readonly string[];
  /** Its spend cap in US cents; null once removed. */
  budgetCents: number | null;
  /** What it has spent so far at list prices, in US cents; null before the platform reports it. */
  costCents: number | null;
  metadata: Readonly<Record<string, string>>;
  archivedAt: string | null;
  createdAt: string;
}

export interface CreateAgentSession {
  title: string;
  /** The vaults holding its credentials, the MCP server's bearer among them. Fixed at create. */
  vaultIds: readonly string[];
  /** A hard cap on its spend, in whole US cents. Every session has one: workflow runs fan out. */
  budgetCents: number;
  /** Pins the agent's version; the latest when absent. */
  agentVersion?: number;
  /**
   * Our MCP endpoint for this deployment: agent.md names only a placeholder, so a session without
   * it can't reach dataembed. The vault's credential must be for this same URL.
   */
  mcpServerUrl?: string;
  metadata?: Readonly<Record<string, string>>;
}

/** What can change on a session after create; every field left out stays as it is. */
export interface UpdateAgentSession {
  title?: string;
  /**
   * A new cap in whole US cents, above what it has spent. One paused at its budget resumes. A
   * budget is never removed: every session keeps one.
   */
  budgetCents?: number;
  /** Merged into its metadata: a string sets the key, null removes it. */
  metadata?: Readonly<Record<string, string | null>>;
}

/** Where a session's credentials live; a session names its vaults at create. */
export interface AgentVault {
  id: string;
  displayName: string;
  metadata: Readonly<Record<string, string>>;
  createdAt: string;
}

export interface CreateAgentVault {
  displayName: string;
  metadata?: Readonly<Record<string, string>>;
}

/** A bearer token the platform sends an MCP server; it is never read back. */
export interface PutAgentCredential {
  /** The server it is for, fixed once stored: the URL the session's agent calls. */
  mcpServerUrl: string;
  token: string;
}

/** A change to a session that a webhook announces. The payload is thin: fetch the rest. */
export type AgentSessionChange =
  | "archived"
  | "budgetReached"
  | "deleted"
  | "idled"
  | "rescheduled"
  | "runStarted"
  | "terminated"
  | "updated";

/** A webhook delivery, verified. Its id is the same on every retry of it: dedupe on it. */
export type AgentWebhookEvent =
  | {
      id: string;
      createdAt: string;
      kind: "session";
      change: AgentSessionChange;
      sessionId: string;
    }
  /** Anything else the endpoint is subscribed to (threads, vaults, the agent). */
  | { id: string; createdAt: string; kind: "other"; type: string };

/** What we send a session. */
export type AgentUserEvent =
  | { kind: "message"; text: string }
  /** Context appended to the system prompt from this turn on (workspace notes, the date). */
  | { kind: "system"; text: string }
  | { kind: "interrupt" }
  | { kind: "toolConfirmation"; toolUseId: string; result: "allow" }
  | { kind: "toolConfirmation"; toolUseId: string; result: "deny"; denyMessage?: string }
  | { kind: "customToolResult"; toolUseId: string; text: string; isError: boolean };

export type AgentStopReason =
  | { kind: "endTurn" }
  /** Waiting on us: a tool confirmation or a custom tool's result, for these events. */
  | { kind: "requiresAction"; eventIds: readonly string[] }
  | { kind: "retriesExhausted" }
  /** Paused at its budget: only a budget change resumes it. */
  | { kind: "budgetReached" }
  | { kind: "refusal" }
  /** A reason newer than this SDK: the session stopped, and isn't waiting on us. */
  | { kind: "other"; type: string };

/** Where a tool the agent called runs: an MCP server, the session's sandbox, or our own code. */
export type AgentToolRunner =
  | { kind: "mcp"; server: string }
  | { kind: "sandbox" }
  | { kind: "custom" };

/** An event the platform keeps: listed in the history as well as streamed. */
interface Recorded {
  id: string;
  /** When it was processed; null while one we sent is still queued. */
  processedAt: string | null;
}

/** What a session produces, and the echoes of what we sent it. */
export type AgentEvent =
  | (Recorded & { kind: "userMessage"; text: string })
  | (Recorded & { kind: "systemMessage"; text: string })
  | (Recorded & { kind: "agentMessage"; text: string })
  | (Recorded & {
      kind: "toolUse";
      runner: AgentToolRunner;
      name: string;
      input: JsonObject;
      /** The permission check's outcome; "ask" waits for a toolConfirmation. Null for custom tools. */
      permission: "allow" | "ask" | "deny" | null;
      /** The multiagent thread that called it; null on the primary thread. */
      threadId: string | null;
    })
  | (Recorded & { kind: "toolResult"; toolUseId: string; text: string; isError: boolean })
  | (Recorded & { kind: "toolConfirmation"; toolUseId: string; result: "allow" | "deny" })
  | (Recorded & { kind: "status"; status: "rescheduled" | "running" | "terminated" })
  | (Recorded & { kind: "idle"; stopReason: AgentStopReason })
  | (Recorded & { kind: "usage"; costCents: number | null })
  | (Recorded & { kind: "error"; error: string; message: string; retrying: boolean })
  | (Recorded & { kind: "workflowRunCreated"; runId: string; name: string })
  | (Recorded & {
      kind: "workflowRunEnded";
      runId: string;
      outcome: "completed" | "error" | "stopped";
    })
  /** Anything else (thinking, spans, threads, outcomes): kept so a history stays whole. */
  | (Recorded & { kind: "other"; type: string })
  /** A live preview of the agentMessage `eventId` begins; never in the history. */
  | { kind: "previewStart"; eventId: string }
  /** More of that message's text, block `index`; the agentMessage itself is the record. */
  | { kind: "previewDelta"; eventId: string; index: number; text: string };

export type AgentPlatformFailure =
  | "conflict"
  | "notFound"
  | "rejected"
  | "unauthorized"
  | "unavailable";

/** A call the platform refused or couldn't answer. */
export class AgentPlatformError extends Error {
  readonly failure: AgentPlatformFailure;

  constructor(failure: AgentPlatformFailure, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentPlatformError";
    this.failure = failure;
  }
}

export interface AgentPlatform {
  createSession: (input: CreateAgentSession) => Promise<AgentSession>;
  /** The session, or null when it doesn't exist (or no longer does). */
  getSession: (sessionId: string) => Promise<AgentSession | null>;
  /** Changes its title, budget or metadata; "rejected" for a budget at or below what it spent. */
  updateSession: (sessionId: string, input: UpdateAgentSession) => Promise<AgentSession>;
  /**
   * Sends events in order; answers the ids the platform gave them. A session waiting on us
   * (requiresAction) or paused at its budget refuses a message or system event as "rejected".
   * Never retried here: the platform takes no idempotency key, so a resend may post twice.
   */
  sendEvents: (sessionId: string, events: readonly AgentUserEvent[]) => Promise<string[]>;
  /**
   * Opens the live stream and resolves once it is open: it carries only what happens after, so
   * open it before sending. `previews` adds the agent's message text as it is written. Aborting
   * `signal`, or leaving the loop, closes it.
   */
  streamEvents: (
    sessionId: string,
    options?: { previews?: boolean; signal?: AbortSignal },
  ) => Promise<AsyncIterable<AgentEvent>>;
  /** The session's history, oldest first unless `order` says otherwise. */
  listEvents: (
    sessionId: string,
    options?: { order?: "asc" | "desc" },
  ) => AsyncIterable<AgentEvent>;
  /** Makes it read-only, for good. */
  archiveSession: (sessionId: string) => Promise<void>;
  /** Deletes it with its history and sandbox; "gone" when it already was. Refused while running. */
  deleteSession: (sessionId: string) => Promise<"deleted" | "gone">;
  createVault: (input: CreateAgentVault) => Promise<AgentVault>;
  /** Stores a bearer for an MCP server in the vault; answers the credential's id. */
  putCredential: (vaultId: string, input: PutAgentCredential) => Promise<string>;
  /** Replaces a credential's token, as a rotation does; its server stays. */
  updateCredential: (vaultId: string, credentialId: string, token: string) => Promise<void>;
  /** Deletes it with its credentials; "gone" when it already was. */
  deleteVault: (vaultId: string) => Promise<"deleted" | "gone">;
  /**
   * Verifies a webhook delivery against the endpoint's signing key and reads it. `body` is the raw
   * request body, unparsed. One that doesn't verify (forged, altered, stale) is "unauthorized".
   */
  unwrapWebhook: (body: string, headers: Headers, signingKey: string) => AgentWebhookEvent;
}

const failureOf = (status: number | undefined): AgentPlatformFailure => {
  switch (status) {
    case 400:
    case 413:
    case 422: {
      return "rejected";
    }
    case 401:
    case 403: {
      return "unauthorized";
    }
    case 404: {
      return "notFound";
    }
    case 409: {
      return "conflict";
    }
    default: {
      return "unavailable";
    }
  }
};

/** The SDK's error as ours; anything else (a bug of ours) as it was. */
const platformError = (cause: unknown) =>
  cause instanceof APIError
    ? new AgentPlatformError(failureOf(cause.status), cause.message, { cause })
    : cause;

const call = async <T>(request: () => Promise<T>): Promise<T> => {
  try {
    return await request();
  } catch (error) {
    throw platformError(error);
  }
};

const isNotFound = (cause: unknown): cause is APIError =>
  cause instanceof APIError && cause.status === 404;

/** A delete, where one already gone is no failure: a delete is retried until it lands. */
const deleted = async (request: () => Promise<{ id: string }>): Promise<"deleted" | "gone"> => {
  try {
    await request();
    return "deleted";
  } catch (error) {
    if (isNotFound(error)) {
      return "gone";
    }
    throw platformError(error);
  }
};

/** A list price in US cents; null for any other currency or an amount that isn't whole cents. */
const cents = (amount: BetaMonetaryAmount | null | undefined): number | null => {
  if (!amount || amount.currency !== "USD") {
    return null;
  }
  const value = Number(amount.amount);
  return Number.isSafeInteger(value) ? value : null;
};

/** A session's budget, checked: a positive whole number of cents, or a RangeError. */
export const sessionBudgetCents = (budgetCents: number): number => {
  if (!Number.isSafeInteger(budgetCents) || budgetCents <= 0) {
    throw new RangeError(
      `A session budget is a positive whole number of cents, not ${budgetCents}`,
    );
  }
  return budgetCents;
};

const budgetAmount = (budgetCents: number): BetaMonetaryAmount => ({
  amount: String(sessionBudgetCents(budgetCents)),
  currency: "USD",
});

/** The text of a message's or a result's blocks; images and documents carry none. */
const textOf = (blocks: readonly { type: string; text?: string }[] | undefined) =>
  (blocks ?? []).map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");

const toSession = (session: BetaManagedAgentsSession): AgentSession => ({
  agentVersion: session.agent.version,
  archivedAt: session.archived_at,
  budgetCents: session.budget ? cents(session.budget.max_list_cost) : null,
  costCents: cents(session.usage.list_cost),
  createdAt: session.created_at,
  id: session.id,
  metadata: session.metadata,
  status: session.status,
  title: session.title,
  vaultIds: session.vault_ids,
});

const toVault = (vault: BetaManagedAgentsVault): AgentVault => ({
  createdAt: vault.created_at,
  displayName: vault.display_name,
  id: vault.id,
  metadata: vault.metadata,
});

const sessionChangeOf = (type: BetaWebhookEventData["type"]): AgentSessionChange | null => {
  switch (type) {
    case "session.archived": {
      return "archived";
    }
    case "session.budget_reached": {
      return "budgetReached";
    }
    case "session.deleted": {
      return "deleted";
    }
    case "session.status_idled": {
      return "idled";
    }
    case "session.status_rescheduled": {
      return "rescheduled";
    }
    case "session.status_run_started": {
      return "runStarted";
    }
    case "session.status_terminated": {
      return "terminated";
    }
    case "session.updated": {
      return "updated";
    }
    default: {
      return null;
    }
  }
};

/** Maps one verified webhook payload into ours. */
export const toAgentWebhookEvent = ({
  created_at: createdAt,
  data,
  id,
}: BetaWebhookEvent): AgentWebhookEvent => {
  const change = sessionChangeOf(data.type);
  return change === null
    ? { createdAt, id, kind: "other", type: data.type }
    : { change, createdAt, id, kind: "session", sessionId: data.id };
};

type SdkEvent = BetaManagedAgentsStreamSessionEvents;
type SdkRecordedEvent = Exclude<SdkEvent, { type: "event_delta" | "event_start" }>;
type SdkStopReason = Extract<SdkEvent, { type: "session.status_idle" }>["stop_reason"];

const toStopReason = (reason: SdkStopReason): AgentStopReason => {
  switch (reason.type) {
    case "end_turn": {
      return { kind: "endTurn" };
    }
    case "requires_action": {
      return { eventIds: reason.event_ids, kind: "requiresAction" };
    }
    case "retries_exhausted": {
      return { kind: "retriesExhausted" };
    }
    case "budget_reached": {
      return { kind: "budgetReached" };
    }
    case "refusal": {
      return { kind: "refusal" };
    }
    default: {
      const unrecognized: { type: string } = reason;
      return { kind: "other", type: unrecognized.type };
    }
  }
};

const messageEvent = (event: SdkRecordedEvent, recorded: Recorded): AgentEvent | null => {
  switch (event.type) {
    case "user.message": {
      return { ...recorded, kind: "userMessage", text: textOf(event.content) };
    }
    case "system.message": {
      return { ...recorded, kind: "systemMessage", text: textOf(event.content) };
    }
    case "agent.message": {
      return { ...recorded, kind: "agentMessage", text: textOf(event.content) };
    }
    default: {
      return null;
    }
  }
};

const toolResult = (
  event: Extract<
    SdkRecordedEvent,
    { type: "agent.mcp_tool_result" | "agent.tool_result" | "user.custom_tool_result" }
  >,
  recorded: Recorded,
  toolUseId: string,
): AgentEvent => ({
  ...recorded,
  isError: event.is_error ?? false,
  kind: "toolResult",
  text: textOf(event.content),
  toolUseId,
});

const toolEvent = (event: SdkRecordedEvent, recorded: Recorded): AgentEvent | null => {
  switch (event.type) {
    case "agent.mcp_tool_use":
    case "agent.tool_use":
    case "agent.custom_tool_use": {
      return {
        ...recorded,
        input: jsonObjectSchema.parse(event.input),
        kind: "toolUse",
        name: event.name,
        permission:
          event.type === "agent.custom_tool_use" ? null : (event.evaluated_permission ?? null),
        runner:
          event.type === "agent.mcp_tool_use"
            ? { kind: "mcp", server: event.mcp_server_name }
            : { kind: event.type === "agent.tool_use" ? "sandbox" : "custom" },
        threadId: event.session_thread_id ?? null,
      };
    }
    case "agent.mcp_tool_result": {
      return toolResult(event, recorded, event.mcp_tool_use_id);
    }
    case "agent.tool_result": {
      return toolResult(event, recorded, event.tool_use_id);
    }
    case "user.custom_tool_result": {
      return toolResult(event, recorded, event.custom_tool_use_id);
    }
    case "user.tool_confirmation": {
      return {
        ...recorded,
        kind: "toolConfirmation",
        result: event.result,
        toolUseId: event.tool_use_id,
      };
    }
    default: {
      return null;
    }
  }
};

const sessionEvent = (event: SdkRecordedEvent, recorded: Recorded): AgentEvent | null => {
  switch (event.type) {
    case "session.status_running": {
      return { ...recorded, kind: "status", status: "running" };
    }
    case "session.status_rescheduled": {
      return { ...recorded, kind: "status", status: "rescheduled" };
    }
    case "session.status_terminated": {
      return { ...recorded, kind: "status", status: "terminated" };
    }
    case "session.status_idle": {
      return { ...recorded, kind: "idle", stopReason: toStopReason(event.stop_reason) };
    }
    case "session.usage": {
      return { ...recorded, costCents: cents(event.usage.list_cost), kind: "usage" };
    }
    case "session.error": {
      return {
        ...recorded,
        error: event.error.type,
        kind: "error",
        message: event.error.message,
        retrying: event.error.retry_status.type === "retrying",
      };
    }
    case "workflow_run.created": {
      return {
        ...recorded,
        kind: "workflowRunCreated",
        name: event.name,
        runId: event.workflow_run_id,
      };
    }
    case "workflow_run.status_ended": {
      return {
        ...recorded,
        kind: "workflowRunEnded",
        outcome: event.result.type,
        runId: event.workflow_run_id,
      };
    }
    default: {
      return null;
    }
  }
};

/** Maps one event of the stream or the history into ours. */
export const toAgentEvent = (event: SdkEvent): AgentEvent => {
  if (event.type === "event_start") {
    return { eventId: event.event.id, kind: "previewStart" };
  }
  if (event.type === "event_delta") {
    return {
      eventId: event.event_id,
      index: event.delta.index ?? 0,
      kind: "previewDelta",
      text: event.delta.content.text,
    };
  }
  const recorded = { id: event.id, processedAt: event.processed_at ?? null };
  return (
    messageEvent(event, recorded) ??
    toolEvent(event, recorded) ??
    sessionEvent(event, recorded) ?? { ...recorded, kind: "other", type: event.type }
  );
};

// An abort ends it quietly: the caller asked for that, so it is no failure.
const liveEvents = async function* liveEvents(
  stream: AsyncIterable<SdkEvent> | Iterable<SdkEvent>,
): AsyncGenerator<AgentEvent> {
  try {
    for await (const event of stream) {
      yield toAgentEvent(event);
    }
  } catch (error) {
    if (error instanceof APIUserAbortError) {
      return;
    }
    throw platformError(error);
  }
};

const text = (value: string) => [{ text: value, type: "text" as const }];

const toEventParams = (event: AgentUserEvent): BetaManagedAgentsEventParams => {
  switch (event.kind) {
    case "message": {
      return { content: text(event.text), type: "user.message" };
    }
    case "system": {
      return { content: text(event.text), type: "system.message" };
    }
    case "interrupt": {
      return { type: "user.interrupt" };
    }
    case "toolConfirmation": {
      return event.result === "allow"
        ? { result: "allow", tool_use_id: event.toolUseId, type: "user.tool_confirmation" }
        : {
            deny_message: event.denyMessage,
            result: "deny",
            tool_use_id: event.toolUseId,
            type: "user.tool_confirmation",
          };
    }
    case "customToolResult": {
      return {
        content: text(event.text),
        custom_tool_use_id: event.toolUseId,
        is_error: event.isError,
        type: "user.custom_tool_result",
      };
    }
    default: {
      const unknownEvent: never = event;
      return unknownEvent;
    }
  }
};

export interface AgentPlatformOptions {
  client: Anthropic;
  agentId: string;
  environmentId: string;
}

/** The platform over an SDK client, running sessions of `agentId` in `environmentId`. */
export const createAgentPlatform = ({
  agentId,
  client,
  environmentId,
}: AgentPlatformOptions): AgentPlatform => {
  const { sessions, vaults } = client.beta;

  const agentOf = (input: CreateAgentSession): SessionCreateParams["agent"] =>
    input.mcpServerUrl === undefined
      ? { id: agentId, type: "agent", version: input.agentVersion }
      : {
          id: agentId,
          mcp_servers: [{ name: DATAEMBED_MCP_SERVER, type: "url", url: input.mcpServerUrl }],
          type: "agent_with_overrides",
          version: input.agentVersion,
        };

  return {
    archiveSession: async (sessionId) => {
      await call(() => sessions.archive(sessionId));
    },

    createSession: async (input) =>
      toSession(
        await call(() =>
          sessions.create({
            agent: agentOf(input),
            budget: { max_list_cost: budgetAmount(input.budgetCents), type: "limit" },
            environment_id: environmentId,
            metadata: input.metadata,
            title: input.title,
            vault_ids: [...input.vaultIds],
          }),
        ),
      ),

    createVault: async (input) =>
      toVault(
        await call(() =>
          vaults.create({ display_name: input.displayName, metadata: input.metadata }),
        ),
      ),

    deleteSession: (sessionId) => deleted(() => sessions.delete(sessionId)),

    deleteVault: (vaultId) => deleted(() => vaults.delete(vaultId)),

    getSession: async (sessionId) => {
      try {
        return toSession(await sessions.retrieve(sessionId));
      } catch (error) {
        if (isNotFound(error)) {
          return null;
        }
        throw platformError(error);
      }
    },

    async *listEvents(sessionId, options) {
      try {
        for await (const event of sessions.events.list(sessionId, { order: options?.order })) {
          yield toAgentEvent(event);
        }
      } catch (error) {
        throw platformError(error);
      }
    },

    putCredential: async (vaultId, input) => {
      const credential = await call(() =>
        vaults.credentials.create(vaultId, {
          auth: { mcp_server_url: input.mcpServerUrl, token: input.token, type: "static_bearer" },
        }),
      );
      return credential.id;
    },

    sendEvents: async (sessionId, events) => {
      const sent = await call(() =>
        sessions.events.send(
          sessionId,
          { events: events.map(toEventParams) },
          // The SDK would resend one that timed out or hit a 409, 429 or 5xx, with no idempotency
          // key, so a message could post twice: whether to resend is the caller's call.
          { maxRetries: 0 },
        ),
      );
      return (sent.data ?? []).map((event) => event.id);
    },

    streamEvents: async (sessionId, options) => {
      try {
        return liveEvents(
          await sessions.events.stream(
            sessionId,
            options?.previews ? { event_deltas: ["agent.message"] } : {},
            { signal: options?.signal },
          ),
        );
      } catch (error) {
        if (error instanceof APIUserAbortError) {
          return liveEvents([]);
        }
        throw platformError(error);
      }
    },

    unwrapWebhook: (body, headers, signingKey) => {
      let payload: BetaWebhookEvent;
      try {
        payload = client.beta.webhooks.unwrap(body, {
          headers: Object.fromEntries(headers),
          key: signingKey,
        });
      } catch (error) {
        throw new AgentPlatformError("unauthorized", "The webhook delivery doesn't verify", {
          cause: error,
        });
      }
      return toAgentWebhookEvent(payload);
    },

    updateCredential: async (vaultId, credentialId, token) => {
      await call(() =>
        vaults.credentials.update(credentialId, {
          auth: { token, type: "static_bearer" },
          vault_id: vaultId,
        }),
      );
    },

    updateSession: async (sessionId, input) =>
      toSession(
        await call(() =>
          sessions.update(sessionId, {
            budget:
              input.budgetCents === undefined
                ? undefined
                : { max_list_cost: budgetAmount(input.budgetCents), type: "limit" },
            metadata: input.metadata,
            title: input.title,
          }),
        ),
      ),
  };
};

let deployment: AgentPlatform | null = null;

/** The deployment's platform, made on first use; null while availability says AI is off. */
export const deploymentAgentPlatform = (): AgentPlatform | null => {
  const settings = agentSettings();
  if (settings === null) {
    return null;
  }
  deployment ??= createAgentPlatform({
    agentId: settings.agentId,
    client: new Anthropic({ apiKey: settings.apiKey }),
    environmentId: settings.environmentId,
  });
  return deployment;
};
