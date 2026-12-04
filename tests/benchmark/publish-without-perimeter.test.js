'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

// IAP_ID_TOKEN is for a perimeter in front of the board (Google IAP, say). The
// dashboard itself never reads it, so a board with no perimeter must be
// publishable without one: both publishers send it only when it is set.

const ROOT = path.join(__dirname, '..', '..');

// A board that records what it was sent and answers like /ingest does.
function fakeBoard(answer) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer(JSON.parse(body))));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` }));
  });
}

function run(script, args, env) {
  return new Promise((resolve) => {
    const clean = { ...process.env };
    delete clean.IAP_ID_TOKEN;
    const child = spawn(process.execPath, [path.join(ROOT, script), ...args], { env: { ...clean, ...env } });
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

function scoresFolder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-noiap-'));
  fs.writeFileSync(path.join(dir, 'watchtower.config.json'), JSON.stringify({
    publish: 'ingest', systems: { delta: { path: '.', stack: 'ts' } },
  }));
  fs.mkdirSync(path.join(dir, 'reports'));
  require(path.join(ROOT, 'scripts/benchmark/run-manifest')).writeManifest(path.join(dir, 'reports'), ['delta']);
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'benchmark.json'), JSON.stringify({
    last_updated: '2026-08-01',
    systems: { delta: { score: 4.4, colour: 'green', hard_capped: false, coverage: '1 of 7 assessed', assessed_at: '2026-08-03', criteria: { c8: { score: 5.0 } } } },
  }));
  return {
    WATCHTOWER_CONFIG: path.join(dir, 'watchtower.config.json'),
    WATCHTOWER_REPORTS: path.join(dir, 'reports'),
    WATCHTOWER_DATA: path.join(dir, 'data'),
  };
}
const ingestAnswer = (p) => ({ system_key: p.system_key, criteria: Object.keys(p.criteria).length, findings: Object.keys(p.findings).length });

test('scores publish without a perimeter token, and no Authorization header is sent', async () => {
  const board = await fakeBoard(ingestAnswer);
  try {
    const { code, out } = await run('scripts/benchmark/ingest-publish.js', [], {
      WATCHTOWER_URL: board.url, INGEST_TOKEN: 'oidc', ...scoresFolder(),
    });
    assert.equal(code, 0, out);
    assert.equal(board.seen.length, 1);
    assert.equal(board.seen[0].headers['x-benchmark-ingest-token'], 'oidc');
    assert.equal(board.seen[0].headers.authorization, undefined);
  } finally {
    board.server.close();
  }
});

test('with a perimeter token, scores still send it as Authorization', async () => {
  const board = await fakeBoard(ingestAnswer);
  try {
    const { code, out } = await run('scripts/benchmark/ingest-publish.js', [], {
      WATCHTOWER_URL: board.url, INGEST_TOKEN: 'oidc', IAP_ID_TOKEN: 'perimeter', ...scoresFolder(),
    });
    assert.equal(code, 0, out);
    assert.equal(board.seen[0].headers.authorization, 'Bearer perimeter');
  } finally {
    board.server.close();
  }
});

test('an Oracle run summary publishes without a perimeter token, and no Authorization header is sent', async () => {
  const runDir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-noiap-')), '2026-11-27-0701');
  fs.mkdirSync(runDir);
  const counts = { new: 1, split: 0, still_open: 2, merged: 0, fixed: 0, guarded: 0, broke: 0, open: 3 };
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({
    agent: 'oracle', system: 'alpha', status: 'complete', commit: 'be8ce5ed', finished_at: '2026-11-27T07:24:10.123Z',
    model: 'm', counts: { current_bugs: 0, security_bugs: 0 }, cost: { usd: 1 },
  }));
  fs.writeFileSync(path.join(runDir, 'changes.json'), JSON.stringify({ compared: false, previous: null, counts }));
  const board = await fakeBoard((p) => ({ system_key: p.system_key, agent: p.agent, run: p.run }));
  try {
    const { code, out } = await run('agents/oracle/publish.js', ['--system', 'alpha', '--run-dir', runDir], {
      WATCHTOWER_URL: board.url, INGEST_TOKEN: 'oidc', ORACLE_RUN_URL_BASE: 'https://github.com/org/repo/tree/oracle-runs/oracle',
    });
    assert.equal(code, 0, out);
    assert.equal(board.seen.length, 1);
    assert.equal(board.seen[0].url, '/ingest/agent-run');
    assert.equal(board.seen[0].headers['x-benchmark-ingest-token'], 'oidc');
    assert.equal(board.seen[0].headers.authorization, undefined);
  } finally {
    board.server.close();
  }
});
