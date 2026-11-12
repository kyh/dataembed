import { defineHook } from "eve/hooks";

// A thread's history, and the session's row as its turns start and settle. A copy that `fan_out`
// opened acts as the same session, but its turns are the call's, not the session's.
export default defineHook({
  events: {
    "*": async (event, ctx) => {
      if (ctx.session.parent !== undefined) {
        return;
      }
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
