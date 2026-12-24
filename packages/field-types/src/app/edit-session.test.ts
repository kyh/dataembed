import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { FieldConfig } from "@repo/contract/field/field-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { makeField } from "@repo/plugin-sdk/testing";

import { setTimeZone } from "../testing/env.ts";
import type { EditAction, EditField, EditSession, InputKind } from "./edit-session.ts";
import { step, VIEWING, viewOf } from "./edit-session.ts";
import { formatCurrency, formatNumber } from "./format.ts";

setTimeZone("America/Los_Angeles");

const LABELS: Record<InputKind, string> = {
  currency: "Amount",
  date: "Close date",
  email: "Email",
  json: "Data",
  long_text: "Notes",
  number: "Revenue",
  phone: "Phone",
  rating: "Rating",
  text: "Name",
  timestamp: "Met at",
  url: "Website",
};

const NUMBER_EXPECTED = "Revenue: enter a number like 12000 or 0.5";
const UNFINISHED_DATE = "Close date: finish the date or clear it";

const field = (
  kind: InputKind,
  value: JsonValue,
  { config = {}, viewer = true }: { config?: FieldConfig; viewer?: boolean } = {},
) => ({
  field: makeField({ config, label: LABELS[kind], slug: kind, type: kind }),
  kind,
  value,
  viewer,
});

const focused = (at: EditField) => step(VIEWING, { kind: "focus" }, at);

const typed = (at: EditField, text: string) =>
  step(focused(at), { badInput: false, kind: "type", text }, at);

const leave = (session: EditSession, at: EditField, badInput = false) =>
  step(session, { badInput, kind: "leave" }, at);

const left = (at: EditField, text: string) => leave(typed(at, text), at);

const savedValue = (session: EditSession) => {
  assert.ok(session.kind === "saving", `expected a save, got ${session.kind}`);

  return session.value;
};

const reasonOf = (session: EditSession) => {
  assert.ok(session.kind === "invalid", `expected invalid, got ${session.kind}`);

  return session.reason;
};

describe("a number field", () => {
  test("saves a number typed into it", () => {
    assert.equal(savedValue(left(field("number", 4200), " 4200.5 ")), 4200.5);
    assert.equal(savedValue(left(field("number", null), "-3")), -3);
    assert.equal(savedValue(left(field("number", 1), "1.50")), 1.5);
  });

  test("keeps text that isn't a number, says why, and saves nothing", () => {
    const at = field("number", 4200);

    for (const typo of ["1e", "-", "4,2", "abc", "Infinity", "0x10"]) {
      const session = left(at, typo);
      assert.equal(reasonOf(session), NUMBER_EXPECTED, typo);
      assert.deepEqual(viewOf(session, at), {
        notice: { kind: "invalid", reason: NUMBER_EXPECTED },
        text: typo,
      });
    }
  });

  test("saves a number a double can't hold as the text typed, so no digit is lost", () => {
    const at = field("number", 1);

    for (const digits of [
      "12345678901234567891",
      "-12345678901234567891",
      "1234567890.123456789",
      "0.1234567890123456789",
      "1.234567890123456789e5",
      "1e400",
      "1e-400",
      "1.23456789012345e-320",
    ]) {
      assert.equal(savedValue(left(at, ` ${digits} `)), digits);
    }

    assert.equal(reasonOf(left(at, "9".repeat(150))), NUMBER_EXPECTED, "the service refuses it");
  });

  test("keeps the saved number when the text writes that number another way", () => {
    assert.equal(left(field("number", 1.5), "1.50"), VIEWING);
    assert.equal(
      savedValue(left(field("number", 9_007_199_254_740_992), "9007199254740993")),
      "9007199254740993",
    );
  });
});

