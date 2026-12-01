import { Text, TwoTone } from "#/components/site/text.tsx";

/** An auth page's two-line heading: what the page does, then the muted line that qualifies it. */
export const AuthHeading = ({ lead, rest }: { lead: string; rest: string }) => (
  <Text tag="h1" variant="displayMD" className="font-medium tracking-tight text-balance">
    <TwoTone lead={lead} rest={rest} />
  </Text>
);
