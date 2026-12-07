// install.sh: the command, the atf-web workspace, and the skill for the agents chosen, now
// or later; and the skill's frontmatter, which the agents read as YAML.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { portableAgents } from '../agent/build-agents.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SKILL = path.join(ROOT, 'agent', 'skill', 'feature-review');
let home;
beforeEach(() => void (home = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-install-'))));
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const run = (...args) => {
  const env = { HOME: home, PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin` };
  return spawnSync('bash', [path.join(ROOT, 'install.sh'), ...args], { env, encoding: 'utf8', input: '' });
};
const target = (p) => {
  try {
    return fs.readlinkSync(path.join(home, p));
  } catch {
    return null;
  }
};
const DIRS = { pi: '.pi/agent/skills', copilot: '.copilot/skills', claude: '.claude/skills', codex: '.agents/skills', opencode: '.config/opencode/skills' };
const skills = () => Object.keys(DIRS).filter((h) => target(`${DIRS[h]}/feature-review`) === SKILL);

test('the agents named get the skill; others can be added later', () => {
  assert.equal(run('copilot').status, 0);
  assert.deepEqual(skills(), ['copilot']);
  assert.equal(target('.local/bin/fr'), path.join(ROOT, 'bin', 'fr.mjs'));
  assert.equal(target('.config/atf/workspaces/feature-review'), path.join(ROOT, 'web'));
  assert.equal(target('.pi/agent/agents/feature-review-prep.md'), null);
  assert.equal(run('pi', 'claude').status, 0);
  assert.deepEqual(skills(), ['pi', 'copilot', 'claude']);
  assert.ok(target('.pi/agent/agents/feature-review-prep.md'));
  assert.equal(run('all').status, 0);
  assert.deepEqual(skills(), Object.keys(DIRS));
  // the agent definitions, each where its harness looks, as it names them
  const portable = path.join(ROOT, 'agent', 'agents-portable', 'feature-review-prep.md');
  assert.equal(target('.pi/agent/agents/feature-review-prep.md'), path.join(ROOT, 'agent', 'agents', 'feature-review-prep.md'));
  assert.equal(target('.copilot/agents/feature-review-prep.agent.md'), portable);
  assert.equal(target('.claude/agents/feature-review-prep.md'), portable);
  assert.equal(target('.config/opencode/agents/feature-review-prep.md'), portable);
  assert.ok(!fs.existsSync(path.join(home, '.agents/agents')), 'codex: none');
  assert.match(run('--list').stdout, /^codex +installed/m);
});

test('without a terminal and a name: only what is installed is refreshed', () => {
  const r = run();
  assert.equal(r.status, 0);
  assert.deepEqual(skills(), []);
  assert.match(r.stdout, /installed for no agent/);
  run('claude');
  run();
  assert.deepEqual(skills(), ['claude']);
});

test("the user's own files are kept; an unknown agent changes nothing", () => {
  const own = path.join(home, '.pi/agent/agents/feature-review-ask.md');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, 'mine');
  assert.equal(run('pi').status, 0);
  assert.equal(fs.readFileSync(own, 'utf8'), 'mine');
  const dir = path.join(home, '.claude/skills/feature-review');
  fs.mkdirSync(dir, { recursive: true });
  const r = run('claude');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /kept .*\.claude\/skills\/feature-review/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(run('emacs').status, 2);
});

test("the skill's description is valid: plain YAML, at most 1024 characters", () => {
  const fm = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8').split(/^---$/m)[1].trim().split('\n');
  assert.deepEqual(fm.map((l) => l.split(':')[0]), ['name', 'description']);
  const d = fm[1].slice('description: '.length);
  assert.ok(d.length <= 1024, `${d.length} characters`);
  assert.doesNotMatch(d, /: | #/, 'in an unquoted YAML value, ": " and " #" make the skill unreadable');
});

test("the other harnesses' agent definitions are built from Pi's", () => {
  const dir = path.join(ROOT, 'agent', 'agents-portable');
  const built = portableAgents();
  assert.deepEqual(fs.readdirSync(dir).sort(), [...built.keys()]);
  for (const [f, text] of built) {
    assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), text, `${f}: run node agent/build-agents.mjs`);
    assert.doesNotMatch(/^description: (.*)$/m.exec(text)[1], /: | #/, f);
  }
});
