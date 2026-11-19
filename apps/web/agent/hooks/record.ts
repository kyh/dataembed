import { defineHook } from "eve/hooks";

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
