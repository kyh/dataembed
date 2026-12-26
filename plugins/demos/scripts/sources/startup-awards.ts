import { z } from "zod";

import type { DemoTables } from "../source.ts";
import { fetchJson, shortened, titled } from "../source.ts";

/** The National Science Foundation's awards, those of its seed fund: https://resources.research.gov/common/webapi/awardapisearch-v1.htm */
const AWARDS_URL = "https://api.nsf.gov/services/v1/awards.json";

const SINCE = "01/01/2025";
const PAGE = 25;

const PHASES = new Map([
  ["SBIR Phase I", "phase_1"],
  ["SBIR Phase II", "phase_2"],
  ["STTR Phase I", "phase_1"],
  ["STTR Phase II", "phase_2"],
]);

const awardSchema = z.object({
  abstractText: z.string(),
  awardeeCity: z.string(),
  awardeeName: z.string(),
  awardeeStateCode: z.string(),
  date: z.string(),
  estimatedTotalAmt: z.string(),
  expDate: z.string(),
  id: z.string(),
  program: z.string().optional(),
  startDate: z.string(),
  title: z.string(),
  ueiNumber: z.string().optional(),
});

const answerSchema = z.object({
  response: z.object({
    award: z.array(awardSchema),
    metadata: z.object({ totalCount: z.number() }),
  }),
});

type Award = z.infer<typeof awardSchema>;

const awardsIn = async (fund: string) => {
  const pageAt = async (offset: number): Promise<Award[]> => {
    const query = new URLSearchParams({
      dateStart: SINCE,
      fundProgramName: `"${fund}"`,
      offset: String(offset),
      printFields: Object.keys(awardSchema.shape).join(","),
      rpp: String(PAGE),
    });

    const { response } = await fetchJson(`${AWARDS_URL}?${query.toString()}`, answerSchema);

    return offset + PAGE <= response.metadata.totalCount
      ? [...response.award, ...(await pageAt(offset + PAGE))]
      : response.award;
  };

  return await pageAt(1);
};

const dayOf = (american: string) => american.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/u, "$3-$1-$2");

/** NSF names a topic in shorthand, one spelling per program office: the same topic, named once. */
const TOPICS = [
  ["ai", /ARTIFICIAL INTELL|MACHINE LEARN/iu],
  ["biomedical", /BIOMED|HEALTH|MEDIC|PHARMA|DIAGNOS/iu],
  ["biotech", /BIOTECH|BIOLOG|BIOINF|BIOCHEM|GENET/iu],
  ["energy", /ENERGY|POWER, CONTROLS|BATTER/iu],
  ["environment", /SUSTAIN|ENVIRON|WATER|CLIMATE|AGTECH|AGRICUL/iu],
  ["manufacturing", /MANUFACTUR|SCIENCE IN MOTION/iu],
  ["materials", /MATERIAL|NANOTECH|CHEMICAL|POLYMER/iu],
  ["robotics", /ROBOT|CONTROL SYS/iu],
  ["semiconductors", /SEMICOND|OPTIC|PHOTON|ELECTRON|QUANTUM/iu],
  ["software", /NETWORK|HUMAN COMPUTER|VISUALIZ|LEARNING TECH|SOFTWARE|CYBER|SECUR|DATA|COMPUT/iu],
  ["instruments", /INSTRUM|INSTR |SENSOR/iu],
] as const;

const topicOf = (program: string | undefined) =>
  TOPICS.find(([, words]) => words.test(program ?? ""))?.[0] ?? "other";

const WORDS = ["3D", "AI", "II", "III", "LLC", "LP", "NMR", "PLLC", "RF", "USA", "XR"];

/** What the money is for: the title past its program and phase. */
const subjectOf = (title: string) => {
  const subject = title.replace(/^.*?Phase (?:II|I|1|2)\b[^:]*:\s*/iu, "").trim();

  return subject === subject.toUpperCase() ? titled(subject, WORDS) : subject;
};

/** The abstract's first sentence that says what is being built. */
const summaryOf = (abstract: string) => {
  const sentences = abstract
    .replaceAll(/\s+/gu, " ")
    .split(/(?<=[a-z)]\.)\s/u)
    .map((sentence) => sentence.trim());

  return shortened(sentences.slice(0, 2).join(" "), 420);
};

/** An award in a founder's own name ("Doe, Jane"), before the company exists: left out. */
const isPerson = ({ awardeeName }: Award) =>
  /^[a-z'’ -]+, [a-z'’ -]+$/iu.test(awardeeName) &&
  !/, (?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|pbc|pllc|lp)\b/iu.test(
    awardeeName,
  );

export const startupAwards = async () => {
  const byPhase = await Promise.all(
    [...PHASES].map(async ([fund, phase]) => {
      const found = await awardsIn(fund);

      return found.map((award) => ({ award, phase, program: fund.slice(0, 4).toLowerCase() }));
    }),
  );

  const awards = [
    ...new Map(byPhase.flat().map((entry) => [entry.award.id, entry] as const)).values(),
  ]
    .filter(({ award }) => !isPerson(award))
    .toSorted((a, b) => a.award.id.localeCompare(b.award.id));

  const companyKeyOf = (award: Award) => award.awardeeName.replaceAll(/[^A-Z0-9]/gu, "");

  const companies = new Map(
    awards
      .map(({ award }) => award)
      .toSorted((a, b) => a.awardeeName.localeCompare(b.awardeeName))
      .map(
        (award) =>
          [
            companyKeyOf(award),
            {
              city: titled(award.awardeeCity),
              name: titled(award.awardeeName, WORDS),
              state: award.awardeeStateCode,
            },
          ] as const,
      ),
  );

  const ids = new Map([...companies.keys()].map((key, at) => [key, at + 1] as const));

  return {
    companies: [...companies].map(([key, company]) => ({ id: ids.get(key) ?? 0, ...company })),
    awards: awards.map(({ award, phase, program }) => ({
      amount: Number(award.estimatedTotalAmt),
      awarded_on: dayOf(award.date),
      company: ids.get(companyKeyOf(award)) ?? null,
      ends_on: dayOf(award.expDate),
      id: Number(award.id),
      phase,
      program,
      starts_on: dayOf(award.startDate),
      state: award.awardeeStateCode,
      summary: summaryOf(award.abstractText),
      title: subjectOf(award.title),
      topic: topicOf(award.program),
    })),
  } satisfies DemoTables;
};
