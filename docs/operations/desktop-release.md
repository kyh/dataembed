# Mac releases

The owner's runbook for the Mac app: the one-time setup, then each release. Only the owner publishes
one ([decisions.md](../internals/decisions.md)); an agent runs `pnpm desktop:release --check` at
most. [overview.md](../internals/overview.md#the-mac-app) says how the app and its updates work.

A release is a universal `Dataembed.app` (Apple silicon and Intel in one), signed with the
Developer ID certificate and notarized by Apple, shipped two ways from a public Vercel Blob store: a
DMG people download from `https://www.dataembed.com/download/mac`, and a zip of the app that
installed copies update from, through `https://www.dataembed.com/desktop/latest-mac.yml`.
`apps/web/src/lib/desktop-release.json` names both, and the push that deploys it is the release.
Until then it is `null`: the feed answers 204 and the download 404.

The updater installs only a version newer than the one running, whose zip matches the SHA-512 the
feed names and whose app is signed by the same Developer ID as the copy running. A release can't be taken back:
fix a bad one by releasing a higher version. Reverting `desktop-release.json` stops new downloads
and updates to it, but copies that already updated keep it.

## One-time setup

Every secret below lives in a password manager and reaches the release only as an environment
variable of the shell you release from: never in the repo, `.env` or `.env.database`, which dev tasks
load. The script checks that each is set and never prints one.

### 1. The Developer ID certificate

1. Only the Apple Developer account's Account Holder can make one. In Keychain Access, Certificate
   Assistant → Request a Certificate From a Certificate Authority, saved to disk; then at
   developer.apple.com, Certificates → **Developer ID Application**, upload the request and install
   the certificate it gives you into the login keychain.
2. `security find-identity -v -p codesigning` lists it as
   `Developer ID Application: <name> (<team id>)`. The script signs with it when it is the only
   one; otherwise set `APPLE_SIGNING_IDENTITY` to that exact text. It hands electron-builder the
   identity as `CSC_NAME`.
3. Back it up: in Keychain Access, My Certificates, export the certificate with its private key as
   a `.p12`, with a password, and keep both in the password manager: it's how another Mac signs.
   Installed copies take an update only when it is signed by the same Developer ID team, so this
   certificate is also what every copy trusts: anyone with it can sign an update they accept.

### 2. Notarization credentials

electron-builder notarizes the app when one of these sets is in the environment (the script
renames them to electron-builder's own), and the script notarizes the DMG itself:

- **An App Store Connect API key** (App Store Connect → Users and Access → Integrations, a key
  with Developer access): `APPLE_API_ISSUER` (the issuer ID above the keys), `APPLE_API_KEY` (the
  key's ID) and `APPLE_API_KEY_PATH` (the downloaded `.p8`, which Apple lets you download once:
  keep a copy in the password manager).
- **Or an Apple ID**: `APPLE_ID` (its email), `APPLE_PASSWORD` (an app-specific password made at
  account.apple.com, never the account's own) and `APPLE_TEAM_ID` (the team ID in the certificate's
  name).

### 3. The Blob store

1. Create a Blob store with **public** access (Vercel dashboard → Storage, or
   `vercel blob create-store dataembed-desktop --access public`). Access is fixed when a store is
   made. Don't connect it to the project: the web app only serves the URLs that
   `desktop-release.json` holds, and the deployment needn't write releases.
2. Keep the store's read-write token (`vercel_blob_rw_…`, from its page in the dashboard) in the
   password manager. Only `--publish` reads it, as `BLOB_READ_WRITE_TOKEN`.

## Each release

1. **Bump the version** in `apps/desktop/package.json` (electron-builder reads it), higher than
   the last release, and commit it on main. The script refuses a version already released, a dirty
   tree and any branch but main.
2. **Preflight.** `pnpm desktop:release --check` checks the signing identity, the notarization
   variables, Xcode's notary tools, the version and the tree, and builds nothing.
3. **Build and publish.** `pnpm desktop:release --publish --notes="…"`, with
   `BLOB_READ_WRITE_TOKEN` set, packs the universal app with electron-builder, which signs it with
   the hardened runtime and notarizes and staples it, then notarizes and staples the DMG, verifies
   both (`codesign --verify --deep --strict`, `stapler validate`, `spctl`) and tests the zip. Then
   it uploads the DMG, the zip and its blockmap to `desktop/<version>/` on the store (never over a file already there), writes
   `apps/web/src/lib/desktop-release.json` and prints the commit and push. It never commits or
   pushes itself. The notes go into the feed; the app doesn't show them yet. Without `--publish`
   the same build is a dry run that uploads nothing.
4. **Try what you'll ship.** Nothing reaches an installed copy until the push. Download the DMG
   from the link in `desktop-release.json`, drag the app to Applications, open it and sign in.
5. **Review** `git diff apps/web/src/lib/desktop-release.json`: the version, the notes, and the
   zip's link, SHA-512 and size. Then commit and push to main.
6. **Check the deploy.** `pnpm deploy:check` waits for it and probes production. Then
   `curl -s https://www.dataembed.com/desktop/latest-mac.yml` names the new version, and
   `curl -sI https://www.dataembed.com/download/mac` answers 307 to the new DMG. An installed copy
   offers the update the next time it opens, or at once from Dataembed → Check for Updates….
