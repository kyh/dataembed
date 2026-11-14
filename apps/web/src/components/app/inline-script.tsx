/**
 * Runs `html` as the page's HTML parses, before first paint, so the DOM shows a value only the
 * browser knows (Next's "Preventing flash before hydration" guide). A full load only: rendered on
 * the client (a soft navigation) it's inert `text/plain`, since React wouldn't run it and warns of
 * a script it renders; the component's own render shows that value there.
 */
export const InlineScript = ({ html }: { html: string }) => (
  <script
    type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
    suppressHydrationWarning
    // oxlint-disable-next-line react/no-danger -- a snippet of ours whose values are JSON strings; only an inline script runs during parsing
    dangerouslySetInnerHTML={{ __html: html }}
  />
);
