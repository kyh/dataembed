import { refusalReasonOf } from "@repo/contract/error-data";

/** `message`, when given, is matched (a RegExp) or exact (a string). */
export const hasCode = (code: string, message?: RegExp | string) => (error: Error) =>
  "code" in error &&
  error.code === code &&
  (message === undefined ||
    (message instanceof RegExp ? message.test(error.message) : error.message === message));

export const tableChanged = (message?: RegExp | string) => (error: Error) =>
  hasCode("PRECONDITION_FAILED", message)(error) && refusalReasonOf(error) === "table-changed";

export const listChanged = (message?: RegExp | string) => (error: Error) =>
  hasCode("BAD_REQUEST", message)(error) && refusalReasonOf(error) === "list-changed";

export const mayHaveSaved = (message?: RegExp | string) => (error: Error) =>
  hasCode("BAD_GATEWAY", message)(error) && refusalReasonOf(error) === "may-have-saved";
