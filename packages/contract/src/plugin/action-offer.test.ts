import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { CrmObject, ObjectCapability, WriteAccess } from "../object/object-schema";
import type { ActionPlace, OfferedAction } from "./action-offer";
import { actionOfferProblem } from "./action-offer";

const REFUSED: WriteAccess = {
  allowed: false,
  message: "The database doesn't let dataembed's user add rows in public.people.",
  reason: "not_permitted",
};

const allowing = (...writes: ObjectCapability[]): CrmObject["writeAccess"] => {
  const answer = (write: ObjectCapability): WriteAccess =>
    writes.includes(write) ? { allowed: true } : REFUSED;
  return { delete: answer("delete"), insert: answer("insert"), update: answer("update") };
};

const action = (patch: Partial<OfferedAction> = {}): OfferedAction => ({
  attributeTypes: [],
  requires: [],
  target: "object",
  title: "Act",
  ...patch,
});

const field = (label: string, type: string, update = true) => ({
  label,
  type,
  writable: { update },
});

const people = (patch: Partial<ActionPlace> = {}): ActionPlace => ({
  attributes: [{ type: "text" }],
  object: { labelPlural: "People", writeAccess: allowing("delete", "insert", "update") },
  ...patch,
});

describe("actionOfferProblem", () => {
  test("a workspace action isn't offered on an object", () => {
    assert.equal(
      actionOfferProblem(action({ target: "workspace" }), people()),
      '"Act" runs on the workspace, not on People.',
    );
  });

  test("each capability it requires must be allowed, refused in the words a write is", () => {
    const readOnly = people({ object: { labelPlural: "People", writeAccess: allowing() } });
    assert.equal(
      actionOfferProblem(action({ requires: ["insert"] }), readOnly),
      `Records of People can't be created. ${REFUSED.message}`,
    );
    assert.match(
      actionOfferProblem(action({ requires: ["delete"] }), readOnly) ?? "",
      /^Records of People can't be deleted\./u,
    );
    const insertOnly = people({
      object: { labelPlural: "People", writeAccess: allowing("insert") },
    });
    assert.equal(actionOfferProblem(action({ requires: ["insert"] }), insertOnly), null);
    assert.match(
      actionOfferProblem(action({ requires: ["insert", "update"] }), insertOnly) ?? "",
      /^Records of People can't be edited\./u,
    );
    assert.equal(actionOfferProblem(action(), readOnly), null, "requiring nothing");
  });

  test("empty attribute types mean any type, even on an object with no attributes", () => {
    assert.equal(actionOfferProblem(action(), people({ attributes: [] })), null);
    assert.equal(
      actionOfferProblem(
        action({ target: "attribute" }),
        people({ attribute: field("Name", "text") }),
      ),
      null,
    );
  });

  test("a typed object or records action needs an attribute of its type on the object", () => {
    const scored = action({ attributeTypes: ["ai-enrich/ai"], target: "records" });
    assert.equal(actionOfferProblem(scored, people()), '"Act" doesn\'t apply to People.');
    assert.equal(
      actionOfferProblem(
        scored,
        people({ attributes: [{ type: "text" }, { type: "ai-enrich/ai" }] }),
      ),
      null,
    );
  });

  test("an attribute action is checked against its column, not the object's other fields", () => {
    const column = action({ attributeTypes: ["ai-enrich/ai"], target: "attribute" });
    const place = people({ attributes: [{ type: "text" }, { type: "ai-enrich/ai" }] });
    assert.equal(
      actionOfferProblem(column, { ...place, attribute: field("Name", "text") }),
      '"Act" doesn\'t apply to Name.',
    );
    assert.equal(
      actionOfferProblem(column, { ...place, attribute: field("Summary", "ai-enrich/ai") }),
      null,
    );
  });

  test("an attribute action that requires update needs its column writable", () => {
    const id = people({ attribute: field("ID", "uuid", false) });
    assert.equal(
      actionOfferProblem(action({ requires: ["update"], target: "attribute" }), id),
      "ID can't be changed, so \"Act\" can't run on it.",
    );
    assert.equal(
      actionOfferProblem(action({ target: "attribute" }), id),
      null,
      "requiring nothing",
    );
  });
});
