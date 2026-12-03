// Rounds of review (discovery §15, src/rounds.mjs): fr round records the code as it was,
// and what changed since shows apart.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { loadWorkspace, parsePatch, units } from '../src/workspace.mjs';
import { readState, update, addComment } from '../src/state.mjs';
import { endRound, changedSince, fileSinceRound, hunkSinceRound, currentRound, snapshot } from '../src/rounds.mjs';
import { buildRows } from '../src/rows.mjs';
import { plain } from '../src/md/term.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } }).trim();
const RS = 'src/main/java/shop/refund/RefundService.java';
const text = (rows) => rows.map((r) => plain(r.segs)).join('\n');
before(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-rounds-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.feature-review', 'annotations.json'), JSON.stringify(sampleAnnotations(), null, 2));
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

test('a snapshot is the worktree as fr shows it (uncommitted and untracked too), nothing in it touched', async () => {
  const w = path.join(dir, 'gateway');
  const status = sh(w, 'status', '--porcelain');
  const index = fs.readFileSync(sh(w, 'rev-parse', '--path-format=absolute', '--git-path', 'index'));
  fs.writeFileSync(path.join(w, 'Untracked.txt'), 'new\n');
  const s = await snapshot(w, 'test');
  assert.notEqual(s.snapshot, s.head, 'uncommitted work: a commit of its own');
  assert.equal(sh(w, 'rev-parse', `${s.snapshot}^`), s.head);
  assert.equal(sh(w, 'show', `${s.snapshot}:Untracked.txt`), 'new');
  assert.equal(sh(w, 'log', '-1', '--format=%an <%ae>', s.snapshot), 'feature-review <fr@localhost>', 'fr as its author, not the reviewer');
  fs.rmSync(path.join(w, 'Untracked.txt'));
  assert.equal(sh(w, 'status', '--porcelain'), status);
  assert.deepEqual(fs.readFileSync(sh(w, 'rev-parse', '--path-format=absolute', '--git-path', 'index')), index, 'the index as it was');
  // a clean worktree: HEAD itself
  const r = path.join(dir, 'refund-service');
  assert.equal(sh(r, 'status', '--porcelain'), '');
  const c = await snapshot(r, 'test');
  assert.equal(c.snapshot, c.head);
});

test('fr round ends a round: refs, the hunks, the annotations kept; what changes after shows as changed, a rebase does not', async () => {
  const ws = await loadWorkspace(dir);
  let st = readState(dir);
  assert.equal(currentRound(st), 1);
  addComment(st, { repo: 'refund-service', file: RS, side: 'new', line: 4, quote: null, hunk: null }, 'in round 1');
  const r1 = await endRound(ws, st, { note: 'first pass' });
  update(dir, (s) => Object.assign(s, { rounds: st.rounds, comments: st.comments }));
  st = readState(dir);
  assert.deepEqual([r1.n, currentRound(st), st.comments[0].round, r1.units.length], [1, 2, 1, units(ws).length]);
  const rs = path.join(dir, 'refund-service');
  assert.equal(sh(rs, 'rev-parse', r1.repos.find((x) => x.name === 'refund-service').ref), r1.repos.find((x) => x.name === 'refund-service').snapshot);
  assert.ok(fs.existsSync(path.join(dir, '.feature-review', 'rounds', '1', 'annotations.json')));
  assert.equal(addComment(st, { repo: 'refund-service', file: RS, side: 'new', line: 4 }, 'in round 2').round, 2);
  // nothing changed yet
  assert.equal(changedSince(await loadWorkspace(dir), st, 1).size, 0);
  assert.equal(changedSince(ws, st, 7), null);
  // the author's update: a commit on the branch
  const file = path.join(rs, RS);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('seen.add(key);', 'seen.add(key); // remembered'));
  sh(rs, 'commit', '-qam', 'remember the key');
  const ws2 = await loadWorkspace(dir);
  const changed = changedSince(ws2, st, 1);
  const rsFile = ws2.repos.find((r) => r.name === 'refund-service').files.find((f) => f.file === RS);
  assert.deepEqual([...changed], [rsFile.hunks[0].key]);
  const d = await fileSinceRound(ws2, st, 1, 'refund-service', RS);
  assert.deepEqual(parsePatch(d.patch)[0].hunks.flatMap((h) => h.lines.filter(([t]) => t !== ' ').map(([t, s]) => `${t}${s.trim()}`)), ['-seen.add(key);', '+seen.add(key); // remembered']);
  assert.equal(d.baseMoved, false);
  // main moves on (another file), and the branch is rebased onto it: the change itself is the same
  const base = path.join(top, 'remotes', 'refund-service.git');
  const other = path.join(top, 'other');
  sh(top, 'clone', '-q', base, other);
  fs.writeFileSync(path.join(other, 'NOTES.md'), 'unrelated\n');
  sh(other, 'add', '.');
  sh(other, 'commit', '-qm', 'unrelated');
  sh(other, 'push', '-q', 'origin', 'HEAD:main');
  sh(rs, 'fetch', '-q', 'origin');
  sh(rs, 'rebase', '-q', 'origin/main');
  const ws3 = await loadWorkspace(dir);
  assert.deepEqual([...changedSince(ws3, st, 1)], [...changed], 'the rebase adds nothing: the keys are the changed lines');
  assert.equal((await fileSinceRound(ws3, st, 1, 'refund-service', RS)).baseMoved, true);
});

