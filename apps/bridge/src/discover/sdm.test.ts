import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseSdmStatus } from "./sdm";

const STATUS = `
     DATASOURCE NAME               STATUS            PORT     TYPE
     prod-crm (read only)          connected         10001    postgres
     analytics                     not connected     10002    redshift
     cache                         connected         10003    redis
     aurora-orders                 connected         127.0.0.1:10004    aurora-postgres-iam

     SERVER                        STATUS            PORT     TYPE
     bastion                       connected         10010    ssh
`;

describe("sdm status", () => {
  test("keeps the Postgres datasources, with their listeners' ports and how to connect them", () => {
    assert.deepEqual(
      parseSdmStatus(STATUS).map(({ host, name, note, port }) => ({ host, name, note, port })),
      [
        { host: "localhost", name: "prod-crm (read only)", note: null, port: 10_001 },
        {
          host: "localhost",
          name: "analytics",
          note: "not connected: run sdm connect analytics",
          port: 10_002,
        },
        { host: "127.0.0.1", name: "aurora-orders", note: null, port: 10_004 },
      ],
    );
  });

  test("finds its columns by the header, in any order, and skips what doesn't fit", () => {
    const reordered = [
      "TYPE        PORT    STATUS       DATASOURCE NAME",
      "postgres    10007   connected    billing",
      "postgres    none    connected    broken",
      "",
      "postgres    10008   connected    after a blank line, with no header",
    ].join("\n");

    assert.deepEqual(
      parseSdmStatus(reordered).map(({ name, port, source }) => ({ name, port, source })),
      [{ name: "billing", port: 10_007, source: "sdm" }],
    );
    assert.deepEqual(parseSdmStatus("You are not logged in. Run sdm login."), []);
  });
});
