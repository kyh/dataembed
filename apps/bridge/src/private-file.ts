import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

const missingFile = z.object({ code: z.literal("ENOENT") });

/** A file only this user reads (0600 in a 0700 folder), or null when there is none. */
export const readPrivate = async (file: string) => {
  try {
    return await readFile(file);
  } catch (error) {
    if (missingFile.safeParse(error).success) {
      return null;
    }

    throw error;
  }
};

/** Replaces the file whole, readable by this user alone. */
export const writePrivate = async (file: string, data: string | Buffer) => {
  await mkdir(path.dirname(file), { mode: 0o700, recursive: true });
  await writeFile(file, data, { mode: 0o600 });
  await chmod(file, 0o600);
};

export const removePrivate = async (file: string) => {
  await rm(file, { force: true });
};
