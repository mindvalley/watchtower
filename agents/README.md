# Agents

The scanners measure. Agents act: each one looks for one kind of problem in a codebase and proposes the change that
fixes it. They read code the same way the scanners do — a copy or a shallow clone, never run — and they write run
folders, not scores.

| Agent | Looks for | Changes |
|---|---|---|
| [**Oracle**](oracle/) | places that will break when someone changes one side of an unwritten agreement | proposes a guard: a test that fails on a one-sided change, or a single source of truth |

Agents are defined by what they look for, not by being proactive — every agent here is. A new agent that predicts
breaks from another signal extends Oracle; one that prevents problems another way gets its own row.

## Running one

Agents read the same `watchtower.config.json` as the scanners. Add an `agents` section:

```jsonc
{
  "agents": {
    "oracle": {
      "provider": "anthropic",
      "model": "claude-sonnet-5-5",
      "key_env": "ANTHROPIC_API_KEY",      // the variable to read — never the key itself
      "systems": ["web"]
    }
  },
  "systems": {
    "web": { "path": "code/web", "stack": "ts" }
  }
}
```

With `"provider": "anthropic"`, put the key in a gitignored `.env` beside the config (or export it). With
`"provider": "vertex"` there is no key: set `ANTHROPIC_VERTEX_PROJECT_ID` and log in to Google
(`gcloud auth application-default login` locally; Workload Identity Federation in CI). Then:

```sh
node agents/oracle/run.js --system web
```

The run lands in `runs/oracle/web/<YYYY-MM-DD-HHMM>/` (`WATCHTOWER_RUNS` to move it).

- **Any provider, any model.** The provider and model are your choice; agents talk to an interface in
  `_shared/providers/`, and each provider is an adapter. Quality was measured on one model; a cheaper one may find less
  or invent more, and every run records which model made it.
- **Credentials never in the config.** As with the scanners, a key in a committed file stops the run.
- **Spending cap** (`max_cost_usd`) is off by default. When set it counts at Anthropic API list prices whatever the
  provider, so on Vertex it is an estimate, not your bill.
- **Refusals fail loudly.** If the model declines a step, that step fails and the run says so; nothing is reported as
  clean. An automatic retry on a fallback model exists for the Anthropic provider (`"fallbacks": true`), off by default.
- **Settings, later ones winning:** the agent's `agent.json` → `agents.<name>` in the config → `systems.<s>.agents.<name>`.
- **Exit codes:** 0 complete, 1 failed (in part), 2 incomplete (stopped at the spending cap). The run folder is written
  in every case.

## Running it in CI

The same action that runs the scanner carries the agents, bundled: `dist/oracle.js` runs Oracle and
`dist/oracle-publish.js` sends a run's summary to a dashboard. Put the workflow in the private repository that holds
your `watchtower.config.json`, beside the scan.

Run folders hold findings that can describe security weaknesses, so keep them in that private repository, never in the
repositories being audited. Each run reads the latest earlier folder for its system from `WATCHTOWER_RUNS` to say what
is new, still open, fixed, guarded or broke, so restore earlier runs before running and save the new folder afterwards.
One way, which avoids pushing to a protected default branch, is a dedicated branch:

```yaml
name: Oracle
on:
  schedule: [{ cron: "17 6 * * 1" }]   # weekly; after the scan, so both describe the same week
  workflow_dispatch:

permissions:
  contents: write    # to push run folders to the runs branch
  id-token: write    # Workload Identity Federation for Vertex; omit with an API key

jobs:
  oracle:
    runs-on: ubuntu-latest
    timeout-minutes: 75
    strategy:
      fail-fast: false
      matrix:
        system: [web]               # the systems in your config's agents.oracle.systems
    steps:
      - uses: actions/checkout@v6

      - name: Earlier runs
        run: |
          if git ls-remote --exit-code --heads origin oracle-runs > /dev/null; then
            git fetch -q --depth 1 origin oracle-runs && git worktree add -q --detach runs FETCH_HEAD
          else
            mkdir -p runs
          fi

      - uses: mindvalley/watchtower@v2
        id: engine

      # Vertex: keyless. With "provider": "anthropic", set ANTHROPIC_API_KEY from a secret instead.
      - uses: google-github-actions/auth@v3
        with:
          workload_identity_provider: ${{ secrets.WIF_PROVIDER }}
          service_account: ${{ secrets.WIF_SERVICE_ACCOUNT }}

      - name: Run Oracle
        env:
          GH_TOKEN: ${{ secrets.TARGETS_READ_TOKEN }}   # needed for systems that declare a repo
          ANTHROPIC_VERTEX_PROJECT_ID: your-gcp-project
          WATCHTOWER_RUNS: runs
        run: node "${{ steps.engine.outputs.engine-path }}/dist/oracle.js" --system "${{ matrix.system }}"

      # Then, if: always(): commit the new folder under runs/oracle/<system>/ to the oracle-runs branch.
      # With several systems, upload each folder as an artifact and commit them in one later job,
      # so parallel jobs do not race each other's pushes.
```

To show runs on a dashboard, add a job after that one which runs, for each new run folder:

```sh
node "$ENGINE/dist/oracle-publish.js" --system <name> --run-dir <run folder>
```

with `WATCHTOWER_URL` (the dashboard), `INGEST_TOKEN` (this workflow's GitHub OIDC token for the dashboard's audience),
`IAP_ID_TOKEN` (the token for the perimeter in front of the board) and `ORACLE_RUN_URL_BASE` (where run folders can be
browsed, e.g. `https://github.com/<org>/<repo>/tree/oracle-runs/oracle`). Only counts and that link are sent; see
[`POST /ingest/agent-run`](../dashboard/README.md#settings). The system must already be on the board from a scan.

A Sonnet run costs roughly $20 for a ~3,000-file repository at list prices; set `max_cost_usd` to cap it.

## Not built yet

Oracle describes the fix for each finding in its report, but does not yet write it as a patch or open a pull request (step 6 and the PR
half of step 8 in [its design](oracle/DESIGN.md#build-order)). `pull_requests` in `agent.json` is reserved for that and
read by nothing today.

## Layout

```
agents/
  README.md        this table
  _shared/         config, provider layer, read-only tree tools, agent loop, spending cap, run folders
  oracle/          agent.json, prompts/, run.js, the pipeline, DESIGN.md
```

**Prompts are part of the measurement.** As with `scanner-pins.json`: change a prompt and you have changed what the agent
finds. Bump `prompt_version` in `agent.json`, and re-run before comparing runs across the change.
