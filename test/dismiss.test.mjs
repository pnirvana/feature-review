// Dismissing a finding (discovery §15): won't fix or not relevant, kept in the reviewer's
// state; not shown again, and one like it folded, saying so.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, update, dismissFinding, restoreFinding, dismissalOf, markDismissed, findingHash } from '../src/state.mjs';
import { checkAnnotations } from '../src/annotations.mjs';
import { buildRows } from '../src/rows.mjs';
import { reviewModel } from '../src/model.mjs';
import { plain } from '../src/md/term.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
const annFile = () => path.join(dir, '.feature-review', 'annotations.json');
const writeAnn = (ann) => fs.writeFileSync(annFile(), JSON.stringify(ann, null, 2));
const text = (rows) => rows.map((r) => plain(r.segs)).join('\n');
before(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-dismiss-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  writeAnn(sampleAnnotations());
});
after(() => fs.rmSync(top, { recursive: true, force: true }));
const reset = () => {
  update(dir, (st) => (st.dismissed = []));
  writeAnn(sampleAnnotations());
};

test('a dismissal matches the same finding; a reworded one citing the same lines, or with its id, is only like it', () => {
  const f = sampleAnnotations().findings[0];
  const st = { dismissed: [] };
  const d = dismissFinding(st, f, 'wontfix', '  the gateway validates it  ', ['code']);
  assert.deepEqual([d.how, d.reason, d.hash, d.code, d.finding.kind], ['wontfix', 'the gateway validates it', findingHash(f), ['code'], f.kind]);
  assert.deepEqual(dismissalOf(st, f), { d, exact: true });
  // the agent rewords it, same kind, same lines: like it
  const reworded = { ...f, note: 'Negative refunds pass.' };
  assert.equal(dismissalOf(st, reworded).exact, false);
  // another kind on those lines, or the kind elsewhere: not like it
  assert.equal(dismissalOf(st, { ...reworded, kind: 'money' }), null);
  assert.equal(dismissalOf(st, { ...reworded, ref: { ...f.ref, lines: '20-22' } }), null);
  assert.equal(dismissalOf(st, { ...reworded, ref: { ...f.ref, side: 'new' } }), null);
  // an id carried over by the agent: like it, wherever it now cites
  const st2 = { dismissed: [] };
  dismissFinding(st2, { ...f, id: 'neg' }, 'irrelevant');
  assert.equal(dismissalOf(st2, { ...f, id: 'neg', kind: 'other', note: 'x', ref: { ...f.ref, lines: '40' } }).exact, false);
  // dismissed again: replaced, not doubled; restored by id or by its content key
  dismissFinding(st2, { ...f, id: 'neg' }, 'wontfix', 'decided');
  assert.equal(st2.dismissed.length, 1);
  assert.ok(restoreFinding(st2, 'neg'));
  assert.equal(restoreFinding(st, d.hash)?.hash, d.hash);
  assert.equal(restoreFinding(st, d.hash), null);
  assert.throws(() => dismissFinding(st, f, 'later'), /wontfix or irrelevant/);
  // marked on the annotations: $dismissed, $like
  const ann = { findings: [f, reworded, { ...f, kind: 'money' }] };
  markDismissed(ann, { dismissed: [d] });
  assert.deepEqual(ann.findings.map((x) => [Boolean(x.$dismissed), Boolean(x.$like)]), [[true, false], [false, true], [false, false]]);
  assert.equal(ann.findings[1].$like.reason, 'the gateway validates it');
});

