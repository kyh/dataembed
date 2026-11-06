"use client";

import { useCallback, useEffect, useRef } from "react";

/** Within this distance of the bottom, the view counts as "following" the conversation. */
const PINNED_THRESHOLD_PX = 48;

/**
 * Keeps a scroll container at the bottom while its content grows (streaming text, new tool
 * rows), unless the person scrolled up to read; scrolling back down resumes following.
 * Attach `scrollRef` to the scroller and `contentRef` to the element whose size changes.
 */
export const useStickToBottom = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) {
      return;
    }
    const onScroll = () => {
      const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      pinned.current = distance < PINNED_THRESHOLD_PX;
    };
    const observer = new ResizeObserver(() => {
      if (pinned.current) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    observer.observe(content);
    scroller.scrollTop = scroller.scrollHeight;
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, []);

  /** Jumps to the bottom and follows again (after the person sends a message). */
  const scrollToBottom = useCallback(() => {
    pinned.current = true;
    const scroller = scrollRef.current;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, []);

  return { contentRef, scrollRef, scrollToBottom };
};
