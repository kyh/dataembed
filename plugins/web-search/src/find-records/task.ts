/**
 * What an import job is asked to do: find what the person described on the web, and add each
 * match as a new record, once, with what its page states and the page it came from.
 */
import type { CrmObject } from "@repo/contract/object/object-schema";

export interface ImportRequest {
  /** The most records to add. */
  limit: number;
  object: Pick<CrmObject, "labelPlural" | "labelSingular" | "slug">;
  query: string;
}

/** Past this many records to find, an import fans out into a workflow run (as agent.md says). */
export const FAN_OUT_AFTER = 20;

/** The import job's task: its first and only message. */
export const importTask = ({ limit, object, query }: ImportRequest): string => {
  const plural = object.labelPlural.toLowerCase();
  const singular = object.labelSingular.toLowerCase();
  const steps = [
    `Find ${plural} on the web, and add each one you find as a new ${singular} ("${object.slug}").`,
    `What to find, in the words of the person who asked:\n<query>\n${query}\n</query>`,
    [
      `- Add at most ${limit}. Fewer is fine: only real matches that a page you read confirms.`,
      `- Read the object's fields first (workspace_describe), and fill those a page states, in values their types take; leave the rest empty. Never guess a value.`,
      `- Skip one that is already there: search the ${plural} (records_search) by its name, and by its website or domain when there is such a field.`,
      `- Add them with records_create, many at once, then add a note to each one (activity_comment) with the page or pages it came from.`,
    ].join("\n"),
    `Change nothing else: no existing record and no other object.`,
  ];
  if (limit > FAN_OUT_AFTER) {
    steps.push(
      `You may add more than ${FAN_OUT_AFTER}: start a workflow run for the research, and wait for it to end.`,
    );
  }
  steps.push(
    `When you are done, end your turn with a short summary: how many you added, and what you skipped and why.`,
  );
  return steps.join("\n\n");
};
