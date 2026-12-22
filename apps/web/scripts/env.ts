const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The server `smoke.ts` drives: RUNTIME_ORIGIN, else local dev. */
export const smokeOrigin = () => text(process.env.RUNTIME_ORIGIN) ?? "http://localhost:3000";

/** The server `agent-smoke.ts` drives: AGENT_SMOKE_ORIGIN, else local dev. */
export const agentSmokeOrigin = () =>
  text(process.env.AGENT_SMOKE_ORIGIN) ?? "http://localhost:3000";
