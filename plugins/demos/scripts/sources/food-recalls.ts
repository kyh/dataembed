import { z } from "zod";

import { monthStart } from "../../src/days.ts";
import type { DemoTables } from "../source.ts";
import { fetchJson, isPresent, shortened, today } from "../source.ts";

const REPORTS_URL = "https://api.fda.gov/food/enforcement.json";

const PAGE = 1000;

const MOST_PRODUCTS = 200;

const reportSchema = z.object({
  center_classification_date: z.string().optional(),
  city: z.string(),
  classification: z.string(),
  country: z.string(),
  distribution_pattern: z.string(),
  event_id: z.string(),
  product_description: z.string(),
  product_quantity: z.string().optional(),
  reason_for_recall: z.string(),
  recall_initiation_date: z.string(),
  recall_number: z.string(),
  recalling_firm: z.string(),
  report_date: z.string(),
  state: z.string(),
  status: z.string(),
  termination_date: z.string().optional(),
});

type Report = z.infer<typeof reportSchema>;

const answerSchema = z.object({
  meta: z.object({ results: z.object({ total: z.number() }) }),
  results: z.array(reportSchema),
});

const dayOf = (compact: string | undefined) =>
  compact === undefined || compact === ""
    ? null
    : compact.replace(/^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})$/u, "$<year>-$<month>-$<day>");

const HAZARDS = [
  [
    "unapproved_ingredient",
    /sildenafil|tadalafil|sibutramine|undeclared drug|drug ingredient|pharmaceutical|yohimb|tianeptine/iu,
  ],
  [
    "undeclared_allergen",
    /undeclared|allergen|not declare|does not list|unlabeled|contains? statement|presence of milk|not wheat/iu,
  ],
  ["listeria", /listeria/iu],
  ["salmonella", /salmonella/iu],
  ["e_coli", /e\.? ?coli|stec/iu],
  ["botulism", /botul|clostridium/iu],
  ["other_pathogen", /pathogen|cyclospora|norovirus|coliform|staphylococcus|cereulide/iu],
  ["heavy_metal", /\blead\b|cadmium|arsenic|mercury|thallium|heavy metal/iu],
  [
    "toxin",
    /aflatoxin|patulin|hydrocyanic|oleander|cesium|scombrotoxin|chloramphenicol|nitrofuran|erucic/iu,
  ],
  [
    "unapproved_ingredient",
    /unapproved|unsafe food additive|banned|unallowed|cyclamate|DMAA|not approved|hydrogenated/iu,
  ],
  ["foreign_object", /foreign|metal|plastic|glass|wood|rubber|stone|fragment|piece/iu],
  [
    "spoilage",
    /temperature|refrigerat|thaw|under-?processed|cooked|pasteuriz|spoil|mold|steril|process authority|integrity/iu,
  ],
  ["mislabeled", /label|misbrand|nutrition facts|ingredients? statement|mix-?up|declared/iu],
  ["insanitary", /insanitary|unsanitary|rodent|pest|without the benefit of/iu],
] as const;

const hazardOf = (reason: string) =>
  HAZARDS.find(([, words]) => words.test(reason))?.[0] ?? "other";

