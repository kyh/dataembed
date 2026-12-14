import { readdirSync, readFileSync } from "node:fs";

import { pluginIdSchema } from "@repo/contract/plugin/type-id";
import { z } from "zod";

const PLUGINS_DIR = new URL("../../../plugins/", import.meta.url);

const packageSchema = z.object({
  dependencies: z.record(z.string(), z.string()).default({}),
  devDependencies: z.record(z.string(), z.string()).default({}),
  exports: z.record(z.string(), z.string()),
  name: z.string(),
  peerDependencies: z.record(z.string(), z.string()).default({}),
});

export const pluginDirs = readdirSync(PLUGINS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => pluginIdSchema.parse(entry.name))
  .toSorted();

export const packageIn = (dir: URL) =>
  packageSchema.parse(JSON.parse(readFileSync(new URL("package.json", dir), "utf-8")));

export const packageOf = (id: string) => packageIn(new URL(`${id}/`, PLUGINS_DIR));

export const bundleEntries = (entry: "app" | "manifest" | "server") => {
  const binding = entry === "manifest" ? "manifest" : "default";

  const lines = pluginDirs.flatMap((id) => {
    const pkg = packageOf(id);

    if (pkg.name !== `@repo/plugin-${id}` || (pkg.exports["./manifest"] ?? "") === "") {
      throw new Error(`plugins/${id} must be @repo/plugin-${id} and export ./manifest`);
    }

    return (pkg.exports[`./${entry}`] ?? "") === ""
      ? []
      : [`export { ${binding} as plugin_${id.replaceAll("-", "_")} } from "${pkg.name}/${entry}";`];
  });

  return `${lines.join("\n")}\n`;
};
