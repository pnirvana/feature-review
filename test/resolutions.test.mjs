// How each issue of the round before was resolved (discovery §15 step 5,
// src/resolutions.mjs): the agent's resolutions, checked against the rounds, shown, and the
// reviewer's verdict on each.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, update, addComment, withReviewerState, dismissFinding } from '../src/state.mjs';
import { readAnnotations, checkAnnotations } from '../src/annotations.mjs';
import { endRound } from '../src/rounds.mjs';
import { resolutionsOf, setVerdict, verdictOf } from '../src/resolutions.mjs';
import { statusOf } from '../src/threads.mjs';
import { buildRows } from '../src/rows.mjs';
import { plain } from '../src/md/term.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
let thread;
let other;
const RS = 'src/main/java/shop/refund/RefundService.java';
const ANN = () => path.join(dir, '.feature-review', 'annotations.json');
const write = (ann) => fs.writeFileSync(ANN(), JSON.stringify(ann, null, 2));
const fr = (...a) => execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), ...a], { encoding: 'utf8' });
const text = (rows) => rows.map((r) => plain(r.segs)).join('\n');
async function checked() {
  const ws = await loadWorkspace(dir);
  const st = readState(dir);
  const { ann } = readAnnotations(dir);
  withReviewerState(ann, st, ws.root);
  return { ws, st, ann, res: await checkAnnotations(ann, ws) };
}

before(async () => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-resolutions-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  // round 1: a finding with an id, and another; the reviewer asks for a change, a colleague asks a question
  const ann = sampleAnnotations();
  ann.findings[0].id = 'negative-refund';
  ann.findings.push({ id: 'seen-in-memory', ref: { repo: 'refund-service', file: RS, lines: '4', side: 'new' }, kind: 'lost-on-restart', severity: 'medium', note: '`seen` is lost on a restart.' });
  write(ann);
  const ws = await loadWorkspace(dir);
  update(dir, (st) => {
    thread = addComment(st, { repo: 'refund-service', file: RS, side: 'new', line: 4, quote: null, hunk: null }, 'Name it `idempotencyKey`.').id;
    other = addComment(st, { repo: 'refund-service', file: RS, side: 'new', line: 5, quote: null, hunk: null }, 'Why here?');
    other.author = { name: 'alice' };
    other = other.id;
  });
  const st = readState(dir);
  const r = await endRound(ws, st, { note: 'first pass' });
  update(dir, (s) => void (s.rounds = [r]));
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

test('fr check: the round before left findings and threads without a word: warned; every finding needs an id', async () => {
  const ann = sampleAnnotations(); // negative-refund still there (no id now), seen-in-memory gone
  write(ann);
  const { res } = await checked();
  const w = res.warnings.map((x) => `${x.at}: ${x.msg}`).join('\n');
  assert.match(w, /finding seen-in-memory of round 1 is gone without a resolution/);
  assert.match(w, /finding negative-refund of round 1 is gone/, 'its id dropped: as gone');
  assert.match(w, new RegExp(`2 thread\\(s\\) from earlier rounds not settled and without a resolution: ${thread}, ${other}`));
  assert.match(w, /findings\[0\]\.id: missing: give every finding an id/);
});

test('fr check: resolutions are checked against the rounds and the threads', async () => {
  const ann = sampleAnnotations();
  ann.findings[0].id = 'negative-refund';
  ann.resolutions = [
    { finding: 'seen-in-memory', state: 'resolved', how: 'Kept in the `refund_keys` table now.', refs: [{ repo: 'refund-service', file: RS, lines: '4' }] },
    { thread: thread, state: 'partly', how: 'Renamed in the service, not in the controller.' },
    { finding: 'no-such', state: 'resolved', how: 'x' },
    { thread: 'nope', state: 'done' },
    { finding: 'seen-in-memory', thread: thread, state: 'not', how: 'x' },
  ];
  write(ann);
  const { res } = await checked();
  const e = res.errors.map((x) => `${x.at}: ${x.msg}`).join('\n');
  assert.match(e, /resolutions\[2\]\.finding: no finding "no-such" in an earlier round/);
  assert.match(e, /resolutions\[3\]\.thread: no thread "nope"/);
  assert.match(e, /resolutions\[3\]\.state: "done": use one of resolved, partly, not, obsolete/);
  assert.match(e, /resolutions\[3\]\.how: missing/);
  assert.match(e, /resolutions\[4\]: names a finding .* or a thread/);
  assert.doesNotMatch(e, /resolutions\[[01]\]/);
  // without the bad ones: clean, apart from alice's thread (a question, no resolution: a warning)
  ann.resolutions = ann.resolutions.slice(0, 2);
  write(ann);
  const { res: ok } = await checked();
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings.filter((x) => x.at === 'resolutions').map((x) => x.msg), [`1 thread(s) from earlier rounds not settled and without a resolution: ${other}`]);
});

