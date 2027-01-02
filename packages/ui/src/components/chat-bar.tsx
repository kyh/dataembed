"use client";

import { Button } from "@repo/ui/components/button";
import { InputGroup, InputGroupTextarea } from "@repo/ui/components/input-group";
import { Kbd } from "@repo/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@repo/ui/components/tooltip";
import { useElementSize } from "@repo/ui/hooks/use-element-size";
import { cn } from "cn";
import { domAnimation, LazyMotion, MotionConfig, useAnimate } from "motion/react";
import * as m from "motion/react-m";
import * as React from "react";

const GLIDE = { duration: 0.56, ease: [0.32, 0.72, 0, 1] } as const;

interface Launch {
  at: number;
  x: number;
  y: number;
}

const ChatBarContext = React.createContext<{
  launch: React.RefObject<Launch | null> | undefined;
  measureRow: React.RefCallback<HTMLElement> | undefined;
  open: boolean;
}>({ launch: undefined, measureRow: undefined, open: false });

/**
 * A pill to type in, which grows upwards over the page into a card. Open it is as tall as its
 * parts, and follows them; closed it is its row, and the panels stay mounted to open where they
 * were.
 */
const ChatBar = ({
  children,
  className,
  open = false,
  ...props
}: React.ComponentProps<"section"> & { open?: boolean }) => {
  const parts = useElementSize();
  const row = useElementSize();
  const height = (open ? parts : row).size?.height;
  const launch = React.useRef<Launch | null>(null);
  const context = React.useMemo(() => ({ launch, measureRow: row.ref, open }), [open, row.ref]);

  return (
    <LazyMotion features={domAnimation}>
      <MotionConfig reducedMotion="user">
        <section
          data-slot="chat-bar"
          data-open={open || undefined}
          className={cn(
            "overflow-clip rounded-[calc(var(--chat-bar-row)/2)] bg-popover text-popover-foreground shadow-pop [--chat-bar-row:calc(var(--control)+1rem)] touch:[--chat-bar-row:calc(var(--control)+1.5rem)]",
            className,
          )}
          {...props}
        >
          <m.div
            initial={false}
            animate={height === undefined ? undefined : { height }}
            transition={GLIDE}
            style={{ minHeight: row.size?.height }}
            className="flex h-(--chat-bar-row) flex-col justify-end overflow-clip"
          >
            <div ref={parts.ref} className="flex shrink-0 flex-col">
              <ChatBarContext value={context}>{children}</ChatBarContext>
            </div>
          </m.div>
        </section>
      </MotionConfig>
    </LazyMotion>
  );
};

/** A part that shows only while the bar is open; closed it is out of reach. */
const ChatBarPanel = ({ className, ...props }: React.ComponentProps<"div">) => {
  const { open } = React.use(ChatBarContext);

  return (
    <div
      data-slot="chat-bar-panel"
      inert={!open}
      className={cn(
        "flex min-h-0 flex-col transition-opacity duration-260",
        !open && "opacity-0",
        className,
      )}
      {...props}
    />
  );
};

/** Called with the field as its message is sent, for `ChatBarSent` to glide the words out of. */
const useChatBarLaunch = () => {
  const { launch } = React.use(ChatBarContext);

  return (field: HTMLElement | null) => {
    if (launch && field) {
      const { left, top } = field.getBoundingClientRect();
      launch.current = { at: performance.now(), x: left, y: top };
    }
  };
};

/**
 * Words that may have just been sent: with `gliding` they glide up from the field they were typed
 * in. One that takes another's place on the way, as the thread confirms it, goes on from there.
 */
const ChatBarSent = ({
  className,
  gliding = false,
  ...props
}: React.ComponentProps<"div"> & { gliding?: boolean }) => {
  const { launch } = React.use(ChatBarContext);
  const [scope, animate] = useAnimate<HTMLDivElement>();

  const glide = React.useEffectEvent(() => {
    const from = launch?.current;
    const elapsed = from ? (performance.now() - from.at) / 1000 : GLIDE.duration;

    if (
      !gliding ||
      !from ||
      elapsed >= GLIDE.duration ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return null;
    }

    const landing = scope.current.getBoundingClientRect();
    const start = `translate(${from.x - landing.left}px, ${from.y - landing.top}px)`;
    const controls = animate(scope.current, { transform: [start, "translate(0px, 0px)"] }, GLIDE);
    controls.time = elapsed;

    return controls;
  });

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM measurement: the glide ends where the words were laid out, read before they paint
  React.useLayoutEffect(() => {
    const controls = glide();

    return () => {
      controls?.cancel();
    };
  }, []);

  return (
    <div ref={scope} data-slot="chat-bar-sent" className={cn("w-fit", className)} {...props} />
  );
};

const ChatBarHeader = ({ className, ...props }: React.ComponentProps<"header">) => (
  <header
    data-slot="chat-bar-header"
    className={cn("flex h-11 shrink-0 items-center gap-1 border-b px-2", className)}
    {...props}
  />
);

const ChatBarTitle = ({ children, className, ...props }: React.ComponentProps<"h2">) => (
  <h2
    data-slot="chat-bar-title"
    className={cn("min-w-0 flex-1 truncate px-1 text-(length:--ui-text) font-[560]", className)}
    {...props}
  >
    {children}
  </h2>
);

/** What goes along with the next message, over the row it is typed in. */
const ChatBarTray = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="chat-bar-tray"
    className={cn("flex items-center gap-1.5 px-4 pt-1 empty:hidden", className)}
    {...props}
  />
);

const ChatBarRow = ({ className, ...props }: React.ComponentProps<typeof InputGroup>) => {
  const { measureRow } = React.use(ChatBarContext);

  return (
    <div ref={measureRow} className="shrink-0">
      <InputGroup
        data-slot="chat-bar-row"
        variant="bare"
        className={cn(
          "min-h-(--chat-bar-row) items-end gap-1 p-2 [&_button]:my-0.5 touch:[&_button]:my-1",
          className,
        )}
        {...props}
      />
    </div>
  );
};

const ChatBarInput = ({ className, ...props }: React.ComponentProps<typeof InputGroupTextarea>) => (
  <InputGroupTextarea
    rows={1}
    className={cn(
      "placeholder-shown:mask-r-from-75% max-h-40 min-h-(--control) px-2 py-1.5 placeholder:truncate touch:py-2",
      className,
    )}
    {...props}
  />
);

/** A round button in the bar, named by its tooltip. */
const ChatBarButton = ({
  className,
  label,
  shortcut,
  variant = "ghost",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "aria-label" | "size"> & {
  label: string;
  shortcut?: string;
}) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant={variant}
          aria-label={label}
          className={cn("rounded-full", className)}
          {...props}
        />
      }
    />
    <TooltipContent side="top">
      {label}
      {shortcut === undefined ? null : <Kbd>{shortcut}</Kbd>}
    </TooltipContent>
  </Tooltip>
);

export {
  ChatBar,
  ChatBarButton,
  ChatBarHeader,
  ChatBarInput,
  ChatBarPanel,
  ChatBarRow,
  ChatBarSent,
  ChatBarTitle,
  ChatBarTray,
  useChatBarLaunch,
};
