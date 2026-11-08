/**
 * Environment for the waitlist and sign-up gate tests: the GitHub sign-in environment plus two
 * operators (one written in capitals), so sign-up is invite-only, set before `env.ts` parses
 * `process.env`. Import it first in the test file; `env.OPERATOR_EMAILS` has the addresses.
 */
import "./github-env";

process.env.OPERATOR_EMAILS = "Operator@Example.com, second-operator@example.com";
