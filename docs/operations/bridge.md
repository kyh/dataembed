# Testing a bridge against a preview

How to try a data-source bridge from another computer, one that reaches Postgres through
StrongDM (`sdm`) or Tailscale, against a Vercel preview deployment. The design is in
[decisions.md](../internals/decisions.md) ("A bridge relays bytes, not queries") and
[overview.md](../internals/overview.md#data-sources).

## 1. The preview's database first

The bridge adds to the schema, and the preview's code reads it, so the schema goes first. Every
statement only adds: the `bridge` and `bridge_frame` tables, `data_source.bridge_id` with its
index and foreign key, the `bridge_frame_direction` and `bridge_frame_kind` enums, and the value
`bridge_offline` on `connection_error_kind`.

```sh
pnpm db:push-remote --dry-run   # lists exactly that
pnpm db:push-remote
```

`pnpm db:push-remote` reads `.env.production.local`; point it at the database the preview uses
if that isn't production's.

Optional: `bridge_frame` holds only bytes in transit, so it can skip the WAL. drizzle-kit can't
declare UNLOGGED, but leaves the setting alone once made:

```sql
ALTER TABLE bridge_frame SET UNLOGGED;
```

The relay's LISTEN needs a direct connection: behind a transaction pooler, set
`POSTGRES_URL_NON_POOLING` on the preview (the Supabase integration does).

## 2. Pair from the preview

1. Open the preview, sign in as an owner or admin, then **Settings → Data sources → Pair a
   bridge**: a name for the computer and the database's host and port **as that computer
   reaches them** (step 3 says what they are). They can't be changed afterwards: pair another.
2. The dialog shows a code and the command. The code works once, for 15 minutes.

Vercel's Deployment Protection answers the bridge's requests with its own 401 on a protected
preview. Either turn protection off for the preview, or make a **Protection Bypass for
Automation** secret (Project → Settings → Deployment Protection) and pass it as `--bypass`.

## 3. On the other computer

Node 24 and a checkout of this repository, then `pnpm install`. Or, without a checkout, build the
one-file bundle here (`pnpm -F @repo/bridge bundle`) and copy
`apps/bridge/dist/dataembed-bridge.mjs` over: `node dataembed-bridge.mjs <command>` takes the
same commands as `pnpm bridge`.

```sh
pnpm bridge discover                      # what this computer reaches, never passwords
pnpm bridge pair ABCD-EFGH --url https://<preview>.vercel.app [--bypass <secret>]
pnpm bridge run                           # relays until Ctrl-C, one line per connection
pnpm bridge status                        # what is paired here, and what the server says
pnpm bridge unpair                        # gives the pairing up; the server revokes it
```

The credential is a 0600 file: `~/Library/Application Support/dataembed/bridge.json` on macOS,
`%APPDATA%\dataembed\bridge.json` on Windows, `$XDG_CONFIG_HOME/dataembed/bridge.json`
(`~/.config`) on Linux; `DATAEMBED_BRIDGE_CONFIG` names another. It isn't in the OS keychain: no
dependency-free way reads one back on all three systems.

### With StrongDM

1. `sdm login`, then `sdm status`: each Postgres datasource has a local port. `sdm connect <name>`
   if it says not connected. `pnpm bridge discover` lists them with their ports.
2. Pair with host `localhost` and that port.
3. In the connection form: **Through a bridge**, the bridge, the database sdm's datasource is
   for, and a user and password (sdm usually signs in to the database with the datasource's own
   credentials, so what you type may be ignored; Test connection says), and **Encryption: Off**:
   sdm's listener speaks no TLS, and the hop past it is sdm's own encrypted tunnel.

`discover` reads `sdm status`'s table by its header, written from StrongDM's docs without a
sample of its output: if it lists nothing while `sdm status` shows datasources, send the owner
of this code that output.

### With Tailscale

Nothing special: the computer routes `100.64.0.0/10` and MagicDNS names itself. Pair with the
database's Tailscale address (`100.x.y.z`) or MagicDNS name and its port. Use **Encryption:
Verify** if the server has a certificate for that name, else **Off** (WireGuard encrypts the
hop). The bridge refuses only link-local (a cloud machine's metadata service), multicast,
broadcast, unspecified and reserved addresses, checked for every address a name resolves to.

## 4. What to check

- The grid, a record, the SQL console, the copilot and an agent over MCP all read and write
  through it; the bridge prints each connection it opens and closes.
- Stop it (Ctrl-C): the source's page says "<name>'s bridge is offline", and reads and writes
  fail at once with that sentence (agents get it as `PRECONDITION_FAILED`). `run` again: they
  work, after a page refocus or **Test again**.
- **Revoke** in Settings: the bridge's next request is refused, and it stops with a message.

## What a query costs

Every Postgres round trip crosses the relay: the server's write is a row and a NOTIFY on our
database, the poll streaming to the bridge takes it, the bridge writes it to the database and
posts the answer, which is a row and a NOTIFY again. So a round trip costs one round trip between
the bridge's computer and Vercel, plus about four statements on our database (a few ms in one
region), plus the database's own time.

Measured on one machine with a production build (`next start`), so the internet's share is zero
and what's left is the relay's own floor: a 50-row records page 160–240 ms on a warm connection
(560 ms for the first, which opens one), and a SQL console query, which opens a connection each
time, 270 ms. A records page is about 8 round trips (a transaction's settings, the page, its
count, commit), each 20–30 ms of relay here; a new connection 5 to 7 more (TLS adds 2). From a
laptop 40 ms from Vercel, add about 40 ms per round trip: roughly 0.5 s for a page on a warm
connection and 0.9 s on a cold one. Connections stay open a minute between queries.
