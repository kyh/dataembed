// A frame's HTML is trusted code, not contained data: no sandbox flag or CSP directive stops a
// document navigating itself, so whatever its calls answer can leave in a URL. Hence the host
// narrows what it answers (`frameCallProblem`), runs writes only while the viewer uses the panel,
// confirms destructive ones, and tears a frame down once it navigates.
import { z } from "zod";

import type { Access, Scope } from "../access";
import type { ProcedurePath } from "../agent-catalog";
import { objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import type { JsonObject, JsonValue } from "../crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";

export const procedureNameSchema = z
  .string()
  .max(121)
  .regex(/^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/u, "Expected <namespace>.<procedure>");

export const procedurePathOf = (name: string): ProcedurePath => {
  const dot = name.indexOf(".");
  return [name.slice(0, dot), name.slice(dot + 1)];
};

export const FRAME_HTML_MAX_BYTES = 256 * 1024;
const MAX_FRAME_CALLS = 20;

const byteLength = (text: string) => new TextEncoder().encode(text).length;

export const frameBodySchema = z.strictObject({
  calls: z
    .array(procedureNameSchema)
    .max(MAX_FRAME_CALLS)
    .refine((calls) => new Set(calls).size === calls.length, "Each procedure is declared once")
    .describe(
      "Every procedure the frame calls (records.list): an agent tool that isn't irreversible, needs at most the write scope and stays in the workspace. Its writes run only while the viewer uses the panel",
    ),
  html: z
    .string()
    .min(1)
    .refine((html) => byteLength(html) <= FRAME_HTML_MAX_BYTES, {
      message: `At most ${FRAME_HTML_MAX_BYTES / 1024} KB of HTML`,
    })
    .describe("The frame's HTML, scripts and styles inline; window.dataembed reaches the app"),
  kind: z.literal("frame"),
});
export type FrameBody = z.infer<typeof frameBodySchema>;

export const FRAME_SANDBOX = "allow-scripts";

// base-uri and form-action don't fall back to default-src.
export const FRAME_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const FRAME_CONNECT = "dataembed:connect";

const callIdSchema = z.number().int().min(0);

const navigateTargetSchema = z.union([
  z.strictObject({ object: objectRefSchema, recordId: recordIdSchema }),
  z.strictObject({ object: objectRefSchema, view: z.string().min(1).max(100).optional() }),
]);
export type FrameNavigateTarget = z.infer<typeof navigateTargetSchema>;

const toastToneSchema = z.enum(["info", "success", "error"]);
export type FrameToastTone = z.infer<typeof toastToneSchema>;

export const frameMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    id: callIdSchema,
    input: jsonValueSchema.optional(),
    path: procedureNameSchema,
    type: z.literal("call"),
  }),
  z.strictObject({ height: z.number().min(0), type: z.literal("resize") }),
  z.strictObject({ to: navigateTargetSchema, type: z.literal("navigate") }),
  z.strictObject({
    object: objectRefSchema,
    recordId: recordIdSchema,
    type: z.literal("openRecord"),
  }),
  z.strictObject({
    message: z.string().trim().min(1).max(300),
    tone: toastToneSchema.default("info"),
    type: z.literal("toast"),
  }),
]);
export type FrameMessage = z.infer<typeof frameMessageSchema>;

const callErrorSchema = z.strictObject({
  code: z.string().min(1).max(64),
  message: z.string().max(2000),
});

export const hostMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({
    context: jsonObjectSchema,
    themeTokens: z.record(
      z
        .string()
        .regex(/^[a-z][a-z0-9-]*$/u)
        .max(64),
      z.string().max(200),
    ),
    type: z.literal("context"),
  }),
  z.discriminatedUnion("ok", [
    z.strictObject({
      data: jsonValueSchema.optional(),
      id: callIdSchema,
      ok: z.literal(true),
      type: z.literal("result"),
    }),
    z.strictObject({
      error: callErrorSchema,
      id: callIdSchema,
      ok: z.literal(false),
      type: z.literal("result"),
    }),
  ]),
  z.strictObject({ type: z.literal("invalidate") }),
]);
export type HostMessage = z.infer<typeof hostMessageSchema>;

export interface FrameEvents {
  context: JsonObject;
  invalidate: null;
}

export interface FrameApi {
  call: (path: string, input?: JsonValue) => Promise<JsonValue | undefined>;
  readonly context: JsonObject | null;
  navigate: (to: FrameNavigateTarget) => void;
  on: <E extends keyof FrameEvents>(
    event: E,
    handler: (value: FrameEvents[E]) => void,
  ) => () => void;
  openRecord: (object: string, recordId: string) => void;
  toast: (message: string, tone?: FrameToastTone) => void;
}

