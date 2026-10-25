/** Shared by the pre-paint script (server-rendered) and the client theme hook. */
export const THEME_STORAGE_KEY = "dataembed-theme";
export const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

/**
 * Runs in <head> before first paint (see the root layout): applies the stored theme, or the OS
 * preference for "system", so the page never flashes the wrong palette.
 */
export const THEME_SCRIPT = `(() => {
  try {
    const stored = localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});
    const dark = stored === "dark" || (stored !== "light" && matchMedia(${JSON.stringify(DARK_MEDIA_QUERY)}).matches);
    document.documentElement.classList.toggle("dark", dark);
  } catch {}
})();`;
