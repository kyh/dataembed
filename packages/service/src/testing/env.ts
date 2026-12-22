const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The app's own connection, which under test must be the test database. */
export const postgresUrl = () => text(process.env.POSTGRES_URL);

/** Our database the suites run on, or undefined when unset or blank. */
export const testPostgresUrl = () => text(process.env.TEST_POSTGRES_URL);

/** The "customer" database the suites connect: TEST_DATASOURCE_URL, else the test database. */
export const testDataSourceUrl = () => text(process.env.TEST_DATASOURCE_URL) ?? testPostgresUrl();

/** Whether this run is CI's, where a skipped database suite would hide a failure. */
export const runsInCi = () => text(process.env.CI) !== undefined;

/** A copy of this process's whole environment, for a child process to inherit. */
export const inheritedEnv = () => ({ ...process.env });

/** Sets what the service's `env` parses on import, so call it before anything loads `../env.ts`. */
export const setEnv = (values: Readonly<Record<string, string>>) => {
  Object.assign(process.env, values);
};

/** Sets `key` to `value` where it is unset or blank. */
export const setEnvDefault = (key: string, value: string) => {
  process.env[key] = text(process.env[key]) ?? value;
};

/** Removes `key`, so nothing loaded after this call sees it. */
export const unsetEnv = (key: string) => {
  Reflect.deleteProperty(process.env, key);
};
