export const siteConfig = {
  name: "Dataembed",
  shortName: "Dataembed",
  description: "Search the web like a database",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
};