const LEADING_CODE =
  /^(?:[\s,.-]+|\d{1,2}\)\s*|\d{1,2}[.:]\s+|[a-z]\.\)\s*|\d+\/[\d.]+\s*(?:oz|ct|lb)\b\s*|\d{4,}:\s*|items?\s*(?:#|no\.?|\d)\s*[\w-]*[:\s]*)+/iu;

const productNameOf = (description: string, firm: string) => {
  const named = description.trim().replace(LEADING_CODE, "");
  const name = named.split(/[,;]|\s-+\s|-{2,}|\bUPC\b|\bNET\b|\bNet\b/u)[0]?.trim() ?? "";

  return name.length < 4 ? `${firm}: ${shortened(named, 50)}` : shortened(name, 70);
};

const isSexualEnhancer = (report: Report) =>
  /\bsex|sildenafil|tadalafil|erectile|libido|rhino/iu.test(
    `${report.product_description} ${report.reason_for_recall}`,
  );

const reportsSince = async (day: string) => {
  const search = `search=report_date:%5B${day.replaceAll("-", "")}+TO+${today().replaceAll("-", "")}%5D`;

  const pageAt = async (skip: number) => {
    const { meta, results } = await fetchJson(
      `${REPORTS_URL}?${search}&sort=report_date:asc&limit=${String(PAGE)}&skip=${String(skip)}`,
      answerSchema,
    );

    return { reports: results, total: meta.results.total };
  };

  const first = await pageAt(0);

  const rest = await Promise.all(
    Array.from({ length: Math.max(Math.ceil(first.total / PAGE) - 1, 0) }, async (_page, at) => {
      const { reports } = await pageAt((at + 1) * PAGE);

      return reports;
    }),
  );

  return [first.reports, ...rest].flat();
};

/**
 * The food enforcement reports of openFDA for this month and the 11 before it: https://open.fda.gov/apis/food/enforcement/. A
 * recall is an event, with a product per report. Its hazard is the first whose words its reason
 * matches. Its name is its first product's, without a list or catalog number before it. Pills sold
 * for sex with a drug hidden in them are left out: true, but nothing a demo should open on.
 */
export const foodRecalls = async () => {
  const reported = await reportsSince(monthStart(today(), 11));
  const reports = reported.filter((report) => !isSexualEnhancer(report));
  const firms = new Map<string, { city: string; country: string; name: string; state: string }>();
  const events = Map.groupBy(reports, (report) => report.event_id);

  for (const report of reports) {
    firms.set(report.recalling_firm, {
      city: report.city,
      country: report.country,
      name: report.recalling_firm,
      state: report.state,
    });
  }

  const firmIds = new Map(
    [...firms.keys()]
      .toSorted((a, b) => a.localeCompare(b))
      .map((name, at) => [name, at + 1] as const),
  );

  const recalls = [...events].flatMap(([eventId, products]) => {
    const [first] = products;

    if (first === undefined) {
      return [];
    }

    if (products.length > MOST_PRODUCTS) {
      throw new Error(
        `Recall ${eventId} has ${String(products.length)} products, more than its page lists`,
      );
    }

    return [
      {
        classification: products.map((product) => product.classification).toSorted()[0] ?? null,
        classified_on: dayOf(first.center_classification_date),
        distribution: shortened(first.distribution_pattern, 200),
        firm: firmIds.get(first.recalling_firm) ?? null,
        hazard: hazardOf(first.reason_for_recall),
        id: Number(eventId),
        name: productNameOf(first.product_description, first.recalling_firm),
        products: products.length,
        reason: shortened(first.reason_for_recall, 280),
        reported_on: dayOf(first.report_date),
        started_on: dayOf(first.recall_initiation_date),
        state: first.state === "" ? null : first.state,
        status: first.status.toLowerCase(),
        terminated_on:
          products
            .map((product) => dayOf(product.termination_date))
            .filter(isPresent)
            .toSorted()
            .at(-1) ?? null,
      },
    ];
  });

  return {
    firms: [...firmIds].map(([name, id]) => {
      const firm = firms.get(name);

      return {
        city: firm?.city ?? null,
        country: firm?.country ?? null,
        id,
        name,
        state: firm?.state === "" ? null : (firm?.state ?? null),
      };
    }),
    recalls,
    recalled_products: reports.map((report) => ({
      description: shortened(report.product_description, 160),
      id: report.recall_number,
      quantity:
        report.product_quantity === undefined || report.product_quantity === ""
          ? null
          : shortened(report.product_quantity, 80),
      recall: Number(report.event_id),
    })),
  } satisfies DemoTables;
};
