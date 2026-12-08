import { JOB_ENDED_EVENT, JOB_ENDED_ROUTE, jobEndedInput } from "@repo/service/agent/job-events";
import { defineChannel, POST } from "eve/channels";

export default defineChannel({
  experimental: {
    subscriptions: {
      catalog: [
        {
          description:
            "A dataembed job (an AI fill, records found on the web, a plugin action's job) ended: done, cancelled, out of budget or failed. Subscribe right after starting one instead of waiting on it with jobs_get, then end your turn: you get a turn when it ends.",
          inputSchema: jobEndedInput,
          name: JOB_ENDED_EVENT,
        },
      ],
      onEvent: async ({ auth, subscription }) => {
        const { endedJobNotice } = await import("@repo/service/agent/job-subscriptions");

        return await endedJobNotice(auth, jobEndedInput.parse(subscription.input).jobId);
      },
      onSubscribe: async ({ auth, subscription }) => {
        const { watchJob } = await import("@repo/service/agent/job-subscriptions");

        await watchJob(auth, jobEndedInput.parse(subscription.input).jobId);
      },
    },
  },
  routes: [
    POST(JOB_ENDED_ROUTE, async (request, { experimental }) => {
      const { endedJobOf } = await import("@repo/service/agent/job-subscriptions");
      const jobId = await endedJobOf(request);

      if (jobId === null) {
        return new Response(null, { status: 401 });
      }

      const delivered = await experimental.subscriptions.emit(
        JOB_ENDED_EVENT,
        { jobId },
        { data: {}, id: jobId },
      );

      return Response.json({ delivered });
    }),
  ],
});
