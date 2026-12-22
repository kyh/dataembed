const text = (value: string | undefined) => {
  const trimmed = value?.trim();

  return trimmed === "" ? undefined : trimmed;
};

/** The variables the bridge reads; blank counts as unset. */
export type BridgeEnv = Readonly<{
  APPDATA?: string | undefined;
  DATAEMBED_BRIDGE_CONFIG?: string | undefined;
  DATAEMBED_URL?: string | undefined;
  XDG_CONFIG_HOME?: string | undefined;
}>;

/** This process's variables, as the bridge reads them. */
export const bridgeEnv = () =>
  ({
    APPDATA: text(process.env.APPDATA),
    DATAEMBED_BRIDGE_CONFIG: text(process.env.DATAEMBED_BRIDGE_CONFIG),
    DATAEMBED_URL: text(process.env.DATAEMBED_URL),
    XDG_CONFIG_HOME: text(process.env.XDG_CONFIG_HOME),
  }) satisfies BridgeEnv;
