const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The server `pnpm prove` drives: RUNTIME_ORIGIN, else local dev on PORT. */
export const runtimeOrigin = () =>
  text(process.env.RUNTIME_ORIGIN) ?? `http://localhost:${text(process.env.PORT) ?? "3000"}`;

/** A Chromium for `pnpm prove` other than the one playwright-core installed, such as a system one. */
export const chromiumPath = () => text(process.env.PROVE_CHROMIUM);

/** The first port `pnpm ci:local` serves on. */
export const ciLocalPort = () => Number(text(process.env.CI_LOCAL_PORT) ?? "3100");

/** The server `pnpm ci:local` makes its databases on, or undefined for the local one. */
export const ciLocalPostgresUrl = () => text(process.env.CI_LOCAL_POSTGRES_URL);

/** The Developer ID identity a release signs with, or undefined to find it in the keychain. */
export const appleSigningIdentity = () => text(process.env.APPLE_SIGNING_IDENTITY);

/** A copy of this process's whole environment, for a child process to inherit. */
export const inheritedEnv = () => ({ ...process.env });
