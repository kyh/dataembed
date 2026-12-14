/** Stored sources and desktop connection links both use the Postgres connection schema. */
export const STORED_SOURCE_TYPE = "postgres";

export const sourceForms = <T extends { id: string; pluginId: string; core: boolean }>(
  registered: readonly T[],
  enabled: readonly string[],
) => {
  const choices = registered.filter((form) => form.core || enabled.includes(form.pluginId));

  return {
    choices,
    resolve: (id: string | null) => {
      if (id === null) {
        return choices.length === 1 ? choices[0] : null;
      }

      return choices.find((form) => form.id === id) ?? null;
    },
  };
};