describe("any field", () => {
  test("clears when emptied on purpose", () => {
    assert.equal(savedValue(left(field("number", 4200), "")), null);
    assert.equal(savedValue(left(field("text", "Acme"), "  ")), null);
  });

  test("saves nothing when the text didn't change", () => {
    assert.equal(left(field("text", "Acme"), "Acme"), VIEWING);
    assert.equal(left(field("number", 4200), "4200"), VIEWING);
  });

  test("keeps text as typed and trims the others", () => {
    assert.equal(savedValue(left(field("text", ""), " Acme ")), " Acme ");
    assert.equal(savedValue(left(field("long_text", ""), " Acme\n")), " Acme\n");
    assert.equal(savedValue(left(field("email", ""), " a@b.co ")), "a@b.co");
    assert.equal(left(field("email", "a@b.co"), " a@b.co "), VIEWING);
  });

  test("checks the rule the record service checks, in its words", () => {
    assert.equal(reasonOf(left(field("email", ""), "foo")), "Email: Enter a valid email address");
    assert.equal(left(field("rating", 3, { config: { max: 5 } }), "7").kind, "invalid");
    assert.equal(
      reasonOf(left(field("currency", 100), "$12")),
      "Amount: enter an amount like 12000 or 99.95, without a currency sign",
    );
    const stored = field("email", "not an email");
    assert.equal(leave(focused(stored), stored), VIEWING, "left untouched, it stays");
    assert.equal(left(stored, "not an email"), VIEWING);
  });
});

describe("a JSON field", () => {
  const at = field("json", { plan: "pro", tags: ["a"] });

  test("edits indented JSON and saves what parses", () => {
    assert.equal(viewOf(focused(at), at).text, '{\n  "plan": "pro",\n  "tags": [\n    "a"\n  ]\n}');
    assert.deepEqual(savedValue(left(at, '{"plan": "team"}')), { plan: "team" });
    assert.equal(savedValue(left(at, '"text"')), "text");
    assert.equal(savedValue(left(at, "")), null);
  });

  test("keeps text that isn't JSON with what to write, and compact JSON of the same value", () => {
    assert.equal(
      reasonOf(left(at, "{plan: team")),
      'Data: Write a JSON value, like {"plan": "pro"}, ["a", "b"] or "text".',
    );
    assert.equal(left(at, '{"plan":"pro","tags":["a"]}'), VIEWING);
    const empty = field("json", null);
    assert.equal(viewOf(VIEWING, empty).text, "");
  });
});

describe("a date or timestamp field", () => {
  test("reads and writes a timestamp in the viewer's zone, empty until hydrated", () => {
    const at = field("timestamp", "2026-03-10T18:30:00.000Z");
    assert.equal(viewOf(focused(at), at).text, "2026-03-10T11:30");
    assert.equal(viewOf(VIEWING, { ...at, viewer: false }).text, "");
    assert.equal(savedValue(left(at, "2026-03-10T11:45")), "2026-03-10T18:45:00.000Z");
    const early = field("timestamp", "0900-03-10T18:30:00.000Z");
    assert.match(viewOf(focused(early), early).text, /^0900-03-10T\d{2}:\d{2}$/u);
  });

  test("flags a part-typed date with its text, and clears an emptied one", () => {
    const at = field("date", "2025-01-31");
    const untouched = leave(focused(at), at, true);
    assert.equal(reasonOf(untouched), UNFINISHED_DATE);
    assert.equal(viewOf(untouched, at).text, "");
    assert.equal(reasonOf(leave(typed(at, ""), at, true)), UNFINISHED_DATE);
    assert.equal(savedValue(left(at, "")), null);
    const met = field("timestamp", "2025-01-31T17:30:00.000Z");
    assert.equal(reasonOf(leave(focused(met), met, true)), "Met at: finish the date or clear it");
    assert.equal(savedValue(left(met, "")), null);
  });

  test("a date shows its calendar day alone", () => {
    assert.equal(viewOf(VIEWING, field("date", "2026-03-10")).text, "2026-03-10");
    assert.equal(viewOf(VIEWING, field("date", "2026-03-10T00:00:00Z")).text, "2026-03-10");
  });
});

