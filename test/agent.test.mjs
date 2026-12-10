import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askAgent, freeName, questionPrompt, sessionArgv, askSession, sessionFile, agentFile, ANSWERING, sessionPlace } from '../src/agent.mjs';
import { findDefinition, definitionArgs, parseFrontmatter, opencodeTakesFlags } from '../src/agentdef.mjs';

/** A fake herdr: agents by pane, the calls made. */
function fakeHerdr({ others = [], failStart = false } = {}) {
  const calls = [];
  const panes = new Map(others.map((a) => [a.pane_id, a]));
  let n = 10;
  const herdr = async (args) => {
    calls.push(args);
    const [a, b] = args;
    if (a === 'agent' && b === 'list') return { agents: [...panes.values()] };
    if (a === 'agent' && b === 'get') {
      const x = panes.get(args[2]);
      if (!x) throw new Error('herdr agent get: not found');
      return { agent: x };
    }
    if (a === 'pane' && b === 'split') return { pane: { pane_id: `w:p${n++}` } };
    if (a === 'agent' && b === 'start') {
      if (failStart) throw new Error('herdr agent start: pi not found');
      panes.set(args[args.indexOf('--pane') + 1], { name: args[2], pane_id: args[args.indexOf('--pane') + 1], agent_status: 'idle' });
      return {};
    }
    return {};
  };
  return { herdr, calls, panes };
}

const feature = () => {
  const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-agent-')), 'feature');
  fs.mkdirSync(path.join(root, '.feature-review'), { recursive: true });
  return root;
};

test('a name no other agent has: fr-<feature>, else numbered', () => {
  assert.equal(freeName('/x/feature', new Set()), 'fr-feature');
  assert.equal(freeName('/x/feature', new Set(['feature', 'fr-feature'])), 'fr-feature-2');
  assert.equal(freeName('/x/my feature', new Set()), 'fr-my-feature');
});

