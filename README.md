# Watchtower

Watchtower ensures **agent compatibility**: how well a codebase supports AI
agents working in it. It has three parts:

- **Scanner** — scores a repository out of 100 on seven criteria.
- **Agents** — [`agents/`](agents/) take preventative action and keep a
  codebase up to its compatibility standards, rather than waiting for a score
  to drop. The first is [Oracle](agents/oracle/), which finds what will break
  when someone changes one side of an unwritten agreement.
- **Dashboard** — [`dashboard/`](dashboard/) gives an overview of agent
  compatibility health across all your systems, puts the highest impact
  remedial actions first, and lets you drill down into any system, criterion or
  finding.

Every part is **headless** and runs independently of the others. Nothing here
compiles, installs or runs the code it looks at: the scanner and agents read
source, manifests, configuration and git history, from a shallow clone or a copy
of a local folder, and write files; the dashboard only stores and shows what
they send it.

## What the scanner measures

Seven criteria, each scored out of 5 and coloured red / amber / green:

| # | Criterion | Measured by |
|---|---|---|
| 1 | Clear Domain Boundaries | tree-sitter code graph (cycles, fan-out) + change coupling from git history |
| 2 | Documented APIs | description coverage over OpenAPI, GraphQL SDL, and in-code API declarations |
| 4 | Observable State | logging, tracing and error-tracking, scored declared → configured → exercised |
| 6 | Test Coverage | test-to-source breadth + whether CI enforces a coverage floor |
| 7 | Deployment Safety | DORA capabilities visible in the repo: progressive delivery, rollback, pipeline safety, independent deployability |
| 8 | Codebase Simplicity | cyclomatic complexity density + whether a complexity gate is enforced, and duplication |
| 9 | Security Posture | secrets, dependency CVEs, static analysis — each triaged before it is scored |

Numbering is not contiguous: two criteria from the original spec were removed.

## Scoring principles

- **Convention-anchored.** A criterion is scored only against a published
  standard or tool default — McCabe ≤ 10, DORA, Google's coverage tiers. Where
  this benchmark chose a convention of its own, it says so.
- **Never falsely green.** A scanner that cannot run fails the scan; it does not
  report a clean subject. A measurement that cannot be trusted is withheld and
  labelled, not estimated.
- **Language-agnostic first.** Language is never a scoring input, only a lookup
  for which files are manifests, source or tests.
- **One number for the system.** The composite is the criteria's mean rescaled
  to 100: red 0–40, amber 41–70, green 71–100. A Critical finding multiplies it
  by 0.4, so a capped system can reach at most 40, still red, while staying
  ordered against other capped systems. The colour comes from the number and
  nothing else.

## Two ways to run it

**Local — everything on one machine.** Install the scanners, point a config at
a folder or a repo, run the seven scans, get scores as JSON. Optionally load
them into a board running beside them. Nothing publishes and nothing needs a
credential. Start here: [guides/local-setup.md](guides/local-setup.md).

