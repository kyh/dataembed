import type { Metadata } from "next";

import { siteConfig } from "@/lib/site-config";
import { Text } from "../_components/text";
import { Wrapper } from "../_components/wrapper";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What Dataembed collects, why, and where your queries go.",
};

const sections = [
  {
    heading: "What we collect",
    paragraphs: [
      "If you create an account, we store your email address and name (from email signup or GitHub OAuth) so you can sign in and keep your websets.",
      "We store the websets you create: your queries, the criteria and columns the agent plans, and the results it finds.",
      "If you use Dataembed without an account, we store a hashed version of your IP address. It's used only to enforce anonymous rate limits, and we can't recover the original address from it.",
    ],
  },
  {
    heading: "Where your queries go",
    paragraphs: [
      "Running a webset sends your search queries to third-party search providers — Exa, Parallel, Firecrawl, and model providers via the Vercel AI Gateway. Each provider handles that data under its own privacy policy. Your account details are never shared with them.",
    ],
  },
  {
    heading: "What we don't do",
    paragraphs: [
      "We don't sell your data, show ads, or use cross-site tracking. The only cookie we set is the session cookie that keeps you signed in.",
    ],
  },
  {
    heading: "Deleting your data",
    paragraphs: [
      "Open an issue on GitHub or contact us and we'll delete your account and everything associated with it. If you'd rather nothing touch our servers at all, Dataembed is open source and self-hostable.",
    ],
  },
  {
    heading: "Changes and contact",
    paragraphs: [
      "If this policy changes, we'll update this page and the date above. Questions or requests: open an issue on GitHub.",
    ],
  },
];

const Page = () => {
  return (
    <section>
      <Wrapper variant="standard" className="relative pt-32 pb-24">
        <div className="mx-auto max-w-2xl">
          <Text tag="h1" variant="displayMD" className="font-display text-white">
            Privacy Policy
          </Text>
          <Text tag="p" variant="textSM" className="text-base-500 mt-2">
            Last updated July 9, 2026
          </Text>
          <Text tag="p" variant="textBase" className="text-base-400 mt-8 leading-relaxed">
            Dataembed is an open-source web research tool. This page describes what the hosted
            version at dataembed.com collects and why. Short version: we collect the minimum needed
            to run the service, and nothing is sold or used for advertising.
          </Text>
          {sections.map((section) => (
            <div key={section.heading} className="mt-10">
              <Text tag="h2" variant="textLG" className="font-display text-white">
                {section.heading}
              </Text>
              {section.paragraphs.map((paragraph) => (
                <Text
                  key={paragraph}
                  tag="p"
                  variant="textBase"
                  className="text-base-400 mt-3 leading-relaxed"
                >
                  {paragraph}
                </Text>
              ))}
            </div>
          ))}
          <Text tag="p" variant="textSM" className="text-base-500 mt-12">
            Contact:{" "}
            <a
              href={`${siteConfig.github}/issues`}
              target="_blank"
              rel="noreferrer"
              className="text-white hover:underline"
            >
              GitHub issues
            </a>
          </Text>
        </div>
      </Wrapper>
    </section>
  );
};

export default Page;
