import "@repo/ui/test/browser";

import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import type { TestContext } from "node:test";

import { SIGN_UP_NOT_APPROVED } from "@repo/contract/waitlist/waitlist-schema";
import { toast } from "@repo/ui/components/sonner";
import { buttonNamed, mount, settled, settledUntil, typeInto } from "@repo/ui/test/client-render";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { attemptOnLoad } from "./sign-in-attempt";

let respond: () => Promise<Response> = async () => await Promise.reject(new Error("No answer set"));

mock.method(globalThis, "fetch", async () => await respond());

const { AuthForm } = await import("./auth-form");

const formHtml = (type: "login" | "register", emailEnabled = true, githubEnabled = true) =>
  renderToStaticMarkup(
    <AuthForm
      type={type}
      githubEnabled={githubEnabled}
      emailEnabled={emailEnabled}
      nextPath="/workspaces"
    />,
  );

const inputsOf = (type: "login" | "register") => {
  const host = document.createElement("div");
  host.innerHTML = formHtml(type);

  return [...host.querySelectorAll("input")].map((input) => [
    input.name,
    input.autocomplete,
    input.required,
  ]);
};

const withQueries = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
);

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

  test("asks for a password nowhere, and where no email goes out, offers GitHub alone and says why", () => {
    assert.doesNotMatch(formHtml("login"), /type="password"/u);
    assert.doesNotMatch(formHtml("register"), /type="password"/u);
    const noEmail = formHtml("login", false);
    assert.match(noEmail, /sends no email, so sign in with GitHub/u);
    assert.match(noEmail, />Continue with GitHub</u);
    assert.doesNotMatch(noEmail, /Continue with email|type="email"/u);
    assert.match(formHtml("login", false, false), /nobody can sign in yet/u);
  });

  test("each input tells a password manager what it holds, and is required", () => {
    assert.deepEqual(inputsOf("register"), [
      ["name", "name", true],
      ["email", "email", true],
    ]);
    assert.deepEqual(inputsOf("login"), [["email", "email", true]]);
  });

  test("an input left invalid shows its error", async (t) => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    t.after(async () => {
      await settled(() => {
        root.unmount();
      });
    });
    await settled(() => {
      root.render(
        <AuthForm type="register" githubEnabled={false} emailEnabled nextPath="/workspaces" />,
      );
    });
    const email = container.querySelector('input[name="email"]');
    const name = container.querySelector('input[name="name"]');
    assert.ok(email instanceof HTMLInputElement && name instanceof HTMLInputElement);

    const describing = (input: HTMLInputElement) => {
      const describedBy = input.getAttribute("aria-describedby");

      return describedBy === null
        ? null
        : (container.querySelector(`[id="${describedBy}"]`)?.textContent ?? null);
    };

    assert.equal(describing(email), null);

    await settled(() => {
      typeInto(email, "not an email");
      email.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.equal(email.getAttribute("aria-invalid"), "true");
    assert.match(describing(email) ?? "", /Invalid email address/u);

    await settled(() => {
      typeInto(name, " ");
      name.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    assert.match(describing(name) ?? "", /Enter your name/u);
  });

  test("a sign-up the gate refused, sent back with ?error=, offers the waitlist", () => {
    const html = renderToStaticMarkup(
      withQueries(
        <AuthForm
          type="register"
          githubEnabled
          emailEnabled
          nextPath="/workspaces"
          initial={attemptOnLoad({ error: SIGN_UP_NOT_APPROVED })}
        />,
      ),
    );

    assert.match(html, /role="alert"/u);
    assert.match(html, /invite-only for now, and that address isn&#x27;t let in yet/u);
    assert.match(html, />Join the waitlist</u);
  });

  test("any other code says the sign-in didn't finish, and offers no waitlist", () => {
    const html = renderToStaticMarkup(
      <AuthForm
        type="register"
        githubEnabled
        emailEnabled
        nextPath="/workspaces"
        initial={attemptOnLoad({ error: "state_mismatch" })}
      />,
    );

    assert.match(html, /That sign-in didn&#x27;t finish \(state_mismatch\)/u);
    assert.doesNotMatch(html, /Join the waitlist/u);
    assert.doesNotMatch(formHtml("register"), /role="alert"/u);
  });
});

const mountSignIn = async (t: TestContext) => {
  const toasts: string[] = [];
  t.mock.method(toast, "error", (message: string) => {
    toasts.push(message);

    return message;
  });

  const page = await mount(
    withQueries(<AuthForm type="login" githubEnabled emailEnabled nextPath="/workspaces" />),
  );

  document.body.append(page.container);
  t.after(async () => {
    await page.unmount();
    page.container.remove();
  });

  const askForACode = async () => {
    const email = page.container.querySelector('input[name="email"]');
    assert.ok(email instanceof HTMLInputElement);
    await settled(() => {
      typeInto(email, "ada@example.com");
    });
    await settled(() => buttonNamed("Continue with email", page.container)?.click());
    await settledUntil(() => buttonNamed("Continue with email", page.container)?.disabled !== true);
  };

  return { askForACode, container: page.container, toasts };
};

describe("signing in by code", () => {
  test("a code sent gives way to its boxes, and going back offers the address again", async (t) => {
    respond = async () => await Promise.resolve(Response.json({ success: true }));
    const { askForACode, container } = await mountSignIn(t);
    await askForACode();
    await settledUntil(
      () => container.querySelector('input[autocomplete="one-time-code"]') !== null,
    );
    assert.match(container.textContent, /We sent a 6-digit code to ada@example\.com/u);
    assert.equal(container.querySelector('input[name="email"]'), null);
    await settled(() => buttonNamed("Use a different email", container)?.click());
    assert.ok(container.querySelector('input[name="email"]'));
  });

  test("a refused request says the server's words, and the form stays to try again", async (t) => {
    respond = async () =>
      await Promise.resolve(
        Response.json(
          {
            code: "EMAIL_DISABLED",
            message: "Sign-in by email is unavailable: this deployment sends no email.",
          },
          { status: 503 },
        ),
      );
    const { askForACode, container } = await mountSignIn(t);
    await askForACode();
    await settledUntil(() => container.querySelector('[role="alert"]') !== null);
    assert.match(container.textContent, /this deployment sends no email/u);
    assert.ok(buttonNamed("Continue with email", container), "the form is still there");
  });

  test("an address the gate turns away is offered the waitlist before any code goes out", async (t) => {
    respond = async () =>
      await Promise.resolve(
        Response.json({ code: SIGN_UP_NOT_APPROVED, message: "Invite-only" }, { status: 403 }),
      );
    const { askForACode, container } = await mountSignIn(t);
    await askForACode();
    await settledUntil(() => container.textContent.includes("isn't let in yet"));
    assert.match(container.textContent, /ada@example\.com isn't let in yet/u);
    assert.equal(container.querySelector('input[autocomplete="one-time-code"]'), null);
  });

  test("a request the server never answered says so", async (t) => {
    respond = async () => await Promise.reject(new TypeError("Failed to fetch"));
    const { askForACode, container } = await mountSignIn(t);
    await askForACode();
    await settledUntil(() => container.querySelector('[role="alert"]') !== null);
    assert.match(container.textContent, /Couldn't reach Dataembed/u);
  });
});
