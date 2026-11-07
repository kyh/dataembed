import type { ConversationInput, InputResponse } from "eve/client";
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
 * `input.resolved` settled it since or a turn was cancelled, which drops a prompt and resolves
 * nothing. Read from the stream, not eve's projected state: a prompt's id is made of the tokens
 * used, so raised again after a Stop, with none spent since, it repeats an id eve's reducers
 * already settled, and they pass over it.
 */
export const heldAtLimit = (events: readonly StreamEvent[]): SessionLimit | null => {
  let held: SessionLimit | null = null;
  for (const event of events) {
    if (event.type === "input.requested") {
      held = requestedSchema.safeParse(event.data).data?.requests[0] ?? held;
    } else if (event.type === "turn.cancelled" || (held && settles(event, held.requestId))) {
      held = null;
    }
  }
  return held;
};

interface AnswerRoutes {
  /** eve's store: it marks the input answered, and refuses an id it doesn't hold open. */
  respond: (responses: readonly InputResponse[]) => Promise<void>;
  session: {
    respond: (responses: readonly InputResponse[]) => Promise<{ result: () => Promise<object> }>;
  };
}

/**
 * Sends an answer by the route that takes it. A session-limit prompt raised again repeats an id
 * the store no longer holds open: settled, or marked answered by an answer eve dropped with a
 * cancelled turn, which nothing ever settles. The session takes that id. A message naming an
 * option is no answer, as eve joins it to a message it holds at the prompt and then matches
 * neither option.
 */
export const deliverAnswer = async (
  responses: readonly InputResponse[],
  status: ConversationInput["status"] | undefined,
  { respond, session }: AnswerRoutes,
) => {
  if (status === undefined || status === "open") {
    await respond(responses);
  } else {
    const response = await session.respond(responses);
    await response.result();
  }
};
