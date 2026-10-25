/**
 * Relational graph for `db.query.*`, keyed by schema export name. Every table
 * from both schema files is included even when it declares no relation, since
 * better-auth's drizzle adapter also resolves its models through this graph.
 */
import { defineRelations } from "drizzle-orm";

import * as schema from "./drizzle-schema";
import * as schemaAuth from "./drizzle-schema-auth";

export const relations = defineRelations({ ...schemaAuth, ...schema }, (r) => ({
  attribute: {
    object: r.one.crmObject({ from: r.attribute.objectId, to: r.crmObject.id }),
  },
  crmObject: {
    attributes: r.many.attribute(),
    dataSource: r.one.dataSource({ from: r.crmObject.dataSourceId, to: r.dataSource.id }),
    views: r.many.view(),
  },
  dataSource: {
    objects: r.many.crmObject(),
  },
  run: {
    events: r.many.runEvent(),
  },
  runEvent: {
    run: r.one.run({ from: r.runEvent.runId, to: r.run.id }),
  },
  view: {
    object: r.one.crmObject({ from: r.view.objectId, to: r.crmObject.id }),
  },
}));
