# Local setup

**The local configuration: everything on one machine.** You install the
scanners, run them against a folder or a cloned repo, and get scores. Optionally
run the board beside them and load the scores in. Nothing publishes anywhere and
no credentials are needed. This is the default.

For scans that run themselves in CI and post to a board somebody hosts, see
[Two ways to run it](../README.md#two-ways-to-run-it) in the README instead.

Clone to a board with numbers on it, on one machine.

**This covers the default setup: TypeScript, JavaScript and Python codebases.**
Those need only the five scanners in step 1, and all seven criteria are measured.

**Elixir and Ruby need one more thing each** — Elixir with `mix` for Credo, Ruby
with `rubocop` — because those are the linters that measure complexity on that
source, and Elixir also parses its own API declarations. Install the toolchain,
declare the stack, and the rest of this guide is unchanged. In CI you do not
install anything: the action reads your configuration and brings the toolchain
for whatever language it declares. See [Toolchains](../README.md#toolchains-are-installed-from-what-you-declare).

## What you need

- **Node 24 or newer.**
- **Docker**, for the database. Only if you want the board — the scanner writes
  JSON without it.
- **Five command-line scanners**, installed in step 1. Three of the seven scans
  need them, and you need all seven scans to get a score, so you need all five.

## 1. Install the scanners

Their versions are part of the measurement: change one and you have changed the
ruler. These are the pinned versions, the same ones the GitHub action installs.

Three come from Python. A virtual environment is the route that works
everywhere and needs no administrator rights:

```sh
python3 -m venv ~/.watchtower-tools
~/.watchtower-tools/bin/pip install "semgrep==1.78.0" "lizard==1.23.0" "graphifyy==0.9.28"
export PATH="$HOME/.watchtower-tools/bin:$PATH"   # add to your shell profile
```

`pipx install "semgrep==1.78.0"` and so on is tidier if you already have pipx —
CI runners do. **`pip install --user` does not work**: Homebrew and Debian mark
their Python as externally managed, and pip refuses (PEP 668).

Two are single binaries — release tarballs, or your package manager if it can
pin the version:

```sh
# gitleaks 8.18.4, trivy 0.72.0. Then check what you actually got:
gitleaks version && trivy --version
```

Two more, only if you are scanning that language: **Elixir** with `mix` for a
system declaring `"stack": "elixir"`, and **Ruby** with `rubocop` for `"ruby"`.
Neither is needed otherwise. `jscpd` is fetched on demand and needs no install,
but it does need network during the scan.

## 2. Say what to scan

One file, `watchtower.config.json`, beside where you will run:

```json
{
  "systems": {
    "demo": { "path": "demo", "stack": "ts" }
  }
}
```

A system declares **`repo`** to clone from GitHub, or **`path`** for a folder on
this machine. Exactly one; both is refused.

**`path` is resolved against the config file, not against where you run the
command.** An absolute path avoids the question.

`stack` must be one of **`elixir`, `ruby`, `ts`, `js`, `python`**. It is the
language of the backend, and it decides which observability and API readers run.
`ts`, `js` and `python` need nothing beyond step 1; `elixir` and `ruby` need
their own toolchain, as above.

## 3. Scan

Seven scans, one criterion each. Run them from the repository root:

```sh
export SYSTEM=demo
export WATCHTOWER_CONFIG=watchtower.config.json
export WATCHTOWER_REPORTS=reports

node scripts/benchmark/scan-security.js          # secrets, dependency CVEs, static analysis
node scripts/benchmark/scan-simplicity.js        # complexity and duplication
node scripts/benchmark/scan-observability.js     # logging, tracing, error tracking
node scripts/benchmark/scan-deployment.js        # progressive delivery, rollback
node scripts/benchmark/scan-documented-apis.js   # API description coverage
node scripts/benchmark/scan-test-coverage.js     # test breadth and CI enforcement
node scripts/benchmark/scan-boundaries.js        # module graph and change coupling
```

Nothing is compiled or executed. Every scanner reads source.

**Which need an outside tool**, measured rather than assumed:

| Scan | Needs |
|---|---|
| test coverage, observability, deployment, documented APIs | nothing but Node |
| boundaries | graphify |
| simplicity | lizard, and jscpd over the network |
| security | gitleaks, trivy, semgrep |

## 4. Turn the reports into scores

```sh
WATCHTOWER_DATA=data node scripts/benchmark/assemble-scores.js
```

**This refuses to run if any report is missing**, and that is deliberate: a scan
that died writes nothing, and nothing reads as no findings, which is
indistinguishable from a clean result. If it stops here, a scan failed earlier —
go back and read its output rather than deleting the criterion.

You now have `data/benchmark.json` and a findings file per system. That is the
whole scanner. Stop here if you only wanted the numbers.

## 5. Put them on the board

```sh
cd dashboard
npm ci

# A database. The compose file is an example — bring your own if you have one.
WATCHTOWER_DB_PORT=5432 docker compose -f docker-compose.example.yml up -d
export DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/postgres"

npm run migrate
npm run load -- ../data
npm start
```

Open <http://localhost:3000>.

`npm run load` is the same code path a published scan takes, minus the
authentication. A directory goes in whole or not at all.

## Want to see the board before you scan anything?

```sh
cd dashboard && npm ci
docker compose -f docker-compose.example.yml up -d
export DATABASE_URL="postgres://postgres:postgres@127.0.0.1:5432/postgres"
npm run migrate:mock && npm start
```

Mock data is flagged as invented, and the board says so — a board that mixes
real and illustrative numbers is worse than either.

## Running it in CI instead

The scanner is a composite action, so the code and the pinned scanner versions
arrive as one unit and every organisation using the same tag measures with the
same ruler:

```yaml
- uses: mindvalley/watchtower@v2
  id: engine
- run: node "${{ steps.engine.outputs.engine-path }}/dist/scan-security.js"
  env:
    SYSTEM: my-service
    WATCHTOWER_CONFIG: watchtower.config.json
    WATCHTOWER_REPORTS: reports
```

The action installs the scanners for you, and installs a language toolchain only
when your configuration declares that language.

## Where to go next

- [`README.md`](../README.md) — what each criterion measures and how it is scored.
- [`dashboard/README.md`](../dashboard/README.md) — the board on its own: settings, splitting it across hosts, adding a page.
- [`guides/allowances.md`](allowances.md) — marking a finding as judged and acceptable.
- [`agents/README.md`](../agents/README.md) — running Oracle on the same config, locally or in CI.
