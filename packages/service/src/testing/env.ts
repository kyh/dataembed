const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The test database, or undefined when unset or blank. */
export const testPostgresUrl = () => text(process.env.TEST_POSTGRES_URL);

/** The customer database the suites connect: its own when set, else the test database. */
export const testDataSourceUrl = () => text(process.env.TEST_DATASOURCE_URL) ?? testPostgresUrl();

/** The database the app's own connection opens in this process. */
export const appPostgresUrl = () => text(process.env.POSTGRES_URL);

/** True where the database suites must run. */
export const inCi = () => text(process.env.CI) !== undefined;

/** Sets variables for this test process, before anything loads the service's `env.ts`. */
export const setTestEnv = (values: Readonly<Record<string, string>>) => {
  Object.assign(process.env, values);
};

/** Sets a variable this test process has no value for. */
export const defaultTestEnv = (name: string, value: string) => {
  process.env[name] ??= value;
};

/** Removes a variable from this test process. */
export const clearTestEnv = (name: string) => {
  Reflect.deleteProperty(process.env, name);
};

/** A copy of this process's variables, for a child process. */
export const inheritedEnv = () => ({ ...process.env });
