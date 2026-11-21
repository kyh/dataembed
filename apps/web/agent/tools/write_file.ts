import definition from "eve/tools/write_file";
import { defineDynamic } from "eve/tools";

export default defineDynamic(async (ctx) => {
  const { sessionReachesOut } = await import("@repo/service/agent/eve-agent");

  const reaches = await ctx.memo(["reaches-out", ctx.session.id], () =>
    sessionReachesOut(ctx.session.auth.current),
  );

  return reaches ? definition : null;
});
