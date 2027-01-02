import { Bubble, BubbleContent } from "@repo/ui/components/bubble";
import { ChatBarSent } from "@repo/ui/components/chat-bar";
import { Message, MessageContent } from "@repo/ui/components/message";
import type { ReactNode } from "react";

/** What the person wrote, in a bubble on the right, as they typed it. */
export const PersonMessage = ({
  children,
  className,
  gliding = false,
}: {
  children: ReactNode;
  className?: string;
  /** The last thing sent, so the words glide out of the field they were typed in. */
  gliding?: boolean;
}) => (
  <Message align="end" className={className}>
    <MessageContent>
      <ChatBarSent gliding={gliding} className="max-w-4/5">
        <Bubble variant="soft" className="max-w-full">
          <BubbleContent className="rounded-2xl py-1.5 text-(length:--ui-text) leading-5 whitespace-pre-wrap">
            {children}
          </BubbleContent>
        </Bubble>
      </ChatBarSent>
    </MessageContent>
  </Message>
);
