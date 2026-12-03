import Negotiator from "negotiator";
import { append } from "vary";

const PRODUCED = [
  { offer: "text/html", type: "text/html" },
  { offer: "text/markdown;charset=utf-8", type: "text/markdown" },
] as const;

type ProducedMediaType = (typeof PRODUCED)[number]["type"];

export const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";

/**
 * `null` (a 406) only when the client accepts nothing we produce; a missing or unparseable header
 * means "no constraint", so HTML (negotiator reads one with no media range as accepting nothing).
 */
export const negotiateMediaType = (accept: string | null) => {
  if (accept?.includes("/") !== true) {
    return "text/html" satisfies ProducedMediaType | null;
  }

  const chosen = new Negotiator({ headers: { accept } }).mediaType(
    PRODUCED.map(({ offer }) => offer),
  );

  return PRODUCED.find(({ offer }) => offer === chosen)?.type ?? null;
};

/** A plain `set` would drop Next's RSC vary tokens and let a CDN serve a flight payload as HTML. */
export const withVaryAccept = (existing: string | null) => append(existing ?? "", "Accept");

/** Body for a 406, per RFC 9110's recommendation to list what is available. */
export const notAcceptableBody = (requested: string | null) =>
  [
    "This resource is available in:",
    ...PRODUCED.map(({ type }) => `- ${type}`),
    "",
    `You requested: ${requested ?? "(no Accept header)"}`,
    "",
  ].join("\n");
