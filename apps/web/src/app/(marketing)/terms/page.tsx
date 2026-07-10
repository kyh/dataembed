import type { Metadata } from "next";

import { siteConfig } from "@/lib/site-config";
import { Text } from "../_components/text";
import { Wrapper } from "../_components/wrapper";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The terms that apply to the hosted version of Dataembed.",
};

const sections = [
  {
    heading: "The service",
    paragraphs: [
      "Dataembed turns natural-language descriptions into structured datasets by searching the web through third-party providers. These terms cover the hosted service only — the open source code is governed by its own license, and self-hosted instances are entirely yours.",
    ],
  },
  {
    heading: "Your account and content",
    paragraphs: [
      "You own the websets you create. Keep your credentials safe; you're responsible for activity under your account. Anonymous use is allowed within the published rate limits.",
    ],
  },
  {
    heading: "Acceptable use",
    paragraphs: [
      "Don't circumvent rate limits, put abusive load on the service, or use it for anything illegal. We may suspend accounts or block traffic that violates this.",
    ],
  },
  {
    heading: "Results come from the web",
    paragraphs: [
      "Websets are built from third-party search results and pages, verified by an AI agent. Verification reduces errors but doesn't eliminate them — check the cited evidence before relying on any row.",
    ],
  },
  {
    heading: "No warranty",
    paragraphs: [
      "The service is provided \"as is\", without warranty of any kind. We don't guarantee uptime or that your data will never be lost — export anything you can't afford to lose. To the maximum extent permitted by law, our liability for any claim related to the service is limited to the amount you paid us for it.",
    ],
  },
  {
    heading: "Changes",
    paragraphs: [
      "We may update these terms as the service evolves. Material changes will be reflected on this page with an updated date. Continuing to use the service after a change means you accept the new terms.",
    ],
  },
];

const Page = () => {
  return (
    <section>
      <Wrapper variant="standard" className="relative pt-32 pb-24">
        <div className="mx-auto max-w-2xl">
          <Text tag="h1" variant="displayMD" className="font-display text-white">
            Terms of Service
          </Text>
          <Text tag="p" variant="textSM" className="text-base-500 mt-2">
            Last updated July 9, 2026
          </Text>
          <Text tag="p" variant="textBase" className="text-base-400 mt-8 leading-relaxed">
            These terms apply when you use the hosted version of Dataembed. By using the service you
            agree to them. They're intentionally short — read the whole thing.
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
