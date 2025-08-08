export const siteConfig = {
  name: "Dataembed",
  shortName: "Dataembed",
  description: "Self‑serve software development on your organization data",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
};
