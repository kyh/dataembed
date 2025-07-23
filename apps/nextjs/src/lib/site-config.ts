export const siteConfig = {
  name: "DataEmbed",
  shortName: "DataEmbed",
  description: "Write compelling deep dives from your proprietary data",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
};
