const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The port `pnpm dev:web` serves on, which the shell opens under `pnpm dev:desktop`. */
export const devPort = () => text(process.env.PORT) ?? "3000";
