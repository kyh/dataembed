// For the runtime checks: under `next start` the sample is the one database a workspace can reach.
import postgres from "postgres";

import { quoteIdent } from "../datasource/sql";
import { env } from "../env";
import { sampleName } from "../sample/sample-database";

/** As the role, so what it creates is the sample's. */
export const alterSample = async (organizationId: string, sql: string) => {
  if (env.SAMPLE_DATABASE_URL === undefined) {
    throw new Error("SAMPLE_DATABASE_URL is unset: there is no sample to change.");
  }
  const name = quoteIdent(sampleName(organizationId));
  const admin = postgres(env.SAMPLE_DATABASE_URL, { max: 1, onnotice: () => null });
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
