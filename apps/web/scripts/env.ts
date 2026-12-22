const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

const LOCAL_ORIGIN = "http://localhost:3000";

/** The running server the smoke drives. */
export const runtimeOrigin = () => text(process.env.RUNTIME_ORIGIN) ?? LOCAL_ORIGIN;

/** The running server the owner's agent smoke drives. */
export const agentSmokeOrigin = () => text(process.env.AGENT_SMOKE_ORIGIN) ?? LOCAL_ORIGIN;
