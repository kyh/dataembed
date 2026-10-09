import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import type { OpenAPIV3_2 } from "@orpc/openapi";

import type {
  searchCriteria,
  searchEnrichments,
  searchQueries,
  searchResultEnrichmentValues,
  searchResultEvaluations,
  searchResults,
  searchSessions,
} from "@repo/db/drizzle-schema";

import { protectedBase, publicBase } from "../base";
import {
  addCriterionInput,
  addEnrichmentInput,
  claimSessionsInput,
  createSearchSessionInput,
  listSearchSessionsInput,
  renameSessionInput,
  sessionIdInput,
} from "./search-schema";

type SearchSession = typeof searchSessions.$inferSelect;
type SearchCriterion = typeof searchCriteria.$inferSelect;
type SearchEnrichment = typeof searchEnrichments.$inferSelect;

/** Only the result columns the results UI and exports render; see `loadSessionWithRelations`. */
type WebsetResult = Pick<
  typeof searchResults.$inferSelect,
  "createdAt" | "id" | "matchVerdict" | "rank" | "status" | "title" | "url"
> & {
  enrichmentValues: (typeof searchResultEnrichmentValues.$inferSelect)[];
  evaluations: (typeof searchResultEvaluations.$inferSelect)[];
};

type Webset = SearchSession & {
  criteria: SearchCriterion[];
  enrichments: SearchEnrichment[];
  queries: (typeof searchQueries.$inferSelect)[];
  results: WebsetResult[];
  runAlive: boolean;
};

const requireSessionCookie = (
  current: OpenAPIV3_2.OperationObject,
): OpenAPIV3_2.OperationObject => ({
  ...current,
  security: [{ sessionCookie: [] }],
});

export const searchContract = {
  addCriterion: publicBase
    .meta(
      openapi({
        description:
          "Adds a yes/no criterion every result is verified against, with cited evidence. Start a run afterwards to evaluate it.",
        summary: "Add a criterion",
      }),
    )
    .input(addCriterionInput)
    .output(type<{ criterion: SearchCriterion }>()),

  addEnrichment: publicBase
    .meta(
      openapi({
        description:
          "Adds a column the agent extracts from each result's page, typed as text, url, number or date. Start a run afterwards to fill it.",
        summary: "Add an enrichment column",
      }),
    )
    .input(addEnrichmentInput)
    .output(type<{ enrichment: SearchEnrichment }>()),

  cancelRun: publicBase
    .meta(
      openapi({
        description: "Stops the webset's in-progress run. Rows found so far are kept.",
        summary: "Cancel a run",
      }),
    )
    .input(sessionIdInput)
    .output(type<{ ok: boolean }>()),

  claimSessions: protectedBase
    .meta(
      openapi({
        description:
          "Assigns anonymous websets (by id) to the signed-in user. Requires a session cookie.",
        spec: requireSessionCookie,
        summary: "Claim anonymous websets",
      }),
    )
    .input(claimSessionsInput)
    .output(type<{ claimed: number }>()),

  createSession: publicBase
    .meta(
      openapi({
        description:
          "Creates a webset from a plain-English query. Anonymous callers are rate limited per IP; the returned id is the capability to read it. Call startRun next.",
        summary: "Create a webset",
      }),
    )
    .input(createSearchSessionInput)
    .output(type<{ session: SearchSession }>()),

  deleteSession: publicBase
    .meta(
      openapi({
        description: "Permanently deletes a webset and its results.",
        summary: "Delete a webset",
      }),
    )
    .input(sessionIdInput)
    .output(type<{ deleted: boolean }>()),

  getSession: publicBase
    .meta(
      openapi({
        description:
          "Returns a webset with its criteria, enrichment columns, result rows, verdicts and cited evidence. Poll this while runAlive is true.",
        summary: "Get a webset",
      }),
    )
    .input(sessionIdInput)
    .output(type<{ session: Webset }>()),

  listSessions: protectedBase
    .meta(
      openapi({
        description: "Lists the signed-in user's websets, newest first. Requires a session cookie.",
        spec: requireSessionCookie,
        summary: "List your websets",
      }),
    )
    .input(listSearchSessionsInput)
    .output(type<{ sessions: (SearchSession & { resultCount: number })[] }>()),

  renameSession: publicBase
    .meta(
      openapi({
        description: "Sets a webset's display title.",
        summary: "Rename a webset",
      }),
    )
    .input(renameSessionInput)
    .output(type<Pick<SearchSession, "id" | "title">>()),

  startRun: publicBase
    .meta(
      openapi({
        description:
          "Starts the agent that searches the web, verifies each result against the criteria and fills enrichment columns. Returns 409 CONFLICT when a run is already in progress.",
        summary: "Start a run",
      }),
    )
    .input(sessionIdInput)
    .output(type<{ session: SearchSession }>()),
};
