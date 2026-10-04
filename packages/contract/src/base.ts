// Both bases are plain `oc`: the contract declares no errors and no shared meta. The name says
// which kind of procedure each contract line is. `publicBase` does not require a session, but
// `context.session` is still populated when the caller happens to be logged in. `protectedBase`
// requires one: implementations apply `requireSession` on the implementer
// (`os.<feature>.use(requireSession)`), so an anonymous caller gets UNAUTHORIZED before its input
// is validated.
export { oc as protectedBase, oc as publicBase } from "@orpc/contract";
