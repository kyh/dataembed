import { continueRunHandler } from "@repo/service/runs/continue-handler";

/** The engine spends ~240 s per invocation; leave room for the response and the hand-off. */
export const maxDuration = 300;

interface ContinueParams {
  params: Promise<{ runId: string }>;
}

/**
 * The run engine's hand-off between invocations: when one invocation's time budget is spent it
 * POSTs here (with a bearer only the server can mint) and the run continues in this one.
 */
export const POST = async (request: Request, { params }: ContinueParams) => {
  const { runId } = await params;
  return continueRunHandler(request, runId);
};
