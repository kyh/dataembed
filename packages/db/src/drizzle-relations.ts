/**
 * Relational graph for `db.query.*`, keyed by schema export name. Every table
 * from both schema files is included even when it declares no relation, since
 * better-auth's drizzle adapter also resolves its models through this graph.
 */
import { defineRelations } from "drizzle-orm";

import * as schema from "./drizzle-schema";
import * as schemaAuth from "./drizzle-schema-auth";

export const relations = defineRelations({ ...schemaAuth, ...schema }, (r) => ({
  searchCriteria: {
    evaluations: r.many.searchResultEvaluations(),
    session: r.one.searchSessions({ from: r.searchCriteria.sessionId, to: r.searchSessions.id }),
  },
  searchEnrichments: {
    session: r.one.searchSessions({
      from: r.searchEnrichments.sessionId,
      to: r.searchSessions.id,
    }),
    values: r.many.searchResultEnrichmentValues(),
  },
  searchQueries: {
    session: r.one.searchSessions({ from: r.searchQueries.sessionId, to: r.searchSessions.id }),
    sources: r.many.searchResultSources(),
  },
  searchResultEnrichmentValues: {
    enrichment: r.one.searchEnrichments({
      from: r.searchResultEnrichmentValues.enrichmentId,
      to: r.searchEnrichments.id,
    }),
    result: r.one.searchResults({
      from: r.searchResultEnrichmentValues.resultId,
      to: r.searchResults.id,
    }),
  },
  searchResultEvaluations: {
    criterion: r.one.searchCriteria({
      from: r.searchResultEvaluations.criterionId,
      to: r.searchCriteria.id,
    }),
    result: r.one.searchResults({
      from: r.searchResultEvaluations.resultId,
      to: r.searchResults.id,
    }),
  },
  searchResultSources: {
    query: r.one.searchQueries({ from: r.searchResultSources.queryId, to: r.searchQueries.id }),
    result: r.one.searchResults({ from: r.searchResultSources.resultId, to: r.searchResults.id }),
  },
  searchResults: {
    enrichmentValues: r.many.searchResultEnrichmentValues(),
    evaluations: r.many.searchResultEvaluations(),
    session: r.one.searchSessions({ from: r.searchResults.sessionId, to: r.searchSessions.id }),
    sources: r.many.searchResultSources(),
  },
  searchSessions: {
    criteria: r.many.searchCriteria(),
    enrichments: r.many.searchEnrichments(),
    queries: r.many.searchQueries(),
    results: r.many.searchResults(),
    user: r.one.user({ from: r.searchSessions.userId, to: r.user.id }),
  },
}));
