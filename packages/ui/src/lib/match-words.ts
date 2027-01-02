const plain = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

/** Whether `text` has every word of `query`, whole or in part, in any order, case or accent. */
export const matchesWords = (query: string, text: string) => {
  const words = plain(query).split(/\s+/u);
  const haystack = plain(text);

  return words.every((word) => haystack.includes(word));
};
