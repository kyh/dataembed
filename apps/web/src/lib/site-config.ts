import { devPort, isDevelopment } from "./env.ts";

export const siteConfig = {
  authorGithub: "https://github.com/kyh",
  description: "Live dashboards on your Postgres that you can act on",
  email: "kai@kyh.io",
  name: "Dataembed",
  repository: "https://github.com/kyh/dataembed",
  twitter: "@kaiyuhsu",
  url: isDevelopment ? `http://localhost:${devPort()}` : "https://www.dataembed.com",
  x: "https://x.com/kaiyuhsu",
};
