/**
 * Sets one query param of this page in place (null removes it), without a navigation: Next's
 * `useSearchParams` follows `history.replaceState`.
 */
export const replaceSearchParam = (name: string, value: string | null) => {
  const params = new URLSearchParams(window.location.search);

  if (value === null) {
    params.delete(name);
  } else {
    params.set(name, value);
  }

  const query = params.toString();
  window.history.replaceState(null, "", query === "" ? window.location.pathname : `?${query}`);
};
