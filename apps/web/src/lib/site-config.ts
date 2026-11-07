export const siteConfig = {
  authorGithub: "https://github.com/kyh",
  description: "The CRM you can rebuild",
  email: "kai@kyh.io",
  name: "Dataembed",
  twitter: "@kaiyuhsu",
  // The product's own site, for search engines. What a deployment tells agents to connect to is
  // its own origin (`APP_URL`, `requestOrigin`), or it sends them, and their keys, here.
  url:
    process.env.NODE_ENV === "development"
      ? `http://localhost:${process.env.PORT ?? "3000"}`
      : "https://www.dataembed.com",
  x: "https://x.com/kaiyuhsu",
};
