# Testing a bridge against a preview

How to try a local source, a database at any URL only one computer reaches, against a Vercel
preview deployment. The URL can be anything that computer reaches: `localhost`, a private or VPN
address, a Tailscale name, an ssh tunnel's or StrongDM's local port. Nothing is built for any one
of them. The design is in [decisions.md](../internals/decisions.md) ("The agent runs online; a
local source's statements run on its computer", "A bridge runs statements, not bytes", "A bridge
is a computer, not a target" and "A local source's password is kept on its computer") and
[overview.md](../internals/overview.md#data-sources).

One bridge per computer serves every local source on it. Each source names its own host, port,
database and user, as that computer reaches them. Its password is kept on the computer only: the
CLI's 0600 file, or the Mac app's sealed file, or a `~/.pgpass` line there. When the database asks
for one the computer lacks, dataembed asks for it in the browser and hands it to that bridge to
keep.

## 1. The preview's database first

The bridge adds to the schema, and the preview's code reads it, so the schema goes first. It adds
the `bridges` and `bridge_frames` tables, `data_sources.bridge_id` with its index and foreign key,
`table_copies` (with `progress_at` and `on_bridge`), the `bridge_frame_direction` and
`bridge_frame_kind` enums, and the values `bridge_offline` and `needs_password` on
`connection_error_kind`. The same push carries the rest of the branch: `automations`,
`mcp_servers`, `ai_spend` and `view_links`, `agent_sessions.automation_id` and
`automation_claim`, the `automation` agent session kind, and the viewer role, which replaces
`members_role_check` and `invitations_role_check` with `members_roles_check` and
`invitations_roles_check` (a changed check needs a new name). Dropping the old checks is not an
addition, so the guarded push refuses it: that push is the owner's `--unguarded`.

```sh
pnpm db:push-remote --dry-run   # lists exactly that
pnpm db:push-remote
```

`pnpm db:push-remote` reads `.env.production.local`; point it at the database the preview uses
if that isn't production's.

Optional: `bridge_frames` holds only messages in transit, so it can skip the WAL. drizzle-kit
can't declare UNLOGGED, but leaves the setting alone once made:

```sql
ALTER TABLE bridge_frames SET UNLOGGED;
```

The relay's LISTEN needs a direct connection: behind a transaction pooler, set
`POSTGRES_URL_NON_POOLING` on the preview (the Supabase integration does).

## 2. Pair a computer

On a Mac with the app: **Settings → Data sources → This Mac → Use this Mac**. That's the pairing,
an owner's or admin's click with no code. **Stop using this Mac** there unpairs it, as
`pnpm bridge unpair` does, and forgets the passwords the app kept.

Anywhere else: Node 26 and a checkout of this repository, then `pnpm install`. Or, without a
checkout, build the one-file bundle here (`pnpm -F @repo/bridge bundle`) and copy
`apps/bridge/dist/dataembed-bridge.mjs` over: `node dataembed-bridge.mjs <command>` takes the same
commands as `pnpm bridge`.

```sh
pnpm bridge --url https://<preview>.vercel.app [--bypass <secret>]
```

It prints a code and opens the preview's **Settings → Data sources** (in the workspace you used
last, or `--workspace <slug>`). Sign in as an owner or admin, check that the page shows the same
code, and pair. The terminal then serves the workspace's local sources on this computer until
Ctrl-C. `pnpm bridge` again just serves.

Vercel's Deployment Protection answers the bridge's requests with its own 401 on a protected
preview. Either turn protection off for the preview, or make a **Protection Bypass for
Automation** secret (Project → Settings → Deployment Protection) and pass it as `--bypass`.

```sh
pnpm bridge status      # what is paired here, and the sources it serves, by host and port
pnpm bridge discover    # local ports 5432–5439, ~/.pgpass and pg_service.conf; never a password
pnpm bridge pair        # pair this computer with another workspace too
pnpm bridge unpair      # gives a pairing up; the server revokes it
```

The credential and the kept passwords are a 0600 file:
`~/Library/Application Support/dataembed/bridge.json` on macOS, `%APPDATA%\dataembed\bridge.json`
on Windows, `$XDG_CONFIG_HOME/dataembed/bridge.json` (`~/.config`) on Linux;
`DATAEMBED_BRIDGE_CONFIG` names another. A copy's cloud side must be a public address;
`DATAEMBED_BRIDGE_ALLOW_PRIVATE_HOSTS=true` lets a development machine copy from one on its own
network.

## 3. Connect a database it reaches

**Settings → Data sources → Connect** and paste the URL as that computer reaches it (a
`postgres://` URL, a `.env` line or a `psql` command). A local host (loopback, a private range,
`100.64.0.0/10`, `.local`, `.ts.net`, `.internal`, a bare name) picks **On a computer** by itself,
and the computer when the workspace has one. The password is optional: one typed goes to that
computer to keep. Encryption defaults to **Off** for a local host, unless the URL asks for it:
choose **Verify** if the server has a certificate for that name (the bridge checks it, against the
source's CA).

For example, a tunnel's local port (`ssh -L 6543:db:5432 host`, or `sdm connect` with its port)
is `postgres://app@localhost:6543/crm`; a Tailscale machine is `postgres://app@db.tailnet.ts.net/crm`.

## 4. What to check

- The grid, a record, the SQL console, a table copy, the copilot and an agent over MCP all read
  and write through it; the bridge prints each tunnel it opens and closes, with the database and
  host it reached, and each copy.
- Two sources at two URLs on one computer both work, through one bridge.
- A database that wants a password the computer lacks: its reads say so, with **Enter the
  password** (agents get `PRECONDITION_FAILED` and `data_sources_set_password`). Once given, it
  is in the CLI's file or the Mac app's, and in no table of ours.
- Stop it (Ctrl-C, or quit the Mac app): the source's page says "<source> is on <computer>, which
  is offline", and reads and writes fail at once with that sentence; an automation on it waits,
  its changes queued. Run it again: they work, after a page refocus or **Test again**.
- A bridge from before this protocol (an installed Mac app or CLI not yet updated) gets a 426
  saying to update it, and shows as **Needs an update**.
- **Revoke** in Settings: the bridge's next request is refused, and it stops with a message.

## What a query costs

The server sends a transaction's `begin` and first batch of statements in one post, and the
bridge answers once it ran them, so a read costs one round trip between the bridge's computer and
Vercel, plus a few statements on our database (a few ms in one region), plus the database's own
time. A write adds one for its COMMIT; the console's first query adds one for its columns' type
names.

Measured on one machine with a production build (`next start`) and the CLI bridge, so the
internet's share is zero: a 50-row records page 91–144 ms (about 110 typical), and a SQL console
query 106–134 ms. With the byte relay it replaced, the same page took 160–240 ms warm (560 ms
cold) and the console query 270 ms: about 8 round trips a page. From a laptop 40 ms from Vercel,
add about 40 ms per round trip: roughly 0.15 s for a page, against 0.5 s before. The bridge
keeps its connections to the database a minute between transactions, so a new one is rarely on
the path.
