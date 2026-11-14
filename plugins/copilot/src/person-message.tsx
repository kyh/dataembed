import type { ReactNode } from "react";
import { Bubble, BubbleContent } from "@repo/ui/components/bubble";
import { Message, MessageContent } from "@repo/ui/components/message";

/** What the person wrote, in a bubble on the right, as they typed it. */
export const PersonMessage = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <Message align="end" className={className}>
    <MessageContent>
      <Bubble variant="muted">
        <BubbleContent className="whitespace-pre-wrap">{children}</BubbleContent>
      </Bubble>
    </MessageContent>
  </Message>
);
