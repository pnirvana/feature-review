// Guidelines: the organisation's, the repositories' and the feature's rules, which
// `fr guidelines` lists for the agents; a finding resting on one shows how it was found.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { discover, loadWorkspace } from '../src/workspace.mjs';
import { guidelines, guidelinesText } from '../src/guidelines.mjs';
import { checkAnnotations } from '../src/annotations.mjs';
import { buildRows } from '../src/rows.mjs';
import { plain } from '../src/md/term.mjs';
import { readState } from '../src/state.mjs';

const FR = path.resolve(import.meta.dirname, '../bin/fr.mjs');
let top;
let dir;
let xdg;
let env;
const put = (p, text) => (fs.mkdirSync(path.dirname(p), { recursive: true }), fs.writeFileSync(p, text));

before(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-guidelines-'));
  dir = makeSample(top);
  xdg = path.join(top, 'xdg');
  const home = path.join(top, 'home');
  env = { ...process.env, XDG_CONFIG_HOME: xdg, HOME: home, PI_CODING_AGENT_DIR: '', CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', COPILOT_HOME: '', COPILOT_CUSTOM_INSTRUCTIONS_DIRS: path.join(top, 'shared') };
  put(path.join(home, '.copilot', 'copilot-instructions.md'), '- prefer records\n');
  put(path.join(home, '.copilot', 'instructions', 'java', 'spring.instructions.md'), '- no field injection\n');
  put(path.join(top, 'shared', 'AGENTS.md'), '# shared\n');
  put(path.join(top, 'shared', '.github', 'instructions', 'api.instructions.md'), '# api\n');
  put(path.join(home, '.pi', 'agent', 'AGENTS.md'), '- constructor injection only\n'); // what Pi tells every agent
  put(path.join(home, '.claude', 'CLAUDE.md'), '- small commits\n');
  put(path.join(dir, 'AGENTS.md'), '- this feature: Money, never BigDecimal\n'); // above the worktrees: loaded by an agent run in one
  put(path.join(xdg, 'feature-review', 'guidelines', 'java.md'), '# Java\n- no field injection\n');
  put(path.join(xdg, 'feature-review', 'guidelines', 'notes.json'), '{}'); // not Markdown: ignored
  const repo = discover(dir).repos[0];
  put(path.join(repo.dir, 'AGENTS.md'), '# rules\n');
  fs.symlinkSync('AGENTS.md', path.join(repo.dir, 'CLAUDE.md')); // the same file: listed once
  put(path.join(repo.dir, 'docs', 'adr', '0001-money.md'), '# Money\n');
  put(path.join(repo.dir, 'docs', 'adr', '0002-events.md'), '# Events\n');
  put(path.join(repo.dir, '.github', 'instructions', 'tests', 'spock.instructions.md'), '- given/when/then\n');
  put(path.join(repo.dir, '.github', 'instructions', 'notes.md'), 'not an instructions file\n');
  put(path.join(repo.dir, 'billing', 'AGENTS.md'), '# billing module\n'); // a module's own (untracked counts: fr shows untracked files)
  put(path.join(dir, '.feature-review', 'guidelines', 'feature.md'), '- the old endpoint stays\n');
  put(path.join(top, 'team', 'payments.md'), '# Amounts\n');
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

test('the four levels, each file once, a missing one marked', () => {
  const ws = discover(dir);
  const list = guidelines(ws, { guidelines: ['../team/payments.md', '.feature-review/guidelines', 'gone.md'] }, env);
  const rel = (g) => path.relative(top, g.path);
  assert.deepEqual(
    list.map((g) => [g.level, g.repo ?? null, rel(g), g.dir ?? null, g.missing ?? false]),
    [
      ['organisation', null, 'xdg/feature-review/guidelines/java.md', null, false],
      ['agents', null, 'home/.pi/agent/AGENTS.md', null, false],
      ['agents', null, 'home/.claude/CLAUDE.md', null, false],
      ['agents', null, 'home/.copilot/copilot-instructions.md', null, false],
      ['agents', null, 'shared/AGENTS.md', null, false],
      ['agents', null, 'home/.copilot/instructions/java/spring.instructions.md', null, false],
      ['agents', null, 'shared/.github/instructions/api.instructions.md', null, false],
      ['agents', null, path.join(path.relative(top, dir), 'AGENTS.md'), null, false],
      ['repository', ws.repos[0].name, path.join(path.relative(top, ws.repos[0].dir), 'AGENTS.md'), null, false],
      ['repository', ws.repos[0].name, path.join(path.relative(top, ws.repos[0].dir), 'docs/adr'), 2, false],
      ['repository', ws.repos[0].name, path.join(path.relative(top, ws.repos[0].dir), '.github/instructions/tests/spock.instructions.md'), null, false],
      ['repository', ws.repos[0].name, path.join(path.relative(top, ws.repos[0].dir), 'billing/AGENTS.md'), null, false],
      ['feature', null, path.join(path.relative(top, dir), '.feature-review/guidelines/feature.md'), null, false],
      ['feature', null, 'team/payments.md', null, false],
      ['feature', null, path.join(path.relative(top, dir), 'gone.md'), null, true],
    ],
  );
  const text = guidelinesText(ws, list, env);
  assert.match(text, /docs\/adr\/ {2}\(2 files\)/);
  assert.match(text, /gone\.md {2}MISSING/);
});

test('fr guidelines and fr check', async () => {
  fs.writeFileSync(path.join(dir, 'feature-review.toml'), 'guidelines = ["gone.md"]\n');
  try {
    const out = execFileSync('node', [FR, 'guidelines', dir], { env, encoding: 'utf8' });
    assert.match(out, /^organisation /m);
    assert.match(out, /java\.md/);
    assert.match(out, /feature\.md/);
    const json = JSON.parse(execFileSync('node', [FR, 'guidelines', dir, '--json'], { env, encoding: 'utf8' }));
    assert.equal(json.filter((g) => g.missing).length, 1);
    const ws = await loadWorkspace(dir);
    const { warnings } = await checkAnnotations(sampleAnnotations(), ws);
    assert.ok(warnings.some((w) => w.at === 'guidelines' && /gone\.md/.test(w.msg)));
  } finally {
    fs.rmSync(path.join(dir, 'feature-review.toml'));
  }
});

test("a finding's found_by shows beside it", async () => {
  const ws = await loadWorkspace(dir);
  const ann = sampleAnnotations();
  ann.findings[0].found_by = 'guideline: payments.md § Amounts';
  const rows = buildRows(ws, readState(dir), { width: 160, tint: false, lens: 'services', ann: { ann, ...(await checkAnnotations(ann, ws)) } });
  assert.match(rows.map((r) => plain(r.segs)).join('\n'), /found by guideline: payments\.md § Amounts/);
});
