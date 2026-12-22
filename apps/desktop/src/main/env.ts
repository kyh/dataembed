const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The local web app's port, where a development window loads it. */
export const devPort = () => text(process.env.PORT) ?? "3000";
