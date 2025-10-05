export const siteConfig = {
  name: "WebSearch",
  shortName: "WebSearch",
  description: "Open source alternative to Exa Websets - Search the web like a database",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://websearch.dev",
  twitter: "@websearch_dev",
};
