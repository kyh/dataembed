import { SIGN_UP_GATE } from "@repo/service/auth/sign-up-gate";

import { Text } from "#/components/site/text.tsx";
import { AtRequestTime } from "#/lib/at-request-time.tsx";
import { MAC_REQUIREMENTS } from "#/lib/mac-download.ts";

const INVITE_ONLY = "Invite-only for now: without an account, you join the waitlist first.";

/** What the download needs: a Mac it runs on and, while sign-up is invite-only, an account. */
export const MacDownloadNote = () => (
  <Text variant="textSM" tone="muted" className="max-w-sm text-pretty">
    <AtRequestTime fallback={<span className="invisible">{INVITE_ONLY}</span>}>
      {() => (SIGN_UP_GATE.kind === "invite-only" ? INVITE_ONLY : null)}
    </AtRequestTime>{" "}
    For {MAC_REQUIREMENTS}.
  </Text>
);
