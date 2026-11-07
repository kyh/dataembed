import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AuthForm } from "./auth-form";

// tsx reads this package's tsconfig only for its own files, so @repo/ui's JSX compiles classic.
Object.assign(globalThis, { React });

const formHtml = (type: "login" | "register") =>
  renderToStaticMarkup(<AuthForm type={type} githubEnabled nextPath="/workspaces" />);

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
});
