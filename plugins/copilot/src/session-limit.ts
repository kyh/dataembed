import { z } from "zod";

const optionSchema = z.object({ id: z.string(), label: z.string() });

/** eve's prompt at a session's token or cost limit; its options: the go-ahead, then the stop. */
const sessionLimitSchema = z.object({
  kind: z.literal("session-limit"),
  options: z.tuple([optionSchema, optionSchema]),
  prompt: z.string(),
  requestId: z.string(),
});

export type SessionLimit = z.infer<typeof sessionLimitSchema>;

/** A session-limit prompt comes alone: eve never batches it with another request. */
const requestedSchema = z.object({ requests: z.tuple([sessionLimitSchema]) });
const resolvedSchema = z.object({ resolutions: z.array(z.object({ requestId: z.string() })) });

interface StreamEvent {
  data?: unknown;
  type: string;
}

const settles = (event: StreamEvent, requestId: string) =>
  event.type === "input.resolved" &&
  resolvedSchema
    .safeParse(event.data)
    .data?.resolutions.some((resolution) => resolution.requestId === requestId) === true;

/**
 * The session-limit prompt holding the conversation, if any: the last one raised, unless
 * `input.resolved` settled it since. Read from the stream, not eve's projected state: a prompt's
 * id is made of the tokens used, so raised again after a Stop, with none spent since, it repeats
 * an id eve's reducers already settled, and they pass over it.
 */
export const heldAtLimit = (events: readonly StreamEvent[]): SessionLimit | null => {
  let held: SessionLimit | null = null;
  for (const event of events) {
    if (event.type === "input.requested") {
      held = requestedSchema.safeParse(event.data).data?.requests[0] ?? held;
    } else if (held && settles(event, held.requestId)) {
      held = null;
    }
  }
  return held;
};
