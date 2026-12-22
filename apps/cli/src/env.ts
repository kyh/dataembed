const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** This process's variables the command reads; blank counts as unset. */
export const commandEnv = () => ({
  DATAEMBED_API_KEY: text(process.env.DATAEMBED_API_KEY),
  DATAEMBED_URL: text(process.env.DATAEMBED_URL),
  DATAEMBED_WORKSPACE: text(process.env.DATAEMBED_WORKSPACE),
});