// A string, not a function's toString: bundlers rewrite functions (helpers, renamed bindings) into
// code the frame doesn't have.
const FRAME_BOOTSTRAP = `(() => {
  "use strict";
  let port = null;
  let context = null;
  let nextId = 0;
  const outbox = [];
  const pending = new Map();
  const handlers = { context: new Set(), invalidate: new Set() };
  const send = (message) => (port ? port.postMessage(message) : outbox.push(message));
  const emit = (event, value) => {
    for (const handler of handlers[event]) {
      try {
        handler(value);
      } catch (error) {
        console.error(error);
      }
    }
  };
  const receive = ({ data: message }) => {
    if (message.type === "result") {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      if (message.ok) {
        call.resolve(message.data);
      } else {
        call.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
      }
    } else if (message.type === "context") {
      context = message.context;
      for (const [name, value] of Object.entries(message.themeTokens)) {
        document.documentElement.style.setProperty("--" + name, value);
      }
      emit("context", context);
    } else if (message.type === "invalidate") {
      emit("invalidate", null);
    }
  };
  const connect = (event) => {
    if (event.source !== window.parent || !event.data || event.data.type !== ${JSON.stringify(FRAME_CONNECT)} || !event.ports || !event.ports[0]) return;
    window.removeEventListener("message", connect);
    port = event.ports[0];
    port.onmessage = receive;
    for (const message of outbox.splice(0)) port.postMessage(message);
  };
  window.addEventListener("message", connect);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      send({ height: Math.ceil(document.documentElement.getBoundingClientRect().height), type: "resize" });
    }).observe(document.documentElement);
  }
  window.dataembed = {
    call: (path, input) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { reject, resolve });
        send({ id, input, path, type: "call" });
      }),
    get context() {
      return context;
    },
    navigate: (to) => send({ to, type: "navigate" }),
    on: (event, handler) => {
      if (!handlers[event]) throw new Error("dataembed.on: no event " + event);
      handlers[event].add(handler);
      return () => handlers[event].delete(handler);
    },
    openRecord: (object, recordId) => send({ object, recordId, type: "openRecord" }),
    toast: (message, tone) => send({ message, tone: tone || "info", type: "toast" }),
  };
})();`;

/**
 * The CSP meta goes first so it holds before any author markup is parsed (a policy an author adds
 * can only narrow it).
 */
export const frameDocument = (html: string) =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>${FRAME_BOOTSTRAP}</script></head><body>${html}</body></html>`;

export interface FrameCallAccess {
  callers: Access["callers"];
  destructive?: true;
  invalidates?: readonly string[];
  irreversible?: true;
  kind: Access["kind"];
  openWorld?: true;
  scope?: Scope;
}

type FrameAccessAt = (path: ProcedurePath) => FrameCallAccess | undefined;

/**
 * A panel never changes plugins: a frame shared with everyone could otherwise give each viewer a
 * plugin of its own, with calls no admin saw it declare.
 */
const changesPlugins = (access: FrameCallAccess) =>
  access.invalidates?.includes("plugins") === true;

/**
 * A frame does what an agent can and nothing more, and a panel any member may see holds no admin's
 * reach and no other host's. Checked when a plugin is saved and on every call.
 */
export const frameCallProblem = (name: string, accessAt: FrameAccessAt): string | null => {
  const access = accessAt(procedurePathOf(name));
  if (access === undefined) {
    return `${name} isn't a procedure`;
  }
  if (access.callers !== "agents") {
    return `${name} is for people only, in the app`;
  }
  if (access.irreversible) {
    return `${name} can't be undone, so a panel may not call it`;
  }
  if (access.scope === "admin") {
    return `${name} is for owners and admins, so a panel may not call it`;
  }
  if (access.openWorld) {
    return `${name} reaches outside the workspace, so a panel may not call it`;
  }
  return changesPlugins(access) ? `${name} changes plugins, so a panel may not call it` : null;
};

export type FrameCallVerdict =
  | { allowed: true; destructive: boolean; kind: Access["kind"]; path: ProcedurePath }
  | { allowed: false; reason: string };

export const frameCallAllowed = (
  name: string,
  declared: readonly string[],
  accessAt: FrameAccessAt,
): FrameCallVerdict => {
  if (!declared.includes(name)) {
    return { allowed: false, reason: `${name} isn't among the calls this panel declares` };
  }
  const path = procedurePathOf(name);
  const access = accessAt(path);
  const problem = frameCallProblem(name, accessAt);
  if (access === undefined || problem !== null) {
    return { allowed: false, reason: problem ?? `${name} isn't a procedure` };
  }
  return { allowed: true, destructive: access.destructive === true, kind: access.kind, path };
};