test('the views: a dismissed finding is not shown; one like it comes folded, saying so, and opens', async () => {
  reset();
  const ws = await loadWorkspace(dir);
  const rowsFor = async (ann, st, fold = new Map()) => {
    markDismissed(ann, st);
    return buildRows(ws, st, { width: 120, tint: false, layout: 'unified', lens: 'groups', ann: { ann, ...(await checkAnnotations(ann, ws)) }, fold });
  };
  const f = sampleAnnotations().findings[0];
  const shown = text(await rowsFor(sampleAnnotations(), { marks: {}, comments: [] }));
  assert.match(shown, /DELETED CHECK/);
  assert.match(shown, /nothing else rejects a negative refund/);
  const st = { marks: {}, comments: [], dismissed: [] };
  dismissFinding(st, f, 'wontfix', 'the gateway validates it');
  assert.doesNotMatch(text(await rowsFor(sampleAnnotations(), st)), /DELETED CHECK|negative refund/);
  // the agent writes it again, reworded: folded, saying it is like the one dismissed
  const again = sampleAnnotations();
  again.findings[0].note = 'Negative refunds are no longer rejected.';
  const folded = text(await rowsFor(again, st));
  assert.match(folded, /DELETED CHECK +like one you dismissed · won't fix: the gateway validates it/);
  assert.match(folded, /folded · space shows it/);
  assert.doesNotMatch(folded, /no longer rejected\.\n/);
  const opened = text(await rowsFor(sampleAnnotations() && again, st, new Map([['c:finding:0', false]])));
  assert.match(opened, /Negative refunds are no longer rejected/);
  assert.doesNotMatch(opened, /folded · space/);
});

test('the web: dismiss and undo through the server part; the model lists the dismissed; not relevant is also feedback', async () => {
  reset();
  const known = { root: path.join(dir, '.atf'), dir };
  const feedbackFile = path.join(top, 'feedback-web.jsonl');
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile });
  const m0 = (await r['GET review']({ root: known.root })).model;
  const f = m0.ann.findings[0];
  assert.throws(() => r['POST dismiss']({}, { root: known.root, i: 0, note: 'another text', how: 'wontfix' }), /annotations changed/);
  assert.throws(() => r['POST dismiss']({}, { root: known.root, i: 0, note: f.note, how: 'maybe' }), /how/);
  const out = await r['POST dismiss']({}, { root: known.root, i: 0, note: f.note, how: 'wontfix', reason: 'decided in the thread' });
  assert.ok(out.ok && out.stamp && out.key);
  assert.ok(!fs.existsSync(feedbackFile), "won't fix is a decision: no feedback");
  const d = readState(dir).dismissed[0];
  assert.deepEqual([d.how, d.reason, d.finding.note], ['wontfix', 'decided in the thread', f.note]);
  assert.ok(d.code?.length, 'the code it cited, as it read then');
  const m = await reviewModel(dir);
  assert.ok(m.ann.findings[0].$dismissed);
  assert.deepEqual(m.state.dismissed.map((x) => [x.key, x.how, x.i]), [[out.key, 'wontfix', 0]]);
  assert.equal(Object.values(m.callouts).flat().some((c) => c.anchor?.kind === 'finding'), false);
  await r['POST dismiss-undo']({}, { root: known.root, key: out.key });
  assert.deepEqual(readState(dir).dismissed, []);
  assert.throws(() => r['POST dismiss-undo']({}, { root: known.root, key: out.key }), /no such/);
  // not relevant: the agent was wrong, so it counts as feedback
  await r['GET review']({ root: known.root });
  await r['POST dismiss']({}, { root: known.root, i: 0, note: f.note, how: 'irrelevant', reason: 'negative amounts cannot reach it' });
  const e = JSON.parse(fs.readFileSync(feedbackFile, 'utf8').trim());
  assert.deepEqual([e.verdict, e.note, e.about, e.dismissed, e.via], ['wrong', 'negative amounts cannot reach it', 'agent:finding:deleted-check', 'irrelevant', 'web']);
});

