import type { DataObject } from "@repo/contract/object/object-schema";

export interface FindRecordsRequest {
  limit: number;
  object: Pick<DataObject, "labelPlural" | "labelSingular" | "slug">;
  query: string;
}

export const findRecordsMessage = ({ limit, object, query }: FindRecordsRequest) => {
  const plural = object.labelPlural.toLowerCase();
  const singular = object.labelSingular.toLowerCase();

  return [
    `Find ${plural} on the web, and add each one you find as a new ${singular} ("${object.slug}").`,
    `What to find, in the words of the person who asked:\n<query>\n${query}\n</query>`,
    [
      `- Add at most ${limit}. Fewer is fine: only real matches that a page you read confirms.`,
      `- Read the object's fields first (workspaces_describe), and fill those a page states, in values their types take; leave the rest empty. Never guess a value.`,
      `- Skip one that is already there: search the ${plural} (records_search) by its name, and by its website or domain when there is such a field.`,
      `- Add them with records_create, many at once, then add a note to each one (activity_add_note) with the page or pages it came from.`,
    ].join("\n"),
    `Change nothing else: no existing record and no other object.`,
    `When you are done, end your turn with a short summary: how many you added, and what you skipped and why.`,
  ].join("\n\n");
};
