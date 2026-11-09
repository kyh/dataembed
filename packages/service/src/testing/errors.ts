/** `message`, when given, is matched (a RegExp) or exact (a string). */
export const hasCode = (code: string, message?: RegExp | string) => (error: Error) =>
  "code" in error &&
  error.code === code &&
  (message === undefined ||
    (message instanceof RegExp ? message.test(error.message) : error.message === message));
