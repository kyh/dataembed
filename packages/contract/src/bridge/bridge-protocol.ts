import { z } from "zod";

import type { CloseReason } from "./bridge-frames.ts";

/**
 * What a bridge and the server say inside a tunnel (`bridge-frames.ts`): the server opens it, then
 * each side's `data` frames carry messages, each a u32 length and that much JSON. A tunnel is one
 * Postgres connection on the bridge's computer, holding one transaction: the server's `begin`
 * names its login (the source's host, port, database and user, never a password: that is kept on
 * the bridge's computer) and its mode, each `run` is statements the server compiled, every value a
 * bound parameter, and the bridge answers each in turn. A `copy` tunnel hands the bridge a table
 * copy it runs on its own; a `password` tunnel hands it a password to keep, for one login.
 */
export const BRIDGE_PROTOCOL = 3;

/** Every call a bridge makes says its protocol here; one without it speaks the old byte relay. */
export const BRIDGE_PROTOCOL_HEADER = "x-dataembed-bridge-protocol";

/** What an old bridge is told, and what reads through it say, until its computer updates it. */
export const OUTDATED_BRIDGE_MESSAGE =
  "This bridge speaks an older protocol than this server: update it (git pull, then pnpm bridge, or update the Mac app).";

const SSL_MODES = ["verify-full", "disable"] as const;

const loginKeySchema = z.object({
  database: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().min(1).max(65_535),
  user: z.string().min(1),
});

/** What a password is kept for on the bridge's computer: one user on one database there. */
export type LoginKey = z.infer<typeof loginKeySchema>;

const bridgedLoginSchema = loginKeySchema.extend({
  ca: z.string().nullable(),
  sslMode: z.enum(SSL_MODES),
});

/**
 * How the bridge signs in to a local source: its host and port as that computer reaches them and
 * the server's settings; the password is the one kept there.
 */
export type BridgedLogin = z.infer<typeof bridgedLoginSchema>;

/** A source's whole login, for a copy's other side when it isn't the bridge's own. */
export const remoteLoginSchema = bridgedLoginSchema.extend({ password: z.string() });

export type RemoteLogin = z.infer<typeof remoteLoginSchema>;

const statementSchema = z.object({
  cellChars: z.number().int().positive().optional(),
  describe: z.boolean().optional(),
  params: z.array(z.string().nullable()),
  rowCap: z.number().int().positive().optional(),
  stopAtCap: z.boolean().optional(),
  text: z.string().min(1),
});

/**
 * One statement, run with the extended protocol, so it is one statement however it reads.
 * `cellChars`: what a cell keeps, a cut marking its result truncated. `describe`: described first,
 * and one that declares another number of parameters than `params` holds isn't run (its result
 * says how many it declares) and stops the batch. `rowCap`: the most rows its result keeps, cut
 * past them (truncated), its command and count still those of the whole statement; with
 * `stopAtCap`, it stops reading there instead, as a cursor does, its command and count unknown.
 */
export type BridgeStatement = z.infer<typeof statementSchema>;

const copySideSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("bridge"), login: bridgedLoginSchema }),
  z.object({ kind: z.literal("remote") }),
]);

export type CopySide = z.infer<typeof copySideSchema>;

const copyJobSchema = z.object({
  after: z.array(z.string()),
  before: z.array(z.string()),
  copy: z.string(),
  source: copySideSchema,
  statementTimeoutMs: z.number().int().positive(),
  tables: z.array(z.object({ into: z.string(), out: z.string() })),
  target: copySideSchema,
});

/**
 * A table copy the bridge's computer runs: `before` (enums, a replace's drops, the tables), each
 * table's rows (`out`, a COPY … TO STDOUT on the source, into `into`, a COPY … FROM STDIN), then
 * `after` (constraints, indexes, sequences), on the target in one transaction, all or nothing. The
 * source reads in one REPEATABLE READ READ ONLY transaction.
 */
export type CopyJob = z.infer<typeof copyJobSchema>;

/**
 * `begin` opens the tunnel's transaction; `readOnlySource` makes its connection refuse writes
 * whatever a transaction says. `run`'s `end` commits or rolls back once its statements ran.
 * `password` asks the bridge to keep a login's password, replacing the one it kept: it answers
 * `accepted` once it is saved there.
 */
