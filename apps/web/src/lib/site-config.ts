export const siteConfig = {
  name: "Dataembed",
  shortName: "Dataembed",
  description: "Search the web like a database",
  url:
    process.env.NODE_ENV === "development"
      ? `http://localhost:${process.env.PORT ?? "3000"}`
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
  github: "https://github.com/kyh/dataembed",
  x: "https://x.com/kaiyuhsu",
};
