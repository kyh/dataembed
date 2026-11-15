"use client";

import { useCallback, useEffect, useRef } from "react";

const PINNED_THRESHOLD_PX = 48;

// Follows the bottom while content grows unless the person scrolled up to read. Attach `scrollRef`
// to the scroller and `contentRef` to the element whose size changes.
export const useStickToBottom = () => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the scroller's scroll listener and a ResizeObserver on its content: the scroller's scrollTop follows the bottom as the content grows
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

  const scrollToBottom = useCallback(() => {
    pinned.current = true;
    const scroller = scrollRef.current;
    if (scroller) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, []);

  return { contentRef, scrollRef, scrollToBottom };
};
