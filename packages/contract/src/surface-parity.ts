import type { ContractPath } from "./index.ts";
import { contract } from "./index.ts";
import { procedureNameOf } from "./procedure-path.ts";

/** Each distributes over its namespace, so only a name the contract has compiles. */
type NameOf<Path> = Path extends readonly [
  infer Namespace extends string,
  infer Name extends string,
]
  ? `${Namespace}.${Name}`
  : never;

/**
 * Where a way in to the product differs from the contract, each difference with a reason that would
 * convince a person who asks for the missing thing.
 */
export interface SurfaceExceptions {
  /** What the surface does that the contract has no procedure for, and why. */
  readonly extras: Readonly<Record<string, string>>;
  /** The contract's procedures the surface leaves out, and why. */
  readonly gaps: Readonly<Partial<Record<NameOf<ContractPath>, string>>>;
}

const PROCEDURES: readonly string[] = Object.entries(contract).flatMap(([namespace, router]) =>
  Object.keys(router).map((procedure) => procedureNameOf([namespace, procedure])),
);

const SHORTEST_REASON = 20;

/**
 * What is wrong with a surface that offers `offered`, one sentence each: something of `expected`
 * (every procedure, unless given) it lacks or a thing it does alone without a reason, and an
 * exception that no longer holds. A surface's own test asserts that there is nothing.
 */
export const parityProblems = (
  { extras, gaps }: SurfaceExceptions,
  offered: Iterable<string>,
  expected: readonly string[] = PROCEDURES,
) => {
  const offers = new Set(offered);
  const known = new Set(expected);

  return [
    ...expected.flatMap((name) =>
      offers.has(name) || Object.hasOwn(gaps, name)
        ? []
        : [`${name} isn't here. Add it, or give the reason in gaps.`],
    ),
    ...[...offers].flatMap((name) =>
      known.has(name) || Object.hasOwn(extras, name)
        ? []
        : [`${name} is only here. Make it a procedure, or give the reason in extras.`],
    ),
    ...Object.keys(gaps).flatMap((name) =>
      offers.has(name) ? [`${name} is here now. Remove it from gaps.`] : [],
    ),
    ...Object.keys(extras).flatMap((name) =>
      offers.has(name) ? [] : [`${name} is no longer here. Remove it from extras.`],
    ),
    ...Object.entries({ ...extras, ...gaps }).flatMap(([name, reason]) =>
      reason.trim().length < SHORTEST_REASON ? [`${name} needs a real reason.`] : [],
    ),
  ];
};

const PROCEDURE = /\borpc\s*\.\s*(?<name>\w+\s*\.\s*\w+)(?!\w|\s*\.\s*(?:key|queryKey)\b)/gu;

const CHOSEN_PROCEDURE = /\borpc\s*\.\s*(?<name>\w+)\[/gu;
const QUOTED_WORD = /"(?<name>\w+)"/gu;
const AUTH_CALL = /\bauthClient\s*\.\s*(?<name>[\w.]+)\(/gu;
const SERVICE_MODULE = /\b(?:from |import\()"@repo\/service\/(?<name>[^"]+)"/gu;
const API_FETCH = /\bfetch\(["`](?<name>\/api\/[^"`$]+)/gu;

const namesIn = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map(({ groups }) => (groups?.name ?? "").replaceAll(/\s/gu, ""));

/**
 * What the source of a page or a route calls: procedures (`orpc.plugins[method]` counts each name
 * the file quotes), and what reaches past them: better-auth's client, a service module, an API route.
 */
export const callsIn = (source: string) => {
  const chosen = namesIn(source, CHOSEN_PROCEDURE).flatMap((namespace) =>
    namesIn(source, QUOTED_WORD).map((word) => `${namespace}.${word}`),
  );

  return [
    ...[...namesIn(source, PROCEDURE), ...chosen].filter((name) => PROCEDURES.includes(name)),
    ...namesIn(source, AUTH_CALL).map((name) => `authClient.${name}`),
    ...namesIn(source, SERVICE_MODULE).map((name) => `service/${name}`),
    ...namesIn(source, API_FETCH).map((name) => `fetch ${name}`),
  ];
};