**Remote — in CI.** A repository you control holds a `watchtower.config.json`
and workflows that use the action. The action installs the pinned scanners
itself. Scores are kept as build artifacts and, if the config declares
`"publish": "ingest"`, posted to a dashboard somebody hosts. Agents run from a
second workflow in the same repository; see
[agents/README.md](agents/README.md#running-it-in-ci).

```
  a repository you control
  ┌──────────────────────────────┐
  │ watchtower.config.json       │  which systems, and where each one lives
  │ .github/workflows/scan.yaml  │  uses: mindvalley/watchtower@v2
  │ .github/workflows/oracle.yaml│  (optional) the same action, runs Oracle
  └──────────────┬───────────────┘
                 │
                 ▼
         build artifacts            always
                 │
                 │  only if the config says "publish": "ingest"
                 ▼
   POST /ingest, /ingest/agent-run ──▶ a dashboard you host ──▶ one board
```

One dashboard takes results from any number of these repositories, across
organisations; each scans only the systems its own config names. `/ingest` stays
off (503) until the dashboard's allowlist and token audience are set, so a team
can adopt the scanner before anyone hosts a board. Hosting:
[dashboard/README.md](dashboard/README.md#run-it-split-up).

## Using the action

The action ships the code and the scanner versions it is calibrated against as
one unit, so every caller on the same tag measures with the same ruler.

```yaml
- uses: mindvalley/watchtower@v2
  id: engine
  with:
    config: watchtower.config.json

- run: node "${{ steps.engine.outputs.engine-path }}/dist/scan-security.js"
  env:
    SYSTEM: my-service
    GH_TOKEN: ${{ steps.token.outputs.token }}
    WATCHTOWER_CONFIG: watchtower.config.json
    WATCHTOWER_REPORTS: reports
```

### Toolchains are installed from what you declare

Most scanners are language-agnostic. Elixir + OTP (Credo, and the C2 reader's
AST helpers) is installed only when a system declares `"stack": "elixir"`; Ruby
(Rubocop) only for `"stack": "ruby"`. If the config cannot be read, or a system
declares no stack, everything is installed. Complexity is measured in every
language a repository materially contains, so a `ts` repo with real Ruby in it
fails the scan and says so; `install-ruby: true` or `install-elixir: true`
forces the toolchain in.

### Where the engine reads and writes

| Variable | Holds | Default |
|---|---|---|
| `WATCHTOWER_CONFIG` | the systems to scan and where each lives | `watchtower.config.json` |
| `WATCHTOWER_REPORTS` | raw scanner output | `reports` |
| `WATCHTOWER_DATA` | assembled scores | `data` |
| `WATCHTOWER_ALLOWANCES` | findings judged acceptable ([guide](guides/allowances.md)) | `watchtower.allowances.json` |

A missing, malformed or empty system list stops the run, because a scan of
nothing reads exactly like a clean result. Credentials in the config are
refused; it is the file that gets committed.

### What a system points at

Each system declares `repo` **or** `path`, never both:

```jsonc
{
  "systems": {
    "billing": { "repo": "org/billing", "stack": "elixir", "owners": ["U0123ABCD"] },  // clone from GitHub
    "web":     { "path": "code/web",    "stack": "ts" }                                // a folder here
  }
}
```

A relative `path` resolves against the config's directory. `GH_TOKEN` is needed
only for a `repo`. A local folder is **copied before it is read**: what travels
is what git carries (tracked files plus unignored untracked ones, uncommitted
edits included), and the copy is removed afterwards. Change coupling reads the
commit log from the source folder, read-only; a folder that is not a git
repository still scans, with change coupling reported as unmeasured.

`owners` (Slack member or group ids) are tagged when the dashboard alerts on a
drop into red; see [Red-status alerts](dashboard/README.md#red-status-alerts).

### Where the results go

With no `publish` in the config, results are written to `WATCHTOWER_DATA` —
`benchmark.json` and one `findings-<system>.json` per system — and posted
nowhere. To see them on a board:

```sh
cd dashboard && npm run load -- path/to/data --config path/to/watchtower.config.json
```

With `"publish": "ingest"`, each system's scores are posted to the dashboard's
`/ingest`.

## Development

```bash
npm install
npm test
```

Needs Node 24 or newer. The suite runs offline. Some tests exercise Elixir AST
helpers and are skipped when Elixir is absent.

What anyone runs is `dist/`, built by `npm run build` and committed. The
Anthropic SDKs Oracle uses are bundled into `dist/oracle.js`, so the action
installs no packages at run time. To rebuild as you edit:

```bash
watchexec --watch scripts/benchmark --watch agents --exts js,json,exs -- npm run build
```

The sources under `scripts/benchmark/` and `agents/` also run directly.

## Status

In production at Mindvalley: the scanner across three organisations, Oracle
weekly on five systems.

- In Claude Code, `/setup` walks through [local setup](guides/local-setup.md)
  and the `agent-compatibility` skill runs a scan on its own.
- Oracle does not open pull requests yet (step 6 in its
  [design](agents/oracle/DESIGN.md#build-order)).
- Elixir is installed only when a system declares it; two AST helpers still need
  it then.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