test('the resolutions in the review: the gone finding under "Resolved since round 1", the thread\'s under it, to confirm', async () => {
  const { ws, st, ann, res } = await checked();
  const list = resolutionsOf(ann, st, dir);
  assert.deepEqual(list.map((x) => [x.key, x.kind === 'finding' ? x.current : Boolean(x.thread), x.round, x.verdict]), [['finding:seen-in-memory', false, 1, null], [`thread:${thread}`, true, 1, null]]);
  assert.equal(list[0].finding.kind, 'lost-on-restart', "the finding as round 1's annotations had it");
  const rows = buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services', ann: { ann, ...res } });
  const t = text(rows);
  assert.match(t, /2 resolutions to confirm/);
  assert.match(t, /Resolved since round 1 {2}1 finding of the round before {2}1 to confirm/);
  assert.match(t, / LOST ON RESTART {3}refund-service\/src\/main\/java\/shop\/refund\/RefundService\.java:4 {2}seen-in-memory/);
  assert.match(t, / RESOLVED {3}since round 1 {2}R confirms · x reopens\n.*Kept in the refund_keys table now\.\n.*→ refund-service\/.*RefundService\.java:4/);
  assert.match(t, /partly resolved, says the agent · to confirm/);
  assert.match(t, /│ {2}PARTLY RESOLVED {3}since round 1/);
  const r = rows.find((x) => x.resolution === `thread:${thread}`);
  assert.ok(r && r.comment === thread, 'the rows say which resolution (R, x) and which thread');
});

test('the verdict: confirmed resolves a thread the reviewer owns, reopened opens it; a new resolution asks again', async () => {
  const { ann } = await checked();
  const [fin, thr] = ann.resolutions;
  update(dir, (st) => setVerdict(st, thr, 'confirmed'));
  let st = readState(dir);
  assert.equal(statusOf(st.comments.find((c) => c.id === thread)), 'resolved');
  assert.equal(verdictOf(st, thr).verdict, 'confirmed');
  update(dir, (s) => setVerdict(s, thr, 'reopened', 'the controller still says key'));
  st = readState(dir);
  assert.equal(statusOf(st.comments.find((c) => c.id === thread)), 'open');
  assert.equal(verdictOf(st, thr).reason, 'the controller still says key');
  // another's thread: the verdict only (its owner resolves)
  update(dir, (s) => setVerdict(s, { thread: other, state: 'resolved', how: 'x' }, 'confirmed'));
  assert.equal(statusOf(readState(dir).comments.find((c) => c.id === other)), 'open');
  // the agent writes it again, differently: to confirm again
  assert.equal(verdictOf(readState(dir), { ...thr, how: 'Renamed in both now.' }), null);
  // the CLI
  assert.match(fr('resolution', dir, '--confirm', 'seen-in-memory'), /finding:seen-in-memory: confirmed/);
  const out = JSON.parse(fr('resolution', dir, '--list', '--json'));
  assert.deepEqual(out.map((x) => [x.key, x.state, x.verdict?.verdict ?? null]), [['finding:seen-in-memory', 'resolved', 'confirmed'], [`thread:${thread}`, 'partly', 'reopened']]);
  assert.match(fr('resolution', dir, '--undo', 'seen-in-memory'), /verdict taken back/);
  assert.equal(verdictOf(readState(dir), fin), null);
});

test('fr round --brief: what the re-review agent is given', async () => {
  update(dir, (st) => void dismissFinding(st, { id: 'negative-refund', kind: 'deleted-check', note: 'x', ref: null }, 'wontfix', 'validated upstream'));
  const b = JSON.parse(fr('round', dir, '--brief', '--json'));
  assert.equal(b.round, 1);
  assert.equal(b.now, 2);
  assert.equal(b.annotations, path.join('.feature-review', 'rounds', '1', 'annotations.json'));
  assert.deepEqual(b.findings.map((f) => [f.id, Boolean(f.dismissed), Boolean(f.stillListed)]), [['negative-refund', true, true], ['seen-in-memory', false, false]]);
  assert.deepEqual(b.dismissed.map((d) => [d.id, d.how, d.reason]), [['negative-refund', 'wontfix', 'validated upstream']]);
  assert.deepEqual(b.threads.map((t) => [t.id, t.author, t.status]), [[thread, 'the reviewer', 'open'], [other, 'alice', 'open']]);
  assert.deepEqual(b.changed, []);
  assert.ok(b.unchanged.length > 0);
  assert.deepEqual(b.verdicts.map((v) => [v.key, v.verdict]), [[`thread:${thread}`, 'reopened'], [`thread:${other}`, 'confirmed']]);
  assert.match(fr('round', dir, '--brief'), /round 2: looking back at round 1 .*first pass/);
});

