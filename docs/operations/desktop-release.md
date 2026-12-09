# Mac releases

The runbook for the Mac app: the one-time setup, then each release. A release happens only when the
owner asks for one ([decisions.md](../internals/decisions.md)); `pnpm release --check` is safe any
time. [overview.md](../internals/overview.md#the-mac-app) says how the app and its updates work.

A release is a universal `Dataembed.app` (Apple silicon and Intel in one), signed with the
Developer ID certificate and notarized by Apple, published as the GitHub release `v<version>` of
the public repo kyh/dataembed, with four assets:

- `Dataembed-<version>-universal.dmg`, which `https://www.dataembed.com/download/mac` redirects to;
- `Dataembed-<version>-universal.zip` and its `.blockmap`, which installed copies update from;
- `latest-mac.yml`, the feed electron-updater's GitHub provider reads from the latest release.

The updater installs only a version newer than the one running, whose zip matches the SHA-512 the
feed names and whose app is signed by the same Developer ID as the copy running. A release can't be
taken back: fix a bad one by releasing a higher version. Deleting a release, or marking an older
one latest, stops new downloads and updates to it, but copies that already updated keep it.

## One-time setup

The notary key's two IDs live in the root `.env`; the key itself and the certificate never enter
the checkout, which agents read. The script checks each and never prints a secret.

### 1. The Developer ID certificate

1. Only the Apple Developer account's Account Holder can make one. In Keychain Access, Certificate
   Assistant → Request a Certificate From a Certificate Authority, saved to disk; then at
   developer.apple.com, Certificates → **Developer ID Application**, upload the request and install
   the certificate it gives you into the login keychain.
2. `security find-identity -v -p codesigning` lists it as
   `Developer ID Application: <name> (<team id>)`. The script signs with it when it is the only
   one; otherwise set `APPLE_SIGNING_IDENTITY` to that exact text.
3. Back it up: in Keychain Access, My Certificates, export the certificate with its private key as
   a `.p12`, with a password, and keep both in the password manager: it's how another Mac signs.
   Installed copies take an update only when it is signed by the same Developer ID team, so this
   certificate is also what every copy trusts: anyone with it can sign an update they accept.

### 2. The App Store Connect API key

1. App Store Connect → Users and Access → Integrations: a key with Developer access. Apple lets you
   download its `.p8` once: keep a copy in the password manager.
2. Put the `.p8` at `~/.appstoreconnect/private_keys/AuthKey_<key id>.p8`, never in the checkout.
3. The root `.env` holds `APPLE_API_KEY` (the key's ID) and `APPLE_API_ISSUER` (the issuer ID above
   the keys), and no other `APPLE_*` variable.

### 3. GitHub

`gh auth login` as an account that can publish kyh/dataembed's releases.

## Each release

1. **Bump the version** in `apps/desktop/package.json` (electron-builder reads it), higher than
   every release, then commit and push it on main.
2. **Preflight.** `pnpm release --check` builds nothing and reports every failed check at once: the
   version is major.minor.patch, newer than every release, and its tag `v<version>` is unused here
   and on origin; the tree is clean, untracked files included; the branch is main and HEAD is
   pushed; one Developer ID Application identity; the notary key complete; Xcode's `notarytool`
   and `stapler`.
3. **Release.** `pnpm release` runs the preflight, then hands electron-builder only the identity and
   the API key it chose (every other `CSC_*`, `APPLE_*`, `GH_TOKEN` and `GITHUB_TOKEN` is cleared)
   to pack the universal app signed with the hardened runtime, notarized and stapled. It notarizes
   and staples the DMG, rewrites the DMG's SHA-512 and size in `latest-mac.yml`, verifies both
   (`codesign --verify --deep --strict`, `stapler validate`, `spctl --assess`) and tests the zip.
   Then it drafts the release on HEAD with GitHub's generated notes, uploads the four assets and
   marks it published and latest. A failed upload deletes the draft, which has no tag yet.
4. **Check it.** The release page lists four assets and is marked latest;
   `curl -sI https://www.dataembed.com/download/mac` answers 307 to the new DMG within a few
   minutes (the redirect caches GitHub's answer). An installed copy offers the update the next time
   it opens, or at once from Dataembed → Check for Updates….