export const serverMessageSchema = z.discriminatedUnion("type", [
  z.object({
    login: bridgedLoginSchema,
    mode: z.enum(["read_only", "read_write"]),
    readOnlySource: z.boolean(),
    type: z.literal("begin"),
  }),
  z.object({
    end: z.enum(["commit", "rollback"]).nullable(),
    statements: z.array(statementSchema),
    type: z.literal("run"),
  }),
  z.object({ type: z.literal("cancel") }),
  z.object({ job: copyJobSchema, type: z.literal("copy") }),
  z.object({ login: loginKeySchema, password: z.string().min(1), type: z.literal("password") }),
]);

export type ServerMessage = z.infer<typeof serverMessageSchema>;

const statementResultSchema = z.object({
  columns: z.array(z.object({ name: z.string(), type: z.number().int() })),
  command: z.string(),
  count: z.number().int().nullable(),
  durationMs: z.number(),
  parameters: z.number().int(),
  rows: z.array(z.array(z.string().nullable())),
  truncated: z.boolean(),
});

export type StatementResult = z.infer<typeof statementResultSchema>;

const serverErrorSchema = z.object({ code: z.string(), message: z.string() }).catchall(z.string());

/** Postgres's ErrorResponse, its fields by the names postgres.js gives them. */
export type ServerError = z.infer<typeof serverErrorSchema>;

/** `failed`: the statement after `results` failed, or the commit did once every one ran. */
export const bridgeMessageSchema = z.discriminatedUnion("type", [
  z.object({ results: z.array(statementResultSchema), type: z.literal("results") }),
  z.object({
    error: serverErrorSchema,
    results: z.array(statementResultSchema),
    type: z.literal("failed"),
  }),
  z.object({ type: z.literal("accepted") }),
]);

export type BridgeMessage = z.infer<typeof bridgeMessageSchema>;

/** What a bridge running a copy posts to `/api/bridge/copy`. */
export const copyReportSchema = z.discriminatedUnion("kind", [
  z.object({ copy: z.string(), kind: z.literal("login") }),
  z.object({
    copy: z.string(),
    kind: z.literal("progress"),
    rows: z.array(z.number().int().nonnegative().nullable()),
  }),
  z.object({
    copy: z.string(),
    error: z.string().max(4000).nullable(),
    kind: z.literal("finished"),
    rows: z.array(z.number().int().nonnegative().nullable()),
  }),
]);

export type CopyReport = z.infer<typeof copyReportSchema>;

/**
 * The bridge's own close codes, beside the socket codes it passes through. `NEEDS_SECRETS`: the
 * database asked for a password the computer doesn't have; `AUTH`: it refused the one kept there.
 * Either way the server asks a person for it and sends it there (`password`).
 */
export const BRIDGE_CLOSE_CODES = [
  "AUTH",
  "BLOCKED",
  "ERROR",
  "IDLE",
  "LOST",
  "NEEDS_SECRETS",
  "STOPPED",
  "TLS",
] as const;

export const bridgeCloseCodeSchema = z.enum(BRIDGE_CLOSE_CODES);

export type BridgeCloseCode = z.infer<typeof bridgeCloseCodeSchema>;

/** A tunnel's close, in one of the bridge's own codes. */
export const bridgeClose = (code: BridgeCloseCode, message: string) =>
  ({ code, message }) satisfies CloseReason;

const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

const LENGTH_BYTES = 4;

class MessageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageError";
  }
}

export const encodeMessage = (message: ServerMessage | BridgeMessage) => {
  const json = new TextEncoder().encode(JSON.stringify(message));
  const bytes = new Uint8Array(LENGTH_BYTES + json.length);
  new DataView(bytes.buffer).setUint32(0, json.length);
  bytes.set(json, LENGTH_BYTES);

  return bytes;
};

/** Messages as a tunnel's bytes arrive, cut anywhere: each push answers those it completed. */
export const messageReader = () => {
  let pending = new Uint8Array();

  return (chunk: Uint8Array) => {
    const joined = new Uint8Array(pending.length + chunk.length);
    joined.set(pending);
    joined.set(chunk, pending.length);
    const view = new DataView(joined.buffer);
    const messages: unknown[] = [];
    let offset = 0;

    while (joined.length - offset >= LENGTH_BYTES) {
      const length = view.getUint32(offset);

      if (length > MAX_MESSAGE_BYTES) {
        throw new MessageError("A message is over its limit.");
      }

      if (joined.length - offset - LENGTH_BYTES < length) {
        break;
      }

      const text = new TextDecoder().decode(
        joined.subarray(offset + LENGTH_BYTES, offset + LENGTH_BYTES + length),
      );

      try {
        messages.push(JSON.parse(text));
      } catch {
        throw new MessageError("A message isn't JSON.");
      }

      offset += LENGTH_BYTES + length;
    }

    pending = joined.slice(offset);

    return messages;
  };
};
