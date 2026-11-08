import { settled } from "@/testing/client-render";

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";

import { authErrorCodeOf } from "./auth-error";
import { AuthForm } from "./auth-form";

const formHtml = (type: "login" | "register") =>
  renderToStaticMarkup(<AuthForm type={type} githubEnabled nextPath="/workspaces" />);

/** Each input of the form, as `[name, autocomplete, required]`. */
const inputsOf = (type: "login" | "register") => {
  const host = document.createElement("div");
  host.innerHTML = formHtml(type);
  return [...host.querySelectorAll("input")].map((input) => [
    input.name,
    input.autocomplete,
    input.required,
  ]);
};

/** The waitlist form inside a notice joins through oRPC, so it needs the app's query client. */
const withQueries = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);

/** Types `value` as a person would: React reads it through the input's own value setter. */
const typeInto = (input: HTMLInputElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("AuthForm", () => {
  test("the sign-up form says what creating an account agrees to, and links both pages", () => {
    const html = formHtml("register");
    assert.match(html, /By creating an account you agree to the/u);
    assert.match(html, /href="\/terms"[^>]*>Terms of Use</u);
    assert.match(html, /href="\/privacy"[^>]*>Privacy Policy</u);
  });

  test("the sign-up form asks for no checkbox, and signing in says nothing of it", () => {
    assert.doesNotMatch(formHtml("register"), /type="checkbox"/u);
    assert.doesNotMatch(formHtml("login"), /By creating an account/u);
  });

  test("each input tells a password manager what it holds, and is required", () => {
    assert.deepEqual(inputsOf("register"), [
      ["email", "email", true],
      ["password", "new-password", true],
    ]);
    assert.deepEqual(inputsOf("login"), [
      ["email", "email", true],
      ["password", "current-password", true],
    ]);
  });

  test("an input left invalid shows its error, which takes the password hint's place", async (t) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    t.after(() => settled(() => root.unmount()));
    await settled(() =>
      root.render(<AuthForm type="register" githubEnabled={false} nextPath="/workspaces" />),
    );
    const email = container.querySelector('input[name="email"]');
    const password = container.querySelector('input[name="password"]');
    assert.ok(email instanceof HTMLInputElement && password instanceof HTMLInputElement);
    /** The text of what `input` is described by: what a screen reader reads on focusing it. */
    const describing = (input: HTMLInputElement) => {
      const describedBy = input.getAttribute("aria-describedby");
      return describedBy === null
        ? null
        : (container.querySelector(`[id="${describedBy}"]`)?.textContent ?? null);
    };
    assert.match(describing(password) ?? "", /At least/u);
    assert.equal(describing(email), null);

    await settled(() => {
      typeInto(email, "not an email");
      email.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "true");
    assert.match(describing(email) ?? "", /Invalid email address/u);

    await settled(() => {
      typeInto(password, "short");
      password.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.match(describing(password) ?? "", /Password must be at least/u);
    assert.doesNotMatch(container.textContent, /At least \d+ characters\./u);
  });

  test("a sign-up the gate refused, sent back with ?error=, offers the waitlist", () => {
    const html = renderToStaticMarkup(
      withQueries(
        <AuthForm
          type="register"
          githubEnabled
          nextPath="/workspaces"
          errorCode={SIGN_UP_NOT_APPROVED}
        />,
      ),
    );
    assert.match(html, /role="alert"/u);
    assert.match(html, /invite-only for now, and that address isn&#x27;t let in yet/u);
    assert.match(html, />Join the waitlist</u);
  });

  test("any other code says the sign-in didn't finish, and offers no waitlist", () => {
    const html = renderToStaticMarkup(
      <AuthForm type="register" githubEnabled nextPath="/workspaces" errorCode="state_mismatch" />,
    );
    assert.match(html, /That sign-in didn&#x27;t finish \(state_mismatch\)/u);
    assert.doesNotMatch(html, /Join the waitlist/u);
    assert.doesNotMatch(formHtml("register"), /role="alert"/u);
  });
});

describe("authErrorCodeOf", () => {
  test("passes a code's shape, the first of several, and nothing else", () => {
    assert.equal(authErrorCodeOf(SIGN_UP_NOT_APPROVED), SIGN_UP_NOT_APPROVED);
    assert.equal(authErrorCodeOf(["state_mismatch", "other"]), "state_mismatch");
    assert.equal(authErrorCodeOf([]), null);
    assert.equal(authErrorCodeOf(""), null);
    assert.equal(authErrorCodeOf("<b>you've been hacked</b>"), null);
    assert.equal(authErrorCodeOf("x".repeat(65)), null);
  });
});
