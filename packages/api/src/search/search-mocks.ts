import type { searchRouter } from "./search-router";
import type { inferRouterOutputs } from "@trpc/server";
import { verdictToBoolean } from "./search-utils";

export type MockSession = inferRouterOutputs<
  typeof searchRouter
>["getSession"]["session"];

export const mockSearchSession = (): MockSession => {
  const now = new Date();

  return {
    id: "00000000-0000-0000-0000-000000000000",
    userId: null,
    originalQuery: "Best frameworks for building AI-powered research tools",
    normalizedQuery: "best frameworks building ai powered research tools",
    notes: "Sample session to demonstrate spreadsheet UI binding",
    status: "processing",
    metadata: {},
    createdAt: now,
    updatedAt: now,
    queries: [
      {
        id: "10000000-0000-0000-0000-000000000000",
        sessionId: "00000000-0000-0000-0000-000000000000",
        query: "ai research tool frameworks",
        reasoning: "Automatically generated subquery",
        status: "processing",
        orderIndex: 0,
        metadata: {},
        createdAt: now,
        updatedAt: now,
        executedAt: null,
        results: [
          {
            id: "20000000-0000-0000-0000-000000000000",
            queryId: "10000000-0000-0000-0000-000000000000",
            url: "https://example.com/platform-a",
            normalizedUrl: "https://example.com/platform-a",
            title: "Platform A",
            snippet:
              "Platform A is tailored for researchers building agent workflows.",
            rank: 1,
            matchVerdict: "match",
            metadata: {},
            rawData: null,
            createdAt: now,
            updatedAt: now,
            evaluations: [
              {
                id: "40000000-0000-0000-0000-000000000000",
                resultId: "20000000-0000-0000-0000-000000000000",
                criterionId: "30000000-0000-0000-0000-000000000000",
                status: "match",
                evidence: "Product docs describe autonomous job orchestration",
                metadata: {},
                createdAt: now,
                updatedAt: now,
                criterion: {
                  id: "30000000-0000-0000-0000-000000000000",
                  sessionId: "00000000-0000-0000-0000-000000000000",
                  label: "Supports autonomous agents",
                  description:
                    "Whether the platform provides primitives for background jobs",
                  orderIndex: 0,
                  metadata: {},
                  createdAt: now,
                  updatedAt: now,
                },
              },
            ],
          },
        ],
      },
    ],
    criteria: [
      {
        id: "30000000-0000-0000-0000-000000000000",
        sessionId: "00000000-0000-0000-0000-000000000000",
        label: "Supports autonomous agents",
        description:
          "Whether the platform provides primitives for background jobs",
        orderIndex: 0,
        metadata: {},
        createdAt: now,
        updatedAt: now,
      },
    ],
  } satisfies MockSession;
};

export type SpreadsheetRow = {
  url: string;
  title: string | null;
  verdict: ReturnType<typeof verdictToBoolean>;
  verdictLabel: string;
  criteria: Record<string, ReturnType<typeof verdictToBoolean>>;
};

export const sessionToSpreadsheetRows = (
  session: MockSession,
): SpreadsheetRow[] => {
  const criterionById = new Map(
    session.criteria.map((criterion) => [criterion.id, criterion]),
  );

  return session.queries.flatMap((query) =>
    query.results.map((result) => {
      const criteriaVerdicts: SpreadsheetRow["criteria"] = {};

      result.evaluations.forEach((evaluation) => {
        const criterion = criterionById.get(evaluation.criterionId);
        if (!criterion) return;
        criteriaVerdicts[criterion.label] = verdictToBoolean(evaluation.status);
      });

      return {
        url: result.normalizedUrl ?? result.url,
        title: result.title,
        verdict: verdictToBoolean(result.matchVerdict),
        verdictLabel: result.matchVerdict,
        criteria: criteriaVerdicts,
      } satisfies SpreadsheetRow;
    }),
  );
};

export const mockSpreadsheetRows = () =>
  sessionToSpreadsheetRows(mockSearchSession());
