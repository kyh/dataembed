// Two operators (one in capitals), so sign-up is invite-only. Set before `env.ts` parses
// `process.env`: import it first.
import "./github-env";

process.env.OPERATOR_EMAILS = "Operator@Example.com, second-operator@example.com";
