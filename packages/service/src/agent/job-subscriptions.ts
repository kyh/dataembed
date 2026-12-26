import { call, ORPCError } from "@orpc/server";
import { toolNameOf } from "@repo/contract/agent-catalog";
import { isJobActive } from "@repo/contract/job/job-schema";
import { db } from "@repo/db/drizzle-client";
import { extractBearerToken } from "eve/channels/auth";

import { presentJob } from "../agent-tools/presenters/jobs.ts";
import { appRouter } from "../root-router.ts";
import { ownSlugOf } from "../workspace/resolve-workspace.ts";
import { eveCallerOf } from "./eve-admission.ts";
import { verifyEveToken } from "./eve-token.ts";
import { jobEndedNotice } from "./job-events.ts";
import { agentSessionPrincipal } from "./session-principal.ts";
import { phaseOf } from "./session-state.ts";

type SubscriberAuth = Parameters<typeof eveCallerOf>[0];

const refused = (message: string) => ({ message, ok: false }) as const;

const readJob = async (auth: SubscriberAuth, jobId: string) => {
  const { agentSessionId, userId, workspaceId } = eveCallerOf(auth);
  const acting = await agentSessionPrincipal(agentSessionId, workspaceId, userId);

  if (!acting.ok) {
    return refused(acting.message);
  }

  const { principal } = acting;

  if (principal.kind === "visitor_session") {
    return refused("There are no jobs to watch in the public demo.");
  }

  try {
    const { job } = await call(
      appRouter.jobs.get,
      { jobId, waitSeconds: 0, workspace: await ownSlugOf(principal) },
      { context: { headers: new Headers(), principal } },
    );

    return { job, ok: true } as const;
  } catch (error) {
    if (error instanceof ORPCError) {
      return refused(error.message);
    }

    throw error;
  }
};

/**
 * Lets a session watch a job only while it runs, and only one its person may read now: what
 * `jobs_get` refuses, the subscription does, in the same words.
 */
export const watchJob = async (auth: SubscriberAuth, jobId: string) => {
  const read = await readJob(auth, jobId);

  if (!read.ok) {
    throw new Error(read.message);
  }

  if (!isJobActive(read.job)) {
    throw new Error(
      `That job already ended (${read.job.status}): read it with ${toolNameOf(["jobs", "get"])}.`,
    );
  }
};

/**
 * The notice a watching session receives, read afresh as its person: null when they may no longer
 * read the job, so a removed member hears nothing.
 */
export const endedJobNotice = async (auth: SubscriberAuth, jobId: string) => {
  const read = await readJob(auth, jobId);

  return !read.ok || isJobActive(read.job)
    ? null
    : jobEndedNotice(jobId, JSON.stringify(presentJob(read.job)));
};

/**
 * The job a request says ended: only main mints the token it carries, for the job's own caller,
 * and only a job that finished counts.
 */
export const endedJobOf = async (request: Request) => {
  const token = extractBearerToken(request.headers.get("authorization"));

  if (token === null || token === undefined) {
    return null;
  }

  const verified = await verifyEveToken(token);

  if (!verified.ok) {
    return null;
  }

  const { agentSessionId, workspaceId } = verified.subject;

  const row = await db.query.agentSessions.findFirst({
    where: { id: agentSessionId, workspaceId },
  });

  return row !== undefined && row.kind !== "thread" && phaseOf(row).phase === "finished"
    ? row.id
    : null;
};
