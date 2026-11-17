// A frame's HTML is trusted code, not contained data: no sandbox flag or CSP directive stops a
// document navigating itself, so whatever its calls answer can leave in a URL. Hence the host
// narrows what it answers (`panelCallVerdict`), runs writes only while the viewer uses the panel,
// confirms destructive ones, and tears a frame down once it navigates. The bridge's port is born in
// the document the host wrote, before any author code runs, and comes with the nonce the host wrote
// there: a page the frame navigates to, or one a browser restores into its iframe, never holds it.
import { z } from "zod";

import type { Access, Scope } from "../access";
import { objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { jsonObjectSchema, jsonValueSchema } from "../crm/value-schema";
import type { ProcedurePath } from "../procedure-path";
import { procedureNameSchema, procedurePathOf } from "../procedure-path";
import { utf8Length } from "../text";

export const FRAME_HTML_MAX_BYTES = 256 * 1024;
const MAX_FRAME_CALLS = 20;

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
    .refine((html) => utf8Length(html) <= FRAME_HTML_MAX_BYTES, {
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

const frameNonceSchema = z.string().regex(/^[\w-]{16,64}$/u);

/** What the frame's document posts its parent first, with its end of the bridge. */
export const frameConnectSchema = z.strictObject({
  nonce: frameNonceSchema,
  type: z.literal(FRAME_CONNECT),
});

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

// A string, not a function's toString: bundlers rewrite functions (helpers, renamed bindings) into
// code the frame doesn't have.
const frameBootstrap = (nonce: string) => `(() => {
  "use strict";
  const { port1: port, port2 } = new MessageChannel();
  let context = null;
  let nextId = 0;
  const pending = new Map();
  const handlers = { context: new Set(), invalidate: new Set() };
  const send = (message) => port.postMessage(message);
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
  port.onmessage = receive;
  window.parent.postMessage({ nonce: ${JSON.stringify(nonce)}, type: ${JSON.stringify(FRAME_CONNECT)} }, "*", [port2]);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(() => {
      // Out of view the frame has no box, and its height says nothing.
      if (window.innerWidth === 0) return;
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
 * can only narrow it). `nonce` is the host's, fresh for each document it writes.
 */
export const frameDocument = (html: string, nonce: string) =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${FRAME_CSP}"><script>${frameBootstrap(frameNonceSchema.parse(nonce))}</script></head><body>${html}</body></html>`;

export interface FrameCallAccess {
  callers: Access["callers"];
  destructive?: true;
  invalidates?: readonly string[];
  irreversible?: true;
  kind: Access["kind"];
  openWorld?: true;
  scope?: Scope;
}

/** How a panel (a spec or a frame) finds a procedure's access: the contract's `accessAt`. */
export type PanelAccessAt = (path: ProcedurePath) => FrameCallAccess | undefined;

export type FrameCallVerdict =
  | { allowed: true; destructive: boolean; kind: Access["kind"]; path: ProcedurePath }
  | { allowed: false; reason: string };

const refused = (reason: string): FrameCallVerdict => ({ allowed: false, reason });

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
export const panelCallVerdict = (name: string, accessAt: PanelAccessAt): FrameCallVerdict => {
  const path = procedurePathOf(name);
  const access = accessAt(path);
  if (access === undefined) {
    return refused(`${name} isn't a procedure`);
  }
  if (access.callers !== "agents") {
    return refused(`${name} is for people only, in the app`);
  }
  if (access.irreversible) {
    return refused(`${name} can't be undone, so a panel may not call it`);
  }
  if (access.scope === "admin") {
    return refused(`${name} is for owners and admins, so a panel may not call it`);
  }
  if (access.openWorld) {
    return refused(`${name} reaches outside the workspace, so a panel may not call it`);
  }
  if (changesPlugins(access)) {
    return refused(`${name} changes plugins, so a panel may not call it`);
  }
  return { allowed: true, destructive: access.destructive === true, kind: access.kind, path };
};

export const frameCallAllowed = (
  name: string,
  declared: readonly string[],
  accessAt: PanelAccessAt,
): FrameCallVerdict =>
  declared.includes(name)
    ? panelCallVerdict(name, accessAt)
    : refused(`${name} isn't among the calls this panel declares`);
