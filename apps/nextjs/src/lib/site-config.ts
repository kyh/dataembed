export const siteConfig = {
  name: "Dataembed",
  shortName: "Dataembed",
  description: "Generate software products on your organization data",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
};