test('the first question starts the agent beside fr, under a free name; the next ones go to it', async () => {
  const root = feature();
  // an agent already runs under the feature's name, and one under fr's
  const h = fakeHerdr({ others: [{ name: 'feature', pane_id: 'w:p1' }, { name: 'fr-feature', pane_id: 'w:p2' }] });
  const env = { HERDR_PANE_ID: 'w:p1', PI_CODING_AGENT_DIR: path.join(root, 'no-pi') };
  const r = await askAgent({ root, question: 'why?', target: { repo: 'gateway', file: 'A.java', line: { side: 'new', n: 4 }, quote: 'x();' }, herdr: h.herdr, env });
  assert.deepEqual(r, { name: 'fr-feature-2', pane: 'w:p10', started: true, definition: 'feature-review-ask', model: null, kind: 'pi' });
  assert.deepEqual(h.calls.find((c) => c[1] === 'split'), ['pane', 'split', '--pane', 'w:p1', '--direction', 'right', '--cwd', root, '--no-focus']);
  const start = h.calls.find((c) => c[1] === 'start');
  assert.deepEqual(start.slice(0, 8), ['agent', 'start', 'fr-feature-2', '--kind', 'pi', '--pane', 'w:p10', '--']);
  // run as fr's agent definition: its tools and instructions, the skill Pi lacks here
  const piArgs = start.slice(8);
  assert.equal(piArgs[piArgs.indexOf('--tools') + 1], 'read,grep,find,ls,bash,edit,write');
  assert.match(fs.readFileSync(piArgs[piArgs.indexOf('--append-system-prompt') + 1], 'utf8'), /^# Answer the reviewer's questions/);
  assert.match(piArgs[piArgs.indexOf('--skill') + 1], /agent\/skill\/feature-review$/);
  assert.ok(!piArgs.includes('--model'), "the definition pins no model: Pi's default");
  assert.equal(r.definition, 'feature-review-ask');
  assert.equal(JSON.parse(fs.readFileSync(agentFile(root), 'utf8')).definition, 'feature-review-ask');
  const prompt = h.calls.find((c) => c[1] === 'prompt');
  assert.equal(prompt[2], 'w:p10');
  assert.ok(prompt[3].includes(ANSWERING), 'the first prompt says what to read');
  assert.match(prompt[3], /at gateway\/A\.java:\+4 \(the new side\)/);
  assert.match(prompt[3], /the line: x\(\);/);
  assert.match(prompt[3], /Question:\nwhy\?$/);
  assert.equal(JSON.parse(fs.readFileSync(agentFile(root), 'utf8')).pane, 'w:p10');
  // the next question: the same agent, no new pane, no introduction
  h.calls.length = 0;
  const r2 = await askAgent({ root, question: 'and this?', target: null, herdr: h.herdr, env });
  assert.equal(r2.started, false);
  assert.ok(!h.calls.some((c) => c[1] === 'split'));
  const p2 = h.calls.find((c) => c[1] === 'prompt')[3];
  assert.ok(!p2.includes(ANSWERING));
  assert.match(p2, /about the whole change/);
});

test('never another agent: the recorded pane now runs something else, so a new one starts', async () => {
  const root = feature();
  fs.writeFileSync(agentFile(root), JSON.stringify({ name: 'fr-feature', pane: 'w:p3' }));
  const h = fakeHerdr({ others: [{ name: 'implementer', pane_id: 'w:p3' }] });
  const r = await askAgent({ root, question: 'q', target: null, herdr: h.herdr, env: {} });
  assert.equal(r.started, true);
  assert.notEqual(r.pane, 'w:p3');
  assert.ok(!h.calls.some((c) => c[1] === 'prompt' && c[2] === 'w:p3'));
});

test('an agent waiting for an answer is not prompted; a failed start closes its pane', async () => {
  const root = feature();
  fs.writeFileSync(agentFile(root), JSON.stringify({ name: 'fr-feature', pane: 'w:p3' }));
  const h = fakeHerdr({ others: [{ name: 'fr-feature', pane_id: 'w:p3', agent_status: 'blocked' }] });
  await assert.rejects(askAgent({ root, question: 'q', target: null, herdr: h.herdr, env: {} }), /waits for an answer in its pane/);
  const root2 = feature();
  const f = fakeHerdr({ failStart: true });
  await assert.rejects(askAgent({ root: root2, question: 'q', target: null, herdr: f.herdr, env: {} }), /pi not found/);
  assert.deepEqual(f.calls.at(-1), ['pane', 'close', 'w:p10']);
  assert.ok(!fs.existsSync(agentFile(root2)));
});

test('the prompt names the place: a removed line, a note, the overview tab', () => {
  const p = questionPrompt({ root: '/f', question: 'q', target: { repo: 'r', file: 'F', line: { side: 'old', n: 9 }, quote: 'check();' }, first: false });
  assert.match(p, /at r\/F:-9 \(a removed line, at the base\)/);
  const n = questionPrompt({ root: '/f', question: 'q', target: { repo: 'r', file: 'F', hunk: 'r:H1', group: 'g1', text: 'DELETED CHECK the check is gone' }, first: false });
  assert.match(n, /hunk r:H1\ngroup "g1"\nwhat the reviewer reads there:\nDELETED CHECK/);
});

test('the agent definition: fr\'s own, else the user\'s or the project\'s; the model from the setting wins', async () => {
  const root = feature();
  const pi = path.join(root, '..', 'pi');
  const env = { PI_CODING_AGENT_DIR: pi };
  // fr's own, with its commented-out model and thinking
  const own = findDefinition('feature-review-ask', root, { env });
  assert.equal(own.model, null);
  assert.equal(own.thinking, null);
  assert.deepEqual(own.skills, ['feature-review']);
  assert.equal(parseFrontmatter('---\nname: x\n# model: m\n---\nbody').fm.model, undefined);
  // the user's copy wins: a model and thinking pinned
  fs.mkdirSync(path.join(pi, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(pi, 'skills', 'feature-review'), { recursive: true });
  fs.writeFileSync(path.join(pi, 'agents', 'mine.md'), '---\nname: feature-review-ask\ndescription: d\nmodel: anthropic/claude-sonnet-5-5\nthinking: low\ntools: [read, bash]\nskills: feature-review\n---\nBe brief.\n');
  const user = findDefinition('feature-review-ask', root, { env });
  assert.equal(user.model, 'anthropic/claude-sonnet-5-5');
  const prompts = path.join(root, 'prompts');
  let a = definitionArgs('pi', user, { env, promptDir: prompts });
  assert.deepEqual(a.args.slice(0, 6), ['--model', 'anthropic/claude-sonnet-5-5', '--thinking', 'low', '--tools', 'read,bash']);
  assert.ok(!a.args.includes('--skill'), 'Pi has the skill installed');
  assert.equal(fs.readFileSync(a.args[7], 'utf8'), 'Be brief.');
  // fr's agent.model wins
  a = definitionArgs('pi', user, { env, promptDir: prompts, model: 'openai/gpt-6' });
  assert.deepEqual(a.args.slice(0, 2), ['--model', 'openai/gpt-6']);
  assert.equal(a.model, 'openai/gpt-6');
  // the project's wins over the user's
  fs.mkdirSync(path.join(root, '.pi', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(root, '.pi', 'agents', 'p.md'), '---\nname: feature-review-ask\nmodel: local/m\n---\nx');
  assert.equal(findDefinition('feature-review-ask', root, { env }).model, 'local/m');
  // other kinds
  assert.deepEqual(definitionArgs('claude', user, { env, promptDir: prompts }).args, ['--model', 'anthropic/claude-sonnet-5-5', '--append-system-prompt', 'Be brief.']);
  assert.deepEqual(definitionArgs('codex', user, { env, promptDir: prompts }), { args: [], model: null });
  // an unknown definition: said, nothing started
  const h = fakeHerdr();
  await assert.rejects(askAgent({ root, question: 'q', target: null, herdr: h.herdr, env, definition: 'nope' }), /no agent definition "nope"/);
  assert.ok(!h.calls.some((c) => c[1] === 'split'));
});

test('every harness: its own definition when installed, else the instructions another way; the prompt as it takes it', async () => {
  const root = feature();
  const home = path.join(root, '..', 'home');
  const env = { HOME: home, SHELL: '/bin/sh', PI_CODING_AGENT_DIR: path.join(home, 'pi') };
  const argv = (kind, o = {}) => sessionArgv({ root, kind, prompt: 'Q', env, ...o }).argv.slice(5); // after the kind's own name
  // not installed: instructions on the command line (claude), or before the question
  assert.deepEqual([argv('claude')[0], argv('claude').at(-1)], ['--append-system-prompt', 'Q']);
  for (const [kind, flag] of [['copilot', '-i'], ['opencode', '--prompt'], ['codex', null]]) {
    const a = argv(kind);
    assert.deepEqual(a.slice(0, -1), flag ? [flag] : []);
    assert.match(a.at(-1), /^# Answer the reviewer's questions[^]*\n---\n\nQ$/);
  }
  // installed: the harness finds it by name, with its own model unless fr's setting says
  const put = (p) => (fs.mkdirSync(path.dirname(path.join(home, p)), { recursive: true }), fs.writeFileSync(path.join(home, p), 'x'));
  put('.copilot/agents/feature-review-ask.agent.md');
  put('.claude/agents/feature-review-ask.md');
  put('.config/opencode/agents/feature-review-ask.md');
  assert.deepEqual(argv('copilot'), ['--agent', 'feature-review-ask', '-i', 'Q']);
  assert.deepEqual(argv('claude'), ['--agent', 'feature-review-ask', 'Q']);
  assert.deepEqual(argv('opencode', { model: 'p/m' }), ['--model', 'p/m', '--agent', 'feature-review-ask', '--prompt', 'Q']);
  assert.deepEqual(argv('opencode', { definition: '' }), ['--prompt', 'Q']);
  // in herdr the prompt is typed in: the instructions go before the first question only
  const h = fakeHerdr();
  await askAgent({ root, question: 'one', target: null, herdr: h.herdr, env, kind: 'codex' });
  await askAgent({ root, question: 'two', target: null, herdr: h.herdr, env, kind: 'codex' });
  const [p1, p2] = h.calls.filter((c) => c[1] === 'prompt').map((c) => c[3]);
  assert.match(p1, /^# Answer the reviewer's questions[^]*Question:\none/);
  assert.match(p2, /^\[fr\] A question from the reviewer/);
  assert.ok(!('preface' in JSON.parse(fs.readFileSync(agentFile(root), 'utf8'))));
});

test('opencode 2 takes --agent and --model only in mini: that one then, in atf-web and in herdr', async () => {
  const root = feature();
  const home = path.join(root, '..', 'home');
  const bin = path.join(root, '..', 'bin');
  fs.mkdirSync(bin);
  const env = { HOME: home, SHELL: '/bin/sh', PATH: `${bin}:/usr/bin:/bin` };
  const help = (text) => fs.writeFileSync(path.join(bin, 'opencode'), `#!/bin/sh\n[ "$1" = --help ] && echo '${text}' >&2\n`, { mode: 0o755 });
  // the login shell may put the machine's own opencode first: the fake one only, by its whole path
  const sh = path.join(bin, 'sh');
  fs.writeFileSync(sh, `#!/bin/sh\nPATH="${bin}:/usr/bin:/bin"; shift; eval "$1"\n`, { mode: 0o755 });
  const probe = () => opencodeTakesFlags({ ...env, SHELL: sh });
  help('  --agent  agent to use  --model');
  assert.equal(await probe(), true);
  help('  --standalone  Run with a private server  --prompt, -p');
  assert.equal(await probe(), false);
  fs.rmSync(path.join(bin, 'opencode'));
  assert.equal(await probe(), true, 'no answer: as before');

  const run = (o = {}) => sessionArgv({ root, kind: 'opencode', prompt: 'Q', env, flags: false, ...o }).argv.slice(5);
  // the definition not installed: the instructions before the question; mini only for a model
  let a = run();
  assert.deepEqual([a.length, a[0]], [2, '--prompt']);
  assert.match(a[1], /^# Answer the reviewer's questions[^]*\n---\n\nQ$/);
  a = run({ model: 'p/m' });
  assert.deepEqual(a.slice(0, -1), ['mini', '--model', 'p/m', '--prompt']);
  // installed
  const def = path.join(home, '.config/opencode/agents/feature-review-ask.md');
  fs.mkdirSync(path.dirname(def), { recursive: true });
  fs.writeFileSync(def, 'x');
  const ask = 'feature-review-ask';
  assert.deepEqual(run(), ['mini', '--agent', ask, '--prompt', 'Q']);
  assert.deepEqual(run({ model: 'p/m' }), ['mini', '--model', 'p/m', '--agent', ask, '--prompt', 'Q']);
  assert.deepEqual(run({ definition: '' }), ['--prompt', 'Q']);

  let started;
  const sessions = { get: () => null, start: async (o) => ((started = o), { id: 's1', name: 'n' }) };
  const takesFlags = async () => false;
  await askSession({ root, atfRoot: path.join(root, '.atf'), sessions, question: 'q', target: null, kind: 'opencode', env, takesFlags });
  assert.deepEqual(started.argv.slice(4, 8), ['opencode', 'mini', '--agent', ask]);
  const h = fakeHerdr();
  await askAgent({ root, question: 'q', target: null, herdr: h.herdr, env, kind: 'opencode', takesFlags });
  assert.deepEqual(h.calls.find((c) => c[1] === 'start').slice(-4), ['--', 'mini', '--agent', ask]);
});

test('in atf-web a follow-up is pasted, then sent with one enter: later for the agents that need the time', async () => {
  for (const [kind, want] of [['pi', [[undefined]]], ['opencode', [[{ submit: false }], ['\r', { paste: false, submit: false }]]]]) {
    const root = feature();
    fs.writeFileSync(sessionFile(root), JSON.stringify({ id: 's1', name: 'n', kind }));
    const typed = [];
    const sessions = { get: () => ({ exited: false }), input: async (id, text, o) => void typed.push(text === '\r' ? [text, o] : [o]) };
    const r = await askSession({ root, atfRoot: path.join(root, '.atf'), sessions, question: 'q', target: null, kind, env: {}, submitDelay: 1 });
    assert.equal(r.started, false);
    assert.deepEqual(typed, want, kind);
  }
});

test('changed settings start another agent at the next question; the same ones do not', async () => {
  const root = feature();
  const started = [];
  const sessions = { get: () => ({ exited: false }), input: async () => {}, start: async ({ argv }) => (started.push(argv[4]), { id: `s${started.length}`, name: 'n' }) };
  const ask = (o) => askSession({ root, atfRoot: path.join(root, '.atf'), sessions, question: 'q', target: null, env: { HOME: root }, submitDelay: 1, takesFlags: async () => true, ...o });
  const seen = [];
  for (const o of [{ kind: 'pi' }, { kind: 'pi' }, { kind: 'opencode' }, { kind: 'opencode' }, { kind: 'opencode', model: 'p/m' }]) seen.push((await ask(o)).started);
  assert.deepEqual(seen, [true, false, true, false, true]);
  assert.deepEqual(started, ['pi', 'opencode', 'opencode']);
  const h = fakeHerdr();
  const inHerdr = async (kind) => (await askAgent({ root, question: 'q', target: null, herdr: h.herdr, env: { HOME: root }, kind })).started;
  assert.deepEqual([await inHerdr('pi'), await inHerdr('pi'), await inHerdr('codex')], [true, false, true]);
});

test("where atf-web starts the agent: in the plan's project, else in the home folder (a review added from elsewhere)", () => {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-place-')));
  try {
    const proj = path.join(top, 'home', 'atf', 'projects', 'fees');
    const out = path.join(top, 'home', 'reviews', 'fix-2');
    for (const d of [path.join(proj, 'T3-cancellation'), out, path.join(top, 'other')]) fs.mkdirSync(d, { recursive: true });
    const env = { HOME: path.join(top, 'home') };
    const atfRoot = path.join(proj, '.atf');
    assert.deepEqual(sessionPlace(path.join(proj, 'T3-cancellation'), atfRoot, env), { root: atfRoot, dir: 'T3-cancellation' });
    assert.deepEqual(sessionPlace(proj, atfRoot, env), { root: atfRoot, dir: '' });
    assert.deepEqual(sessionPlace(out, atfRoot, env), { root: null, dir: path.join('reviews', 'fix-2') });
    assert.throws(() => sessionPlace(path.join(top, 'other'), atfRoot, env), /neither in the plan's project nor in your home folder/);
  } finally {
    fs.rmSync(top, { recursive: true, force: true });
  }
});
