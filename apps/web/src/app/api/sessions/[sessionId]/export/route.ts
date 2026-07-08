import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";

import { auth } from "@repo/api/auth/auth";
import { assertSessionAccess } from "@repo/api/search/search-access";
import { db } from "@repo/db/drizzle-client";
import { searchSessions } from "@repo/db/drizzle-schema";

const csvEscape = (value: string): string =>
  /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

const toCsv = (rows: string[][]): string =>
  rows.map((row) => row.map(csvEscape).join(",")).join("\r\n");

const errorResponse = (error: unknown): Response => {
  if (error instanceof TRPCError) {
    const status = error.code === "NOT_FOUND" ? 404 : error.code === "FORBIDDEN" ? 403 : 500;
    return Response.json({ error: error.message }, { status });
  }
  return Response.json({ error: "Export failed" }, { status: 500 });
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const format = new URL(request.url).searchParams.get("format") ?? "csv";

  if (format !== "csv" && format !== "json") {
    return Response.json({ error: "format must be csv or json" }, { status: 400 });
  }

  try {
    const authSession = await auth.api.getSession({ headers: request.headers });
    await assertSessionAccess(db, sessionId, authSession?.user?.id ?? null);
  } catch (error) {
    return errorResponse(error);
  }

  const session = await db.query.searchSessions.findFirst({
    where: eq(searchSessions.id, sessionId),
    with: {
      criteria: { orderBy: (table, { asc }) => [asc(table.orderIndex)] },
      enrichments: { orderBy: (table, { asc }) => [asc(table.orderIndex)] },
      results: {
        orderBy: (table, { asc }) => [asc(table.createdAt)],
        with: { evaluations: true, enrichmentValues: true },
      },
    },
  });

  if (!session) {
    return Response.json({ error: "Session not found" }, { status: 404 });
  }

  const filename = `webset-${session.id.slice(0, 8)}`;

  if (format === "json") {
    const payload = {
      id: session.id,
      query: session.originalQuery,
      category: session.category,
      status: session.status,
      createdAt: session.createdAt,
      criteria: session.criteria.map((criterion) => ({
        label: criterion.label,
        description: criterion.description,
      })),
      enrichments: session.enrichments.map((enrichment) => ({
        label: enrichment.label,
        description: enrichment.description,
        format: enrichment.format,
      })),
      results: session.results.map((result) => ({
        url: result.url,
        title: result.title,
        status: result.status,
        matchVerdict: result.matchVerdict,
        enrichments: Object.fromEntries(
          session.enrichments.map((enrichment) => [
            enrichment.label,
            result.enrichmentValues.find((value) => value.enrichmentId === enrichment.id)?.value ??
              null,
          ]),
        ),
        criteria: Object.fromEntries(
          session.criteria.map((criterion) => {
            const evaluation = result.evaluations.find(
              (candidate) => candidate.criterionId === criterion.id,
            );
            return [
              criterion.label,
              evaluation ? { verdict: evaluation.status, evidence: evaluation.evidence } : null,
            ];
          }),
        ),
      })),
    };

    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="${filename}.json"`,
      },
    });
  }

  const header = [
    "URL",
    "Title",
    ...session.enrichments.map((enrichment) => enrichment.label),
    ...session.criteria.map((criterion) => criterion.label),
    "Overall",
  ];

  const rows = session.results.map((result) => [
    result.url,
    result.title ?? "",
    ...session.enrichments.map(
      (enrichment) =>
        result.enrichmentValues.find((value) => value.enrichmentId === enrichment.id)?.value ?? "",
    ),
    ...session.criteria.map(
      (criterion) =>
        result.evaluations.find((evaluation) => evaluation.criterionId === criterion.id)?.status ??
        "",
    ),
    result.matchVerdict,
  ]);

  return new Response(toCsv([header, ...rows]), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}
