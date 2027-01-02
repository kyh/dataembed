"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { ChatBar, ChatBarRow } from "@repo/ui/components/chat-bar";
import { Kbd } from "@repo/ui/components/kbd";
import { useHotkeyLabel } from "@repo/ui/hooks/use-hotkey-label";
import { useHotkey } from "@tanstack/react-hotkeys";
import { SearchIcon } from "lucide-react";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { useOpenCommandMenu } from "#/components/app/command-menu.tsx";
import { barOccupantOf, SHELL } from "#/components/app/shell-layout.ts";
import { useLayout } from "#/components/layout/layout-editor.tsx";
import { SHORTCUTS } from "#/lib/shortcuts.ts";
import { ContributionBoundary, UnknownContribution } from "#/plugin-host/contribution-boundary.tsx";
import { appRegistry } from "#/plugin-host/registry.ts";

import { useChatBar } from "./chat-bar-provider.tsx";
import { ViewsMenu } from "./views-menu.tsx";

const STRIP =
  "relative z-20 h-[calc(var(--control)+2rem+env(safe-area-inset-bottom))] shrink-0 md:h-[calc(var(--control)+2rem)]";

const PLACE =
  "absolute inset-x-2 bottom-[calc(0.5rem+env(safe-area-inset-bottom))] mx-auto max-w-160 md:bottom-2";

/** The strip under the page that holds the bar, before the bar can say who fills it. */
export const ChatBarSkeleton = () => (
  <div className={STRIP}>
    <ChatBar aria-busy="true" className={PLACE}>
      <ChatBarRow />
    </ChatBar>
  </div>
);

const SearchBar = ({ menu }: { menu: ReactNode }) => {
  const openCommandMenu = useOpenCommandMenu();
  const hint = useHotkeyLabel(SHORTCUTS.commandMenu.defaultHotkey);

  return (
    <ChatBarRow className="items-center">
      {menu}
      <button
        type="button"
        onClick={openCommandMenu}
        className="flex h-(--control) min-w-0 flex-1 items-center gap-2.5 rounded-full px-2 text-left text-(length:--ui-text) text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <SearchIcon className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">Search records, pages and actions</span>
        <Kbd>{hint}</Kbd>
      </button>
    </ChatBarRow>
  );
};

/**
 * The bar at the bottom center of every page. Whoever fills the shell's `bar` place draws it and
 * the conversation that unfolds from it, over the page; with nobody there (AI off, the copilot
 * hidden) it opens search. Its first button opens the views and data.
 */
export const ShellChatBar = ({ user }: { user: ReactNode }) => {
  const bar = useChatBar();
  const hydrated = useIsHydrated();
  const occupant = barOccupantOf(useLayout(SHELL));

  useHotkey(
    SHORTCUTS.chatBar,
    () => {
      bar?.send("toggled");
    },
    { enabled: bar !== null && occupant !== null },
  );

  if (!bar || !hydrated) {
    return <ChatBarSkeleton />;
  }

  const panel = occupant ? appRegistry.panel(occupant.id) : null;

  const menu = <ViewsMenu user={user} />;

  const renderOccupant = () => {
    if (!occupant) {
      return <SearchBar menu={menu} />;
    }

    return panel ? (
      <ContributionBoundary id={occupant.id} title={occupant.title}>
        <Suspense fallback={<ChatBarRow aria-busy="true" />}>
          <panel.Component
            key={bar.asked.asks}
            context={{
              asked: bar.asked.message,
              menu,
              onEvent: bar.send,
              state: bar.state,
            }}
            options={occupant.options}
          />
        </Suspense>
      </ContributionBoundary>
    ) : (
      <UnknownContribution title={occupant.title} />
    );
  };

  return (
    <div className={STRIP}>
      <ChatBar
        aria-label={occupant?.title ?? "Search"}
        open={occupant !== null && bar.state.kind !== "folded"}
        className={PLACE}
      >
        {renderOccupant()}
      </ChatBar>
    </div>
  );
};