test('fr shows it: the round, what changed since, the rest folded; a hunk compared with the round instead of the base', async () => {
  const ws = await loadWorkspace(dir);
  const st = readState(dir);
  const changed = changedSince(ws, st, 1);
  const f = ws.repos.find((r) => r.name === 'refund-service').files.find((x) => x.file === RS);
  const h = f.hunks[0];
  const c = await hunkSinceRound(ws, st, 1, 'refund-service', f, h);
  assert.deepEqual(c.lines.filter(([t]) => t !== ' ').map(([t, s]) => `${t}${s.trim()}`), ['-seen.add(key);', '+seen.add(key); // remembered'], 'only what changed since the round');
  assert.equal(c.baseMoved, true);
  const rows = text(buildRows(ws, st, { width: 140, layout: 'unified', tint: false, lens: 'services', since: { n: 1, changed }, compare: new Map([[h.key, c]]) }));
  assert.match(rows, /round 2 {3}since round 1: 1 hunk changed/);
  assert.match(rows, /@@ .* {2}● changed since round 1 {2}ROUND 1 → NOW {2}only what changed since round 1 ended \(the base moved since/);
  assert.match(rows, /▸ M {2}helm\/values\.yaml/, 'unchanged: folded');
  // a hunk nothing of which changed since: says so, its change since the base as it was
  const other = ws.repos.flatMap((r) => r.files.flatMap((x) => x.hunks.map((y) => [r, x, y]))).find(([, , y]) => !changed.has(y.key));
  assert.equal((await hunkSinceRound(ws, st, 1, other[0].name, other[1], other[2])).none, true);
});

test('fr round --list, and the web: the rounds in the model, what changed in a file since', async () => {
  const out = execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), 'round', dir, '--list'], { encoding: 'utf8' });
  assert.match(out, /^round 1 {2}ended .* {2}\d+ hunks {2}first pass\n {4}gateway {2}\w{9} \(HEAD \w{9} \+ uncommitted\) {2}refs\/feature-review\/feature\/round-1/);
  assert.match(out, /now: round 2/);
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const m = (await r['GET review']({ root: known.root })).model;
  assert.deepEqual(m.state.rounds.map((x) => [x.n, x.note, x.changed.length]), [[1, 'first pass', 1]]);
  const unit = m.files.find((f) => f.file === RS).hunks[0].key;
  const c = await r['GET compare']({ root: known.root, n: '1', unit });
  assert.equal(c.baseMoved, true);
  assert.ok(c.lines.some(([t, s]) => t === '+' && s.includes('remembered')));
  await assert.rejects(r['GET compare']({ root: known.root, n: '1', unit: 'f'.repeat(16) }), /no hunk/);
});
