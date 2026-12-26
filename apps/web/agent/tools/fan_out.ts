import { defineDynamic, defineWorkflowTool } from "eve/tools";
import type { WorkflowToolContext } from "eve/tools";
import { z } from "zod";

const MAX_WORKING = 32;
const MAX_PARTS = 200;

interface PartResult {
  error?: string;
  part: string;
  reply: string | null;
  status: "cancelled" | "completed" | "failed";
}

const runPart = async (ctx: WorkflowToolContext, instructions: string, part: string) => {
  const response = await ctx
    .agent("agent")
    .send(`${instructions}\n\nYour part: ${part}`, { signal: ctx.abortSignal });

  const { error, reply, status } = await response.result();
  const result: PartResult = { part, reply: reply ?? null, status };

  if (error !== undefined) {
    result.error = error.message;
  }

  return result;
};

const fanOut = defineWorkflowTool({
  description: `Runs the parts of a big job at once, each in a fresh copy of you with your tools, and answers what each part reported. Use it when a job covers more than about 20 records or many sources: give every part the same instructions and its own share (its records' ids, or what it covers), and ask for a one-line report. A part sees neither the others nor this conversation. At most ${MAX_WORKING} run at a time.`,
  async execute({ instructions, parts }, ctx) {
    "use workflow";

    const runFrom: (start: number) => Promise<PartResult[]> = async (start) => {
      if (start >= parts.length) {
        return [];
      }

      const wave = parts.slice(start, start + MAX_WORKING);

      const done = await Promise.all(
        wave.map(async (part) => await runPart(ctx, instructions, part)),
      );

      return [...done, ...(await runFrom(start + MAX_WORKING))];
    };

    return { parts: await runFrom(0) };
  },
  inputSchema: z.object({
    instructions: z.string().min(1).describe("What every part does, and what it reports back"),
    parts: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_PARTS)
      .describe("Each part's own share of the job"),
  }),
});

export default defineDynamic(async (ctx) => {
  const { sessionFansOut } = await import("@repo/service/agent/eve-agent");

  const fansOut = await ctx.memo(
    ["fans-out", ctx.session.id],
    async () => await sessionFansOut(ctx.session.auth.current),
  );

  return fansOut ? fanOut : null;
});
