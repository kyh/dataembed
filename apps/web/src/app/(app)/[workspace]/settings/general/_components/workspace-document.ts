import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { installDocumentInput } from "@repo/contract/workspace/workspace-document";

const jsonOf = (text: string) => {
  try {
    return jsonObjectSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
};

/** An export as written (a bare document), or a template with its bindings: null for neither. */
export const installInputOf = (text: string) => {
  const value = jsonOf(text);

  if (value === null) {
    return null;
  }

  const parsed = installDocumentInput.safeParse("document" in value ? value : { document: value });

  return parsed.success ? parsed.data : null;
};
