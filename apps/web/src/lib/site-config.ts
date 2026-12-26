import { devPort, isDevelopment } from "./env.ts";

export const siteConfig = {
  authorGithub: "https://github.com/kyh",
  description:
    "Tailored Software. Connect your data and generate an app that fits the way you work.",
  email: "kai@kyh.io",
  name: "Dataembed",
  repository: "https://github.com/kyh/dataembed",
  twitter: "@kaiyuhsu",
  url: isDevelopment ? `http://localhost:${devPort()}` : "https://www.dataembed.com",
  x: "https://x.com/kaiyuhsu",
};
