import { COMMON_ERROR_STATUS_MAP, ORPCError } from "@orpc/server";

import { auth } from "@repo/service/auth/auth";
import { assertRowAccess } from "@repo/service/search/search-access";
import { loadSessionWithRelations } from "@repo/service/search/search-state";
import { db } from "@repo/db/drizzle-client";

const csvEscape = (value: string): string => {
  // Values are LLM-extracted from arbitrary pages — neutralize spreadsheet
  // formula injection before quoting. A leading tab or carriage return is a
  // formula trigger too (Sheets trims it, then evaluates), and it also slips
  // past the quoting test below, so prefix on any of =, +, -, @, tab, CR.
  const sanitized = /^[=+\-@\t\r]/u.test(value) ? `'${value}` : value;
  return /[",\n\r]/u.test(sanitized) ? `"${sanitized.replaceAll('"', '""')}"` : sanitized;
};

const toCsv = (rows: string[][]): string =>
  rows.map((row) => row.map(csvEscape).join(",")).join("\r\n");

// An ORPCError code is an open string union, so a custom code has no mapping.
const statuses: Record<string, number> = COMMON_ERROR_STATUS_MAP;

const errorResponse = (cause: unknown): Response => {
  if (cause instanceof ORPCError) {
    return Response.json({ error: cause.message }, { status: statuses[cause.code] ?? 500 });
  }
  return Response.json({ error: "Export failed" }, { status: 500 });
};

export const GET = async (
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) => {
  const { sessionId } = await params;
  const format = new URL(request.url).searchParams.get("format") ?? "csv";

  if (format !== "csv" && format !== "json") {
    return Response.json({ error: "format must be csv or json" }, { status: 400 });
  }

  let session;
  try {
    const authSession = await auth.api.getSession({ headers: request.headers });
    session = assertRowAccess(
      await loadSessionWithRelations(db, sessionId),
      authSession?.user?.id ?? null,
    );
  } catch (error) {
    return errorResponse(error);
  }

  const filename = `webset-${session.id.slice(0, 8)}`;

  if (format === "json") {
    const payload = {
      category: session.category,
      createdAt: session.createdAt,
      criteria: session.criteria.map((criterion) => ({
        description: criterion.description,
        label: criterion.label,
      })),
      enrichments: session.enrichments.map((enrichment) => ({
        description: enrichment.description,
        format: enrichment.format,
        label: enrichment.label,
      })),
      id: session.id,
      query: session.originalQuery,
      results: session.results.map((result) => ({
        criteria: Object.fromEntries(
          session.criteria.map((criterion) => {
            const evaluation = result.evaluations.find(
              (candidate) => candidate.criterionId === criterion.id,
            );
            return [
              criterion.label,
              evaluation ? { evidence: evaluation.evidence, verdict: evaluation.status } : null,
            ];
          }),
        ),
        enrichments: Object.fromEntries(
          session.enrichments.map((enrichment) => [
            enrichment.label,
            result.enrichmentValues.find((value) => value.enrichmentId === enrichment.id)?.value ??
              null,
          ]),
        ),
        matchVerdict: result.matchVerdict,
        status: result.status,
        title: result.title,
        url: result.url,
      })),
      status: session.status,
    };

    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "content-disposition": `attachment; filename="${filename}.json"`,
        "content-type": "application/json",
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

  // Built with push rather than spreads so each row allocates once — a webset
  // can carry thousands of results across a dozen columns.
  const rows = session.results.map((result) => {
    const row = [result.url, result.title ?? ""];
    for (const enrichment of session.enrichments) {
      row.push(
        result.enrichmentValues.find((value) => value.enrichmentId === enrichment.id)?.value ?? "",
      );
    }
    for (const criterion of session.criteria) {
      row.push(
        result.evaluations.find((evaluation) => evaluation.criterionId === criterion.id)?.status ??
          "",
      );
    }
    row.push(result.matchVerdict);
    return row;
  });

  // BOM so Excel detects UTF-8.
  return new Response(`\uFEFF${toCsv([header, ...rows])}`, {
    headers: {
      "content-disposition": `attachment; filename="${filename}.csv"`,
      "content-type": "text/csv; charset=utf-8",
    },
  });
};
