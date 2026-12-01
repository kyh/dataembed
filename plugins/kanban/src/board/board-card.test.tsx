import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { PluginHostContext } from "@repo/plugin-sdk/app";
import { fakeHost, makeObject } from "@repo/plugin-sdk/testing";
import { renderToString } from "react-dom/server";

import { BoardCard } from "./board-card.tsx";
import type { BoardColumn } from "./columns.ts";
import { createBoardMoveFocus } from "./move-focus.ts";

const LEAD: BoardColumn = { color: "gray", label: "Lead", value: "lead" };
const WON: BoardColumn = { color: "green", label: "Won", value: "won" };

const renderCard = ({ keyed, movable }: { keyed: boolean; movable: boolean }) => {
  const object = makeObject(keyed ? {} : { keyColumns: null });

  return renderToString(
    <PluginHostContext value={fakeHost()}>
      <BoardCard
        card={{ id: "r1", values: {} }}
        columns={[LEAD, WON]}
        context={{ labelOf: () => "", object, objects: new Map(), remember: () => {} }}
        current={LEAD}
        fields={[]}
        movable={movable}
        moveFocus={createBoardMoveFocus()}
        onMove={() => {}}
        title="Walkthrough deal"
      />
    </PluginHostContext>,
  );
};

const MENU = /Walkthrough deal options/u;

describe("a board card's menu", () => {
  test("is there while it can move the card or open its record", () => {
    assert.match(renderCard({ keyed: true, movable: true }), MENU);
    assert.match(renderCard({ keyed: true, movable: false }), MENU);
    assert.match(renderCard({ keyed: false, movable: true }), MENU);
  });

  test("is left out when nothing in it could be picked", () => {
    assert.doesNotMatch(renderCard({ keyed: false, movable: false }), MENU);
  });
});
