import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import type { DemoServerBinding } from "@repo/plugin-sdk/contributions/demos";
import { definePluginServer } from "@repo/plugin-sdk/server";
import { z } from "zod";

import { SQL as DEALFLOW } from "./dealflow/sql.ts";
import dealflowTemplate from "./dealflow/template.json" with { type: "json" };
import { manifest } from "./manifest.ts";
import { SQL as ORDER_OPS } from "./order-ops/sql.ts";
import orderOpsTemplate from "./order-ops/template.json" with { type: "json" };
import { SQL as SALES } from "./sales/sql.ts";
import salesTemplate from "./sales/template.json" with { type: "json" };
import { SQL as SUPPORT_DESK } from "./support-desk/sql.ts";
import supportDeskTemplate from "./support-desk/template.json" with { type: "json" };

const demoTemplateSchema = z.strictObject({
  bindings: z.record(z.string(), z.string()),
  document: jsonObjectSchema,
});

export default definePluginServer(manifest, {
  demos: {
    dealflow: { sql: DEALFLOW, template: demoTemplateSchema.parse(dealflowTemplate) },
    "order-ops": { sql: ORDER_OPS, template: demoTemplateSchema.parse(orderOpsTemplate) },
    sales: { sql: SALES, template: demoTemplateSchema.parse(salesTemplate) },
    "support-desk": { sql: SUPPORT_DESK, template: demoTemplateSchema.parse(supportDeskTemplate) },
  } satisfies Record<string, DemoServerBinding>,
});
