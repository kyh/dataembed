export const siteConfig = {
  authorGithub: "https://github.com/kyh",
  description: "Search the web like a database",
  email: "kai@kyh.io",
  name: "Dataembed",
  shortName: "Dataembed",
  twitter: "@kaiyuhsu",
  url:
    process.env.NODE_ENV === "development"
      ? `http://localhost:${process.env.PORT ?? "3000"}`
      : "https://www.dataembed.com",
  x: "https://x.com/kaiyuhsu",
};
