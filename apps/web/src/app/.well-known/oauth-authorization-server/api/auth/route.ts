/**
 * The authorization server's metadata (RFC 8414) at the path-inserted well-known URL of the issuer
 * `<origin>/api/auth`. Public. better-auth serves the path-appended form under `/api/auth` itself.
 */
export {
  authorizationServerMetadataResponse as GET,
  discoveryPreflightResponse as OPTIONS,
} from "@repo/service/connected-app/discovery";
