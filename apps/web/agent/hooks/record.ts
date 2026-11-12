import { defineHook } from "eve/hooks";

// A thread's history, and the session's row as its turns start and settle.
export default defineHook({
  events: {
    "*": async (event, ctx) => {
      const { recordEveFact } = await import("@repo/service/agent/eve-agent");
      await recordEveFact({
        auth: ctx.session.auth.current,
        eveSessionId: ctx.session.id,
        event,
        position: ctx.position,
      });
    },
  },
});
