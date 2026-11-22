# Testing a bridge against a preview

How to try a local source, a database only one computer reaches (through StrongDM (`sdm`),
Tailscale, or on `localhost`), against a Vercel preview deployment. The design is in
[decisions.md](../internals/decisions.md) ("The agent runs online; a local source's statements
run on its computer" and "A bridge runs statements, not bytes") and
[overview.md](../internals/overview.md#data-sources).

The database's password goes on the bridge's computer, never on the server: the CLI's
`pnpm bridge password` (or a `~/.pgpass` line there), or the Mac app's **Save a password**, which
keeps it in the Keychain. The data source form asks no password for a local source.

## 1. The preview's database first

The bridge adds to the schema, and the preview's code reads it, so the schema goes first. Every
statement only adds: the `bridge` and `bridge_frame` tables, `data_source.bridge_id` with its
index and foreign key, `bridge.outdated_at`, `table_copy.progress_at` and `table_copy.on_bridge`,
the `bridge_frame_direction` and `bridge_frame_kind` enums, and the value `bridge_offline` on
`connection_error_kind`.

```sh
pnpm db:push-remote --dry-run   # lists exactly that
pnpm db:push-remote
```

`pnpm db:push-remote` reads `.env.production.local`; point it at the database the preview uses
if that isn't production's.

Optional: `bridge_frame` holds only messages in transit, so it can skip the WAL. drizzle-kit
can't declare UNLOGGED, but leaves the setting alone once made:

```sql
ALTER TABLE bridge_frame SET UNLOGGED;
```

The relay's LISTEN needs a direct connection: behind a transaction pooler, set
`POSTGRES_URL_NON_POOLING` on the preview (the Supabase integration does).

## 2. Pair from the preview

On a Mac with the app: **Settings → Data sources → This Mac → Use this Mac**, pick a database it
found, and that's the pairing (an owner's or admin's click, no code). Then **Save a password**.

Anywhere else:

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
pnpm bridge password --user app --database crm   # asks the password, kept here alone
pnpm bridge run                           # runs the server's statements until Ctrl-C
pnpm bridge status                        # what is paired here, and what the server says
pnpm bridge unpair                        # gives the pairing up; the server revokes it
```

The credential and the passwords are a 0600 file: `~/Library/Application Support/dataembed/bridge.json`
on macOS, `%APPDATA%\dataembed\bridge.json` on Windows, `$XDG_CONFIG_HOME/dataembed/bridge.json`
(`~/.config`) on Linux; `DATAEMBED_BRIDGE_CONFIG` names another. A password not saved there is
read from `~/.pgpass` (`PGPASSFILE`). `password` reads one line from stdin when it isn't a
terminal. A copy's cloud side must be a public address; `DATAEMBED_BRIDGE_ALLOW_PRIVATE_HOSTS=true`
lets a development machine copy from one on its own network.

### With StrongDM

1. `sdm login`, then `sdm status`: each Postgres datasource has a local port. `sdm connect <name>`
   if it says not connected. `pnpm bridge discover` lists them with their ports.
2. Pair with host `localhost` and that port.
3. `pnpm bridge password` for the datasource's database and user (sdm usually signs in to the
   database with the datasource's own credentials, so what you save may be ignored; Test
   connection says). In the connection form: **On a computer**, the bridge, the database sdm's
   datasource is for, the user, and **Encryption: Off**: sdm's listener speaks no TLS, and the hop
   past it is sdm's own encrypted tunnel.

`discover` reads `sdm status`'s table by its header, written from StrongDM's docs without a
sample of its output: if it lists nothing while `sdm status` shows datasources, send the owner
of this code that output.

### With Tailscale

Nothing special: the computer routes `100.64.0.0/10` and MagicDNS names itself. Pair with the
database's Tailscale address (`100.x.y.z`) or MagicDNS name and its port. Use **Encryption:
Verify** if the server has a certificate for that name (the bridge checks it, against the
source's CA), else **Off** (WireGuard encrypts the hop). The bridge refuses only link-local (a
cloud machine's metadata service), multicast, broadcast, unspecified and reserved addresses,
checked for every address a name resolves to.

## 4. What to check

- The grid, a record, the SQL console, a table copy, the copilot and an agent over MCP all read
  and write through it; the bridge prints each tunnel it opens and closes, and each copy.
- Stop it (Ctrl-C, or quit the Mac app): the source's page says "<source> is on <computer>, which
  is offline", and reads and writes fail at once with that sentence (agents get it as
  `PRECONDITION_FAILED`); an automation on it waits, its changes queued. `run` again: they work,
  after a page refocus or **Test again**.
- A bridge from before this protocol (an installed Mac app or CLI not yet updated) gets a 426
  saying to update it, and shows as **Needs an update**: the old CLI prints the message as it
  retries, the old Mac app shows "the server answered 426".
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