describe("an edit session", () => {
  const acme = field("text", "Acme");
  const globex = field("text", "Globex");

  test("viewing and focused follow every change to the saved value", () => {
    assert.equal(viewOf(VIEWING, globex).text, "Globex");
    assert.equal(viewOf(focused(acme), globex).text, "Globex");
  });

  test("a draft survives a change underneath, says so, and saves on leave", () => {
    const draft = typed(acme, "Acme Inc");
    assert.deepEqual(viewOf(draft, globex), { notice: { kind: "changed" }, text: "Acme Inc" });
    assert.equal(savedValue(leave(draft, globex)), "Acme Inc");
  });

  test("an untouched field follows a change underneath and saves nothing on leave", () => {
    assert.equal(leave(focused(acme), globex), VIEWING);
  });

  test("a draft typed back to where it started follows a change underneath, unannounced", () => {
    const back = step(
      typed(acme, "Acme Inc"),
      { badInput: false, kind: "type", text: "Acme" },
      acme,
    );

    assert.deepEqual(viewOf(back, globex), { notice: { kind: "none" }, text: "Globex" });
    assert.equal(leave(back, globex), VIEWING);
    const again = step(back, { badInput: false, kind: "type", text: "Globex Ltd" }, globex);
    assert.deepEqual(viewOf(again, globex), { notice: { kind: "none" }, text: "Globex Ltd" });
  });

  test("a change underneath that matches the draft needs no notice and no save", () => {
    const draft = typed(acme, "Globex");
    assert.deepEqual(viewOf(draft, globex), { notice: { kind: "none" }, text: "Globex" });
    assert.equal(leave(draft, globex), VIEWING);
  });

  test("discard drops a draft and stays in the field; then it leaves", () => {
    const back = step(typed(acme, "Acme Inc"), { badInput: false, kind: "discard" }, acme);
    assert.equal(back.kind, "focused");
    assert.equal(viewOf(back, acme).text, "Acme");
    assert.equal(step(back, { badInput: false, kind: "discard" }, acme), VIEWING);
    assert.equal(step(back, { badInput: true, kind: "discard" }, acme), back, "part-typed");
  });

  test("an invalid draft stays until fixed, cleared or discarded", () => {
    const revenue = field("number", 4200);
    const bad = left(revenue, "4,2");
    assert.equal(viewOf(bad, field("number", 5000)).text, "4,2");
    assert.equal(step(bad, { kind: "focus" }, revenue), bad);
    const fixed = step(bad, { badInput: false, kind: "type", text: "42" }, revenue);
    assert.deepEqual(viewOf(fixed, revenue), { notice: { kind: "none" }, text: "42" });
    assert.equal(step(bad, { badInput: false, kind: "discard" }, revenue).kind, "focused");

    const email = field("email", "");

    const worse = step(
      left(email, "foo"),
      { badInput: false, kind: "type", text: `${"a".repeat(320)}@b.co` },
      email,
    );

    assert.equal(reasonOf(worse), "Email: Too big: expected string to have <=320 characters");
    assert.equal(viewOf(worse, email).text, `${"a".repeat(320)}@b.co`);

    const date = field("date", "2025-01-31");
    const partTyped = leave(focused(date), date, true);
    assert.equal(savedValue(leave(partTyped, date)), null, "cleared after it was flagged");
  });

  test("a save shows the draft until it settles, and only its own answer settles it", () => {
    const saving = left(acme, "Acme Inc");
    assert.ok(saving.kind === "saving");
    assert.deepEqual(viewOf(saving, acme), { notice: { kind: "none" }, text: "Acme Inc" });
    assert.equal(leave(saving, acme), saving, "one write per leave");

    const saved = { kind: "saved" } as const;
    assert.equal(step(saving, { kind: "settled", result: saved, save: saving }, acme), VIEWING);

    const refused = step(
      saving,
      { kind: "settled", result: { kind: "refused", reason: "Name is required." }, save: saving },
      acme,
    );

    assert.deepEqual(viewOf(refused, acme), {
      notice: { kind: "invalid", reason: "Name is required." },
      text: "Acme Inc",
    });

    const refocused = step(saving, { kind: "focus" }, acme);
    assert.equal(refocused.kind, "focused");
    assert.deepEqual(step(refocused, { kind: "settled", result: saved, save: saving }, acme), {
      awaiting: null,
      kind: "focused",
    });
    const typedSince = step(refocused, { badInput: false, kind: "type", text: "Acme Co" }, acme);
    assert.deepEqual(
      step(
        typedSince,
        { kind: "settled", result: { kind: "refused", reason: "Too long" }, save: saving },
        acme,
      ),
      { awaiting: null, from: "Acme", kind: "editing", text: "Acme Co" },
      "a draft typed since stays",
    );
  });

  test("a refusal lands on a field the person came back to before it answered", () => {
    const short = field("text", "old");
    const saving = left(short, "toolongvalue");
    assert.ok(saving.kind === "saving");

    const refused: EditAction = {
      kind: "settled",
      result: { kind: "refused", reason: "Name: Too long" },
      save: saving,
    };

    const refocused = step(saving, { kind: "focus" }, short);
    assert.deepEqual(viewOf(step(refocused, refused, short), short), {
      notice: { kind: "invalid", reason: "Name: Too long" },
      text: "toolongvalue",
    });
    const leftAgain = leave(refocused, short);
    assert.equal(leftAgain, saving, "leaving again hands back the save still running");
    assert.equal(reasonOf(step(leftAgain, refused, short)), "Name: Too long");
  });

  describe("a refusal of a save the person came back to and typed over", () => {
    const stored = field("email", "a@b.co");
    const pending = field("email", "taken@b.co");
    const saving = left(stored, "taken@b.co");
    assert.ok(saving.kind === "saving");

    const refused: EditAction = {
      kind: "settled",
      result: { kind: "refused", reason: "Email: Taken" },
      save: saving,
    };

    const type = (session: EditSession, text: string) =>
      step(session, { badInput: false, kind: "type", text }, pending);

    const discard = (session: EditSession) =>
      step(session, { badInput: false, kind: "discard" }, pending);

    const back = step(saving, { kind: "focus" }, pending);

    const landed = {
      notice: { kind: "invalid", reason: "Email: Taken" },
      text: "taken@b.co",
    } as const;

    const undone: [string, EditSession][] = [
      ["typed back", type(type(back, "taken@b.com"), "taken@b.co")],
      ["discarded", discard(type(back, "taken@b.com"))],
      ["flagged, then discarded", discard(leave(type(back, "taken"), pending))],
      ["flagged, then typed back", type(leave(type(back, "taken"), pending), "taken@b.co")],
      ["left with only a space more", leave(type(back, "taken@b.co "), pending)],
    ];

    for (const [how, session] of undone) {
      test(`lands once the draft is ${how}`, () => {
        assert.deepEqual(viewOf(step(session, refused, stored), stored), landed);
      });
    }

    test("leaving hands back the save still running, so it isn't sent twice", () => {
      for (const [, session] of undone) {
        assert.equal(leave(session, pending), saving);
      }
    });

    test("leaves a newer draft, which going back to the refused text doesn't drop", () => {
      const draft = step(type(back, "taken@b.com"), refused, stored);
      assert.deepEqual(viewOf(draft, stored), { notice: { kind: "none" }, text: "taken@b.com" });
      const again = type(draft, "taken@b.co");
      assert.equal(viewOf(again, stored).text, "taken@b.co");
      assert.equal(savedValue(leave(again, stored)), "taken@b.co");
      assert.equal(leave(discard(draft), stored), VIEWING, "discarded, it shows what is stored");
    });

    test("a save that lands leaves nothing to wait for", () => {
      const saved: EditAction = { kind: "settled", result: { kind: "saved" }, save: saving };
      const draft = step(type(back, "taken@b.com"), saved, pending);
      assert.equal(viewOf(draft, pending).text, "taken@b.com");
      assert.equal(leave(discard(draft), pending), VIEWING);
    });
  });

  test("a keystroke starts a draft even before the focus lands", () => {
    const draft = step(VIEWING, { badInput: false, kind: "type", text: "Acme Inc" }, acme);
    assert.deepEqual(draft, {
      awaiting: null,
      from: "Acme",
      kind: "editing",
      text: "Acme Inc",
    });
  });

  test("numbers show formatted only while viewing", () => {
    const amount = field("currency", 1200, { config: { currency: "EUR" } });
    assert.equal(
      viewOf(VIEWING, amount).text,
      formatCurrency(amount.field, 1200, { viewer: true }),
    );
    assert.equal(viewOf(focused(amount), amount).text, "1200");
    assert.equal(viewOf(VIEWING, field("currency", null)).text, "");
    const revenue = field("number", 4200.5);
    assert.equal(
      viewOf(VIEWING, revenue).text,
      formatNumber(revenue.field, 4200.5, { viewer: true }),
    );
    const rating = field("rating", 4);
    assert.equal(viewOf(VIEWING, rating).text, formatNumber(rating.field, 4, { viewer: true }));
  });
});
