# Watchtower dashboard

The board. It shows a fleet of systems scored for agent compatibility, where
each score came from, whether it is moving, and what the fleet's agents (Oracle,
so far) found and what became of it.

Scanning and agents are separate things — they run wherever your builds run and
post their results here. This is only the part that stores and shows them.

There is no build step. `server.js` serves `public/` as static files and adds a
few routes; the pages are plain HTML with plain script tags.

## Run it on one machine

Needs Node 24 or newer, and Docker for the database.

```sh
docker compose -f docker-compose.example.yml up -d
npm install
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres
npm run migrate
npm start
```

`http://localhost:8080` — an empty board, because you have not scanned anything
yet.

Already using 5432? Pick another port and use it in both places:

```sh
export WATCHTOWER_DB_PORT=5433
docker compose -f docker-compose.example.yml up -d
export DATABASE_URL=postgresql://postgres:postgres@localhost:5433/postgres
```

To see what a populated board looks like:

```sh
npm run migrate:mock
```

That loads three invented systems and four weeks of invented history, and the
board says so across the top. It refuses to run against a database that already
holds systems, because mock scores sitting beside real ones are
indistinguishable from measurements.

## Loading a scan you ran yourself

A scan whose configuration names no publishing destination writes its results
out as files and posts nowhere — the right behaviour on a laptop, and what you
get by default. `npm run load` is the other end of that:

```sh
npm run load -- path/to/data
npm run load -- path/to/data --config path/to/watchtower.config.json
```

The directory is the one the scan wrote: `benchmark.json`, and a
`findings-<system>.json` beside it for each system.

`--config` is optional and points at the watchtower configuration, so the board
can record each system's repository and stack. Without it those are blank —
`POST /ingest` takes them from its allowlist, and there is no allowlist when you
are standing at the machine.

`--system <key>` loads a subset and can be repeated. `--dry-run` validates and
prints what would be written.

**This is not a second way into the database.** It builds the payload `/ingest`
receives, runs it through the same validation and the same transform, and calls
the same write — everything except the authentication. A loaded board and a
published board are the same board; otherwise moving a system from one to the
other would change its numbers for reasons unrelated to its code.

Two consequences worth knowing. A directory goes in whole or not at all: if any
system in it would be refused, nothing is written, because eight loaded and
three not is a state you cannot see from the board. And running it twice is
safe — each system is fully replaced, exactly as a publish replaces it, while
`scan_history` gains one entry per run, which is what lets the board show
movement.

## Run it split up

Same thing without the container: bring a Postgres, point `DATABASE_URL` at it,
run the migrations, and run the web server behind whatever hosts it. Scans
happen elsewhere and post their results in.

The service applies pending migrations before it listens. That is deliberate —
a managed database is often reachable only from the running service, so there
is nowhere else to run them from. If your host gives you a release step, set
`WATCHTOWER_MIGRATE_ON_BOOT=false` and run `npm run migrate` there instead.

## Settings

All optional, all read from the environment. Every JSON one accepts either the
document inline or a path to a file, because a secret manager hands you a
string and a mounted volume hands you a file.