test('a finding still listed, partly resolved: its resolution under it, in the diff', async () => {
  const ann = sampleAnnotations();
  ann.findings[0].id = 'negative-refund';
  ann.findings.push({ id: 'seen-in-memory', ref: { repo: 'refund-service', file: RS, lines: '4', side: 'new' }, kind: 'lost-on-restart', severity: 'medium', note: '`seen` is lost on a restart.' });
  ann.resolutions = [{ finding: 'seen-in-memory', state: 'partly', how: 'Persisted, but not in a transaction.' }];
  write(ann);
  const { ws, st, ann: a, res } = await checked();
  const t = text(buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services', ann: { ann: a, ...res } }));
  assert.match(t, /LOST ON RESTART[^\n]*\n(.*\n)*?.*┃ {2}PARTLY RESOLVED {3}since round 1 {2}R confirms · x reopens\n.*┃ Persisted, but not in a transaction\./);
  assert.doesNotMatch(t, /Resolved since round 1/);
});

test('the web: the resolutions in the model; the verdict', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  let m = (await r['GET review']({ root: known.root })).model;
  assert.deepEqual(m.resolutions.map((x) => [x.key, x.state, x.current, x.finding?.kind, x.verdict]), [['finding:seen-in-memory', 'partly', true, 'lost-on-restart', null]]);
  await r['POST resolution-verdict']({}, { root: known.root, key: 'finding:seen-in-memory', verdict: 'reopened', reason: 'no transaction yet' });
  m = (await r['GET review']({ root: known.root })).model;
  assert.deepEqual(m.resolutions[0].verdict, { verdict: 'reopened', reason: 'no transaction yet' });
  await r['POST resolution-verdict']({}, { root: known.root, key: 'finding:seen-in-memory', verdict: null });
  m = (await r['GET review']({ root: known.root })).model;
  assert.equal(m.resolutions[0].verdict, null);
});

test("the web: a verdict on a thread's resolution answers with the thread as it now shows", async () => {
  const before = fs.readFileSync(ANN(), 'utf8');
  const ann = JSON.parse(before);
  ann.resolutions = [...(ann.resolutions ?? []), { thread, state: 'resolved', how: 'Renamed.' }].filter((x, i, l) => l.findIndex((y) => y.thread === x.thread && y.finding === x.finding) === i);
  write(ann);
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  await r['GET review']({ root: known.root });
  const out = await r['POST resolution-verdict']({}, { root: known.root, key: `thread:${thread}`, verdict: 'confirmed' });
  assert.deepEqual([out.comment.id, out.comment.status], [thread, 'resolved']);
  const { model } = await r['GET review']({ root: known.root });
  assert.deepEqual(JSON.parse(JSON.stringify(out.comment)), JSON.parse(JSON.stringify(model.state.comments.find((c) => c.id === thread))));
  write(JSON.parse(before));
});

test('the web: what changed since the round, of a hunk and of cited lines that are in no hunk any more', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const p = path.join(dir, 'refund-service', RS);
  const values = path.join(dir, 'refund-service', 'helm/values.yaml');
  const [was, wasValues] = [p, values].map((x) => fs.readFileSync(x, 'utf8'));
  try {
    fs.writeFileSync(p, was.replace('seen.add(key);', 'seen.add(key); // kept'));
    const base = execFileSync('git', ['-C', path.join(dir, 'refund-service'), 'show', 'origin/main:helm/values.yaml'], { encoding: 'utf8' });
    fs.writeFileSync(values, base); // the change undone: no hunk
    const { model } = await r['GET review']({ root: known.root });
    const f = model.files.find((x) => x.file === RS);
    const unit = f.hunks.find((h) => h.lines.some((l) => /kept/.test(l[1]))).key;
    assert.ok(model.state.rounds[0].changed.includes(unit));
    const c = await r['GET compare']({ root: known.root, n: '1', unit });
    assert.ok(c.lines.some((l) => l[0] === '+' && /kept/.test(l[1])) && c.lines.filter((l) => l[0] === '+').length < f.hunks.flatMap((h) => h.lines).filter((l) => l[0] === '+').length);
    assert.ok(!model.files.some((x) => x.file === 'helm/values.yaml'));
    const v = await r['GET compare']({ root: known.root, n: '1', repo: 'refund-service', file: 'helm/values.yaml', from: '1', to: '2' });
    assert.ok(v.lines.some((l) => l[0] === '-'));
    await assert.rejects(async () => r['GET compare']({ root: known.root, n: '1', repo: 'nope', file: 'x', from: '1', to: '2' }), /worktree/);
    assert.ok((await r['GET compare']({ root: known.root, n: '7', unit })).error);
  } finally {
    fs.writeFileSync(p, was);
    fs.writeFileSync(values, wasValues);
  }
});
