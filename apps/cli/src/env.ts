const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The variables the command reads; blank counts as unset. */
export type CommandEnv = Readonly<{
  DATAEMBED_API_KEY?: string | undefined;
  DATAEMBED_URL?: string | undefined;
  DATAEMBED_WORKSPACE?: string | undefined;
}>;

/** This process's variables, as the command reads them. */
export const commandEnv = () =>
  ({
    DATAEMBED_API_KEY: text(process.env.DATAEMBED_API_KEY),
    DATAEMBED_URL: text(process.env.DATAEMBED_URL),
    DATAEMBED_WORKSPACE: text(process.env.DATAEMBED_WORKSPACE),
  }) satisfies CommandEnv;