test('fr dismiss: by id or place, listed with where it is now, undone; fr check warns about one like it', () => {
  reset();
  const fr = (...args) => execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), ...args], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, XDG_STATE_HOME: path.join(top, 'xstate') } }).toString();
  const frFails = (re, ...args) => assert.throws(() => fr(...args), (e) => re.test(String(e.stderr)));
  assert.match(fr('dismiss', dir, '--finding', '#1', '--wontfix', '--reason', 'the gateway validates it'), /^dismissed finding #1 \(won't fix: the gateway validates it\)/);
  let list = JSON.parse(fr('dismiss', dir, '--list', '--json'));
  assert.deepEqual(list.map((x) => [x.how, x.reason, x.now]), [['wontfix', 'the gateway validates it', 'in the file']]);
  assert.match(fr('dismiss', dir, '--list'), /won't fix: the gateway validates it\n {4}deleted-check at gateway\/.*:-7-9 {2}\(in the file\)/);
  // the agent rewrites it: like it, and fr check says so (the agent drops it or says what changed)
  const ann = sampleAnnotations();
  ann.findings[0].note = 'Negative refunds pass now.';
  writeAnn(ann);
  list = JSON.parse(fr('dismiss', dir, '--list', '--json'));
  assert.equal(list[0].now, 'like #1');
  const check = JSON.parse(execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), 'check', dir, '--json'], { stdio: ['pipe', 'pipe', 'pipe'] }).toString());
  assert.ok(check.warnings.some((w) => w.at === 'findings[0]' && /like a finding the reviewer dismissed \(won't fix: the gateway validates it\)/.test(w.msg)));
  assert.match(fr('dismiss', dir, '--undo', list[0].key), /shown again/);
  assert.deepEqual(JSON.parse(fr('dismiss', dir, '--list', '--json')), []);
  // with its id; not relevant: also feedback
  ann.findings[0].id = 'neg-refund';
  writeAnn(ann);
  assert.match(fr('dismiss', dir, '--finding', 'neg-refund', '--irrelevant'), /dismissed finding neg-refund \(not relevant\); recorded as feedback/);
  const fb = fs.readFileSync(path.join(top, 'xstate', 'feature-review', 'feedback.jsonl'), 'utf8');
  assert.match(fb, /"dismissed":"irrelevant"/);
  frFails(/no finding nope in the annotation file/, 'dismiss', dir, '--finding', 'nope', '--wontfix');
  frFails(/say how: --wontfix .* or --irrelevant/, 'dismiss', dir, '--finding', 'neg-refund');
  frFails(/say how/, 'dismiss', dir, '--finding', 'neg-refund', '--wontfix', '--irrelevant');
  frFails(/give one of/, 'dismiss', dir, '--list', '--undo', 'x');
  frFails(/no dismissed finding nope/, 'dismiss', dir, '--undo', 'nope');
});

test('a dismissal proposed by the coordinator: shown, marked, until the reviewer accepts it (dismissed) or rejects it (kept, not proposed again)', async () => {
  reset();
  update(dir, (st) => (st.proposals = []));
  const fr = (...args) => execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), ...args], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, XDG_STATE_HOME: path.join(top, 'xstate-p') } }).toString();
  const frFails = (re, ...args) => assert.throws(() => fr(...args), (e) => re.test(String(e.stderr)));
  const ann = sampleAnnotations();
  ann.findings[0].id = 'neg';
  ann.findings.push({ id: 'two', kind: 'logic', severity: 'medium', ref: { repo: 'refund-service', file: 'src/main/java/shop/refund/RefundService.java', lines: '5' }, note: 'A second finding.' });
  writeAnn(ann);
  frFails(/say why/, 'dismiss', dir, '--finding', 'neg', '--wontfix', '--propose');
  assert.match(fr('dismiss', dir, '--finding', 'neg', '--wontfix', '--reason', 'the gateway validates amounts first', '--propose'), /^proposed: dismiss finding neg \(won't fix: the gateway validates amounts first\); the reviewer decides/);
  // not dismissed: still shown, marked as proposed
  const w = await loadWorkspace(dir);
  const st = readState(dir);
  const a = sampleAnnotations();
  a.findings[0].id = 'neg';
  markDismissed(a, st);
  assert.ok(!a.findings[0].$dismissed);
  assert.deepEqual([a.findings[0].$proposed.how, a.findings[0].$proposed.by, a.findings[0].$proposed.key], ['wontfix', 'coordinator', 'neg']);
  const m = await reviewModel(dir);
  assert.equal(m.ann.findings[0].$proposed.reason, 'the gateway validates amounts first');
  assert.ok(Object.values(m.callouts).flat().some((c) => c.anchor?.kind === 'finding' && c.anchor.i === 0), 'still in the code');
  const rows = text(buildRows(w, st, { width: 160, tint: false, lens: 'services', ann: { ann: a, ...(await checkAnnotations(a, w)) } }));
  assert.match(rows, /coordinator proposes: dismiss, won't fix, the gateway validates amounts first · R accept/);
  // the reviewer accepts it: dismissed, as if they had, and said who proposed it
  assert.match(fr('dismiss', dir, '--accept', 'neg'), /accepted: finding neg dismissed \(won't fix: the gateway validates amounts first\)/);
  const d = readState(dir).dismissed[0];
  assert.deepEqual([d.id, d.how, d.proposedBy], ['neg', 'wontfix', 'coordinator']);
  frFails(/no dismissal proposed for neg/, 'dismiss', dir, '--accept', 'neg');
  frFails(/dismissed this finding already/, 'dismiss', dir, '--finding', 'neg', '--wontfix', '--reason', 'again', '--propose');
  // another, rejected through the web: it stays, and is not proposed again
  fr('dismiss', dir, '--finding', 'two', '--irrelevant', '--reason', 'not reachable', '--propose', '--by', 'the triage agent');
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile: path.join(top, 'fb-p.jsonl') });
  await r['GET review']({ root: known.root });
  assert.throws(() => r['POST proposal']({}, { root: known.root, key: 'two', verdict: 'maybe' }), /accept or reject/);
  await r['POST proposal']({}, { root: known.root, key: 'two', verdict: 'reject', reason: 'it is reachable from the batch job' });
  const list = JSON.parse(fr('dismiss', dir, '--proposals', '--json'));
  assert.deepEqual(list.map((p) => [p.key, p.state, p.by, p.decided?.reason ?? null]), [['neg', 'accepted', 'coordinator', null], ['two', 'rejected', 'the triage agent', 'it is reachable from the batch job']]);
  assert.match(fr('dismiss', dir, '--proposals'), /two {2}rejected: kept \(it is reachable from the batch job\)/);
  frFails(/the reviewer kept this finding \(it is reachable from the batch job\): don't propose it again/, 'dismiss', dir, '--finding', 'two', '--irrelevant', '--reason', 'still', '--propose');
  assert.equal(readState(dir).dismissed.length, 1);
  update(dir, (s) => ((s.proposals = []), (s.dismissed = [])));
});
