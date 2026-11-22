import { defineHook } from "eve/hooks";

export default defineHook({
  events: {
    "*": async (event, ctx) => {
      if (ctx.session.parent !== undefined) {
        return;
      }

      const { saveEveFact } = await import("@repo/service/agent/eve-agent");
      await saveEveFact({
        auth: ctx.session.auth.current,
        eveSessionId: ctx.session.id,
        event,
        position: ctx.position,
      });
    },
  },
});
