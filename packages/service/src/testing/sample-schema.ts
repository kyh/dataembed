import postgres from "postgres";

import { env } from "../env";
import { quoteIdent } from "../postgres/sql";
import { sampleName } from "../sample/sample-database";

/** As the role, so what it creates is the sample's. */
export const alterSample = async (workspaceId: string, sql: string) => {
  if (env.SAMPLE_DATABASE_URL === undefined) {
    throw new Error("SAMPLE_DATABASE_URL is unset: there is no sample to change.");
  }

  const name = quoteIdent(sampleName(workspaceId));

  const admin = postgres(env.SAMPLE_DATABASE_URL, {
    max: 1,
    connection: { client_min_messages: "error" },
  });

  try {
    await admin.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${name}`);
      await tx.unsafe(`SET LOCAL search_path = ${name}`);
      await tx.unsafe(sql);
    });
  } finally {
    await admin.end({ timeout: 1 });
  }
};
