export const siteConfig = {
  name: "DataEmbed",
  shortName: "DataEmbed",
  description: "Chat plainly with your data",
  url:
    process.env.NODE_ENV === "development"
      ? "http://localhost:3000"
      : "https://dataembed.com",
  twitter: "@kaiyuhsu",
};