| | |
|---|---|
| `DATABASE_URL` | Postgres connection string. Required. |
| `PORT` | Default 8080. |
| `WATCHTOWER_INGEST_AUDIENCE` | The OIDC audience your scanners send. |
| `WATCHTOWER_INGEST_ALLOWLIST` | Which repository may publish which systems. |
| `WATCHTOWER_DISPLAY_NAMES` | Display casing for organisations and systems. |
| `WATCHTOWER_HISTORY_START` | Ignore readings before this date. Empty shows everything. |
| `WATCHTOWER_MIGRATE_ON_BOOT` | `false` to apply migrations yourself. |
| `WATCHTOWER_SLACK_WEBHOOK_URL` | A Slack incoming webhook or workflow webhook (see [Red-status alerts](#red-status-alerts)). When set, a publish that moves a system into or out of red posts there, tagging the system's owners. Keep it secret. |
| `WATCHTOWER_ALERT_DEFAULT_OWNER` | A Slack member id (`U…`) tagged when a workflow alert's system lists no person among its owners. Only used with a workflow webhook. |
| `WATCHTOWER_PUBLIC_URL` | The board's address, so an alert can link to the system's page. |

**`POST /ingest` is off until both `WATCHTOWER_INGEST_AUDIENCE` and
`WATCHTOWER_INGEST_ALLOWLIST` are set.** It returns 503 saying which one is
missing. An installation nobody has told who may write to it should not be
accepting authenticated writes, and a half-configured one should say so rather
than reject every publish with a 401 that names no cause.

The allowlist maps a publishing repository to the systems it may write:

```json
{
  "your-org/watchtower": [
    { "system_key": "alpha", "repo": "your-org/alpha", "stack": "elixir", "sast_tool": "semgrep" }
  ]
}
```

A caller can never write outside its own set. Identity — repo, stack, tool — is
taken from the entry here and never from the request body.

**`POST /ingest/agent-run`** takes one agent run's summary, under the same token
and allowlist. It is kept beside the scores, never in them: an agent run does
not change a system's score, and rows are added rather than replaced. It takes
**counts and a link only** — open, new, fixed, guarded, broke, cost and the like,
plus an `https://github.com/` link to the run folder — and refuses any field it
does not know, so a finding's text, which can describe a security weakness, can
never reach the board. A run for a system the board has never scored is refused
(409): publish a scan first.

Both routes authenticate the caller with the GitHub OIDC token in
`X-Benchmark-Ingest-Token`. If the board sits behind a perimeter such as Google
IAP, set `IAP_ID_TOKEN` for the publish scripts (`ingest-publish.js`,
`oracle-publish.js`) and they send it as `Authorization: Bearer`. Without a
perimeter, leave it unset; the dashboard itself never checks it.

Display names are casing only, and the board works without them:

```json
{
  "orgs":    { "your-org": "Your Org" },
  "systems": { "alpha": "Alpha", "bravo-api": "Bravo API" }
}
```

Without this file the pages title-case the keys.

## Red-status alerts

With `WATCHTOWER_SLACK_WEBHOOK_URL` set, a publish that moves a system into red
posts to Slack, and so does its recovery. A drop names its cause and the first
remedial action: the criterion with a critical finding when the score is capped,
otherwise the criterion that fell furthest since the last reading (or the
weakest, on a first reading).

A system's owners are tagged from `owners` in its entry in the scanner's
`watchtower.config.json` — Slack member ids (`U…`) or user-group ids (`S…`):

```json
"systems": {
  "billing": { "repo": "acme/billing", "stack": "ts", "owners": ["U0123ABCD", "S0456EFGH"] }
}
```

Owners travel with each publish, so the team that owns the config decides who
is tagged. A system with no owners still alerts, untagged.

The webhook can be a Slack app's incoming webhook (`…/services/…`), which gets
one formatted message, or a Slack workflow's webhook (`…/triggers/…`). A
workflow posts its variables as plain text, so the dashboard sends separate
values and the formatting lives in the workflow's message. Give the workflow's
trigger these variables:

| Variable | Type | Holds |
|---|---|---|
| `icon` | Text | 🔴 on a drop, 🟢 on a recovery |
| `system` | Text | the system's name |
| `summary` | Text | `dropped to red (63 → 38).` or `recovered from red (…).` |
| `cause` | Text | the cause line on a drop |
| `fix` | Text | the first remedial action |
| `owner` | Slack user ID | the first person in `owners` |
| `owner2` | Slack user ID | the second person in `owners`, or `owner` again when there is no second |
| `link` | Text | the system's page (set `WATCHTOWER_PUBLIC_URL`) |

Slack refuses a workflow post with any variable empty, and a user-ID variable
holds one person, not a group. So a workflow tags the first two people in
`owners`; a system without one tags `WATCHTOWER_ALERT_DEFAULT_OWNER`, and with
neither its alert is logged as an error instead of posted.

## Tests

```sh
npm test
```

Runs without a database, skipping the integration tests. With `DATABASE_URL`
set they run too, each in its own Postgres schema.

## Adding a system

Nothing here. Publish a scan for it and it appears — one page template serves
every system and the database decides which names exist.

## Adding a page

Drop an HTML file in `public/`. It is served at `/<name>` without the extension,
and at its full path by the static handler. Nothing to register.
