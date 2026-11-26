import { defineDynamic, defineMcpClientConnection } from "eve/connections";

export default defineDynamic(async (ctx) => {
  const { connectionHeaders, sessionConnections } = await import("@repo/service/agent/eve-agent");
  const auth = ctx.session.auth.current;

  const servers = await ctx.memo(
    ["connections", ctx.turn?.id ?? null],
    async () => await sessionConnections(auth),
  );

  if (servers.length === 0) {
    return null;
  }

  return Object.fromEntries(
    servers.map((server) => {
      const shared = {
        description: server.description,
        headers: async () => await connectionHeaders(auth, server.id),
        instanceKey: server.instanceKey,
        url: server.url,
      };

      const connection =
        server.allowedTools.length === 0
          ? defineMcpClientConnection(shared)
          : defineMcpClientConnection({ ...shared, tools: { allow: server.allowedTools } });

      return [server.name, connection];
    }),
  );
});
