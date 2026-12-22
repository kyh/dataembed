const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** This process's variables, whole, for a child process. */
export const inheritedEnv = () => process.env;

/** The first port `pnpm ci:local` serves on. */
export const ciLocalPort = () => Number(text(process.env.CI_LOCAL_PORT) ?? "3100");

/** The Postgres `pnpm ci:local` makes its databases on, when not the local one. */
export const ciLocalPostgresUrl = () => text(process.env.CI_LOCAL_POSTGRES_URL);

/** The Developer ID a Mac release is signed with, when named. */
export const signingIdentity = () => text(process.env.APPLE_SIGNING_IDENTITY);

/** The app `pnpm prove` drives: PROVE_URL, else the local dev server on PORT. */
export const appUrl = () =>
  text(process.env.PROVE_URL) ?? `http://localhost:${text(process.env.PORT) ?? "3000"}`;

/** A Chromium for `pnpm prove` other than the one playwright-core installed, such as a system one. */
export const chromiumPath = () => text(process.env.PROVE_CHROMIUM);
