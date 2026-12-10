// The review as data for the atf-web workspace (src/model.mjs, web/server.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { reviewModel } from '../src/model.mjs';
import { update, setMarks, addComment, readState } from '../src/state.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
before(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-model-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.feature-review', 'annotations.json'), JSON.stringify(sampleAnnotations(), null, 2));
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

test('the model: files with hunk ids, groups with their parts resolved, notes under their lines, as plain JSON', async () => {
  const m = await reviewModel(dir);
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'nothing but JSON');
  assert.equal(m.repos.length, 2);
  const hunks = m.files.flatMap((f) => f.hunks);
  assert.ok(hunks.length && hunks.every((h) => /^[\w.-]+:H\d+$/.test(h.id) && h.lines.length));
  // groups: in the file's order, their units known; the rest not grouped
  const ann = sampleAnnotations();
  assert.deepEqual(m.groups.map((g) => g.gid), ann.groups.map((g) => g.id));
  assert.ok(m.groups.every((g) => g.parts.every((p) => p.res && 'ok' in p.res)));
  assert.equal(m.order.length, hunks.length + m.files.filter((f) => !f.hunks.length).length);
  // every citation carries its resolution
  const f0 = m.ann.findings[0];
  assert.equal(f0.ref.$res.ok, true);
  assert.ok(f0.ref.$res.units.length);
  // the finding is a note under its line, pointing back at it
  const all = Object.values(m.callouts).flat();
  const c = all.find((x) => x.anchor?.kind === 'finding' && x.anchor.i === 0);
  assert.ok(c, JSON.stringify(all.map((x) => x.key)));
  assert.equal(c.to, f0.ref.$res.to);
  assert.ok(!('src' in c));
  assert.equal(typeof m.check.errors.length, 'number');
});

test('the reviewer state: marks, and comments where their line is now', async () => {
  let m = await reviewModel(dir);
  const h = m.files.find((f) => f.hunks.length).hunks[0];
  const f = m.files.find((x) => x.hunks.includes(h));
  const line = h.lines.find(([t]) => t === '+');
  update(dir, (st) => {
    setMarks(st, [h.key], true);
    addComment(st, { repo: f.repo, file: f.file, side: 'new', line: line[3], quote: line[1], hunk: h.key }, 'why here?');
  });
  m = await reviewModel(dir);
  assert.deepEqual(m.state.marks, [h.key]);
  assert.deepEqual(m.state.comments.map((c) => [c.text, c.loc.line, c.loc.outdated]), [['why here?', line[3], false]]);
});

test('the server part: only the folders of projects ATF knows', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({
    projects: () => [known],
    project: (root) => {
      if (root !== known.root) throw new Error('unknown project');
      return known;
    },
    log: () => {},
  });
  assert.deepEqual((await r['GET reviews']())[known.root].map((x) => [x.dir, x.how, x.where]), [[dir, 'project', '']]);
  const got = await r['GET review']({ root: known.root });
  assert.equal(got.model.name, path.basename(dir));
  assert.match((await r['GET stamp']({ root: known.root })).stamp, /^\d/);
  assert.throws(() => r['GET stamp']({ root: '/etc/.atf' }), /unknown project/);
});

test('the server part: a review in a folder of the project (the feature beside the plan\'s documents)', async () => {
  const proj = fs.mkdtempSync(path.join(top, 'proj-'));
  fs.mkdirSync(path.join(proj, 'docs'));
  fs.symlinkSync(dir, path.join(proj, 'review'));
  const known = { root: path.join(proj, '.atf'), dir: proj };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { added: path.join(top, 'added-none.json') });
  assert.deepEqual((await r['GET reviews']())[known.root].map((x) => [x.how, x.where]), [['folder', 'review']]);
  const got = await r['GET review']({ root: known.root });
  assert.equal(got.dir, path.join(proj, 'review')); // (as found: a link stays in the project)
  assert.equal(got.model.name, 'review'); // (named after its folder)
  fs.unlinkSync(path.join(proj, 'review')); // (the link, not the sample)
  assert.deepEqual(await r['GET reviews'](), { [known.root]: [] });
  assert.deepEqual(await r['GET review']({ root: known.root }), { none: true, dir: proj });
});

test("the server part: a plan's reviews: its tasks' directories, what its tasks recorded, the project's folders, folders added; only those are read", async () => {
  const proj = fs.mkdtempSync(path.join(top, 'plans-'));
  const fake = (d) => (fs.mkdirSync(path.join(d, '.feature-review'), { recursive: true }), fs.writeFileSync(path.join(d, '.feature-review', 'annotations.json'), '{}'), d);
  fs.symlinkSync(dir, path.join(proj, 'T3-cancellation')); // a task directory (a real review: opened below)
  fake(path.join(proj, 'review')); // a folder no task claims
  fs.mkdirSync(path.join(proj, 'docs')); // no review
  const elsewhere = fake(path.join(top, 'elsewhere', 'fix-2')); // outside the project: only through the task that recorded it
  const mine = fake(path.join(top, 'mine')); // added by hand
  const known = { root: path.join(proj, '.atf'), dir: proj };
  const tasks = {
    T3: { id: 'T3', title: 'Cancellation', holder: 'lea@example.com', status: 'in_progress', workspace: { name: 'T3-cancellation', branch: 'atf/p/T3' }, artifacts: [] },
    T5: { id: 'T5', title: 'Prepare the review', holder: 'greg@example.com', status: 'done', artifacts: [{ kind: 'file', ref: path.join(elsewhere, '.feature-review', 'annotations.json') }, { kind: 'file', ref: 'notes.md' }] },
  };
  const atf = { projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), plans: () => [{ id: 'p1', status: 'active', tasks }, { id: 'p2', status: 'active', tasks: {} }], log: () => {} };
  // (one person's plan: who holds a task is not said, it is always them)
  const solo = routes({ ...atf, plans: () => [{ id: 'p1', status: 'active', tasks: { T3: tasks.T3 } }] }, { added: path.join(top, 'added-none.json') });
  assert.equal(solo['GET reviews']()[known.root][0].task.holder, null);
  const addedFile = path.join(top, 'added.json');
  const r = routes(atf, { added: addedFile });
  const list = () => r['GET reviews']()[known.root];
  assert.deepEqual(
    list().map((x) => [x.how, x.where, x.plans, x.task?.id ?? null, x.task?.holder ?? null]),
    [
      ['task', 'T3-cancellation', ['p1'], 'T3', 'lea@example.com'],
      ['artifact', path.join(top, 'elsewhere', 'fix-2'), ['p1'], 'T5', 'greg@example.com'],
      ['folder', 'review', null, null, null],
    ],
  );
  // a review is read by its folder, and only one of the list
  const got = await r['GET review']({ root: known.root, review: path.join(proj, 'T3-cancellation') });
  assert.equal(got.model.name, 'T3-cancellation');
  assert.match(r['GET stamp']({ root: known.root, review: path.join(proj, 'review') }).stamp, /^\d/);
  assert.equal(r['GET stamp']({ root: known.root, review: dir }).stamp, r['GET stamp']({ root: known.root, review: path.join(proj, 'T3-cancellation') }).stamp); // (the link's target: the same review)
  assert.throws(() => r['GET stamp']({ root: known.root, review: '/etc' }), /not a review/);
  assert.throws(() => r['POST mark']({}, { root: known.root, review: path.join(proj, 'docs'), units: ['0123456789abcdef'], on: true }), /not a review/);
  // added by hand: in the home folder, with a review; kept for the project; taken off again
  const home = process.env.HOME;
  process.env.HOME = top;
  try {
    assert.throws(() => r['POST review-add']({}, { root: known.root, dir: '/etc' }), /home folder/);
    assert.throws(() => r['POST review-add']({}, { root: known.root, dir: path.join(top, 'nothing-here') }), /no folder/);
    assert.throws(() => r['POST review-add']({}, { root: known.root, dir: path.join(proj, 'docs') }), /has no review/);
    const a = r['POST review-add']({}, { root: known.root, dir: '~/mine' });
    assert.deepEqual([a.review.how, a.review.where], ['added', '~/mine']);
    assert.deepEqual(JSON.parse(fs.readFileSync(addedFile, 'utf8'))[known.root], [fs.realpathSync(mine)]);
    assert.ok(routes(atf, { added: addedFile })['GET reviews']()[known.root].some((x) => x.how === 'added')); // (kept: another server reads it)
    r['POST review-remove']({}, { root: known.root, dir: a.review.dir });
    assert.ok(!list().some((x) => x.how === 'added'));
    assert.ok(fs.existsSync(path.join(mine, '.feature-review', 'annotations.json'))); // (nothing deleted)
    // the picker's Another folder: the folders of one in the home folder, which hold a review, which have some inside
    const ls = r['GET folders']({ path: '~' });
    assert.equal(ls.dir, fs.realpathSync(top));
    const by = Object.fromEntries(ls.entries.map((e) => [e.name, e]));
    assert.ok(by.mine.review > 0 && by.mine.inside === 0); // a review
    assert.deepEqual([by.elsewhere.review, by.elsewhere.inside], [null, 1]); // one inside (fix-2)
    assert.ok(!ls.entries.some((e) => e.name === '.feature-review') && ls.entries.every((e) => !fs.statSync(path.join(top, e.name)).isFile()));
    assert.equal(r['GET folders']({ path: '~/mine' }).review > 0, true); // (the folder itself)
    assert.throws(() => r['GET folders']({ path: '/etc' }), /home folder/);
    assert.throws(() => r['GET folders']({ path: '~/nothing-here' }), /no folder/);
    // the find: every folder below (fd where installed, else a walk), those with a review named
    const all = r['GET folders-all']({ path: '~' });
    assert.ok(all.folders.includes('elsewhere/fix-2') && all.folders.includes('mine'));
    assert.ok(all.reviews.includes('elsewhere/fix-2') && all.reviews.includes('mine') && !all.reviews.includes('elsewhere'));
    assert.ok(!all.folders.some((f) => f.split('/').includes('.feature-review')));
    fs.mkdirSync(path.join(mine, 'gateway', 'src'), { recursive: true }); // (inside a review: not listed)
    assert.ok(!r['GET folders-all']({ path: '~/elsewhere' }).folders.some((f) => f.includes('gateway')));
    assert.ok(!routes(atf, { added: addedFile })['GET folders-all']({ path: '~' }).folders.some((f) => f.startsWith('mine/')));
    assert.throws(() => r['GET folders-all']({ path: '/etc' }), /home folder/);
  } finally {
    process.env.HOME = home;
  }
});

test('the server part writes what fr writes: marks, comments, feedback; nothing for a folder without a review', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const feedbackFile = path.join(top, 'feedback.jsonl');
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile });
  const m = (await r['GET review']({ root: known.root })).model;
  const h = m.files.find((f) => f.hunks.length).hunks[1] ?? m.files.find((f) => f.hunks.length).hunks[0];
  const f = m.files.find((x) => x.hunks.includes(h));
  // marks
  const done = await r['POST mark']({}, { root: known.root, units: [h.key], on: true });
  assert.ok(done.ok && done.stamp);
  assert.ok(readState(dir).marks[h.key]);
  await r['POST mark']({}, { root: known.root, units: [h.key], on: false });
  assert.ok(!readState(dir).marks[h.key]);
  assert.throws(() => r['POST mark']({}, { root: known.root, units: ['../x'], on: true }), /hunk keys/);
  // comments: add, edit, delete
  const l = h.lines.find(([t]) => t !== '-');
  const { comment } = await r['POST comment']({}, { root: known.root, at: { repo: f.repo, file: f.file, side: 'new', line: l[3], quote: l[1], hunk: h.key }, text: 'here?' });
  assert.equal(readState(dir).comments.find((c) => c.id === comment.id).text, 'here?');
  assert.equal(readState(dir).comments.find((c) => c.id === comment.id).md, true); // written in the Markdown field
  await r['POST comment-edit']({}, { root: known.root, id: comment.id, text: 'here!' });
  assert.equal(readState(dir).comments.find((c) => c.id === comment.id).text, 'here!');
  await r['POST comment-delete']({}, { root: known.root, id: comment.id });
  assert.ok(!readState(dir).comments.some((c) => c.id === comment.id));
  assert.throws(() => r['POST comment']({}, { root: known.root, at: { repo: f.repo, file: f.file }, text: '  ' }), /empty/);
  // feedback, into the log fr feedback reads
  await r['POST feedback']({}, { root: known.root, verdict: 'wrong', note: 'not so', target: { about: 'agent:finding:deleted-check', text: 'the note', repo: f.repo, file: f.file, line: { side: 'new', n: l[3] } } });
  const e = JSON.parse(fs.readFileSync(feedbackFile, 'utf8').trim());
  assert.deepEqual([e.verdict, e.note, e.about, e.feature, e.line.n], ['wrong', 'not so', 'agent:finding:deleted-check', dir, l[3]]);
  assert.throws(() => r['POST feedback']({}, { root: known.root, verdict: 'meh', target: { about: 'x' } }), /verdict/);
  // another project's folder, or one without a review
  assert.throws(() => r['POST mark']({}, { root: '/elsewhere/.atf', units: [h.key], on: true }), /unknown project/);
});

test('asking from atf-web: the agent started in a session with the first question, later ones typed in; kept like fr keeps them', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const started = [];
  const typed = [];
  const live = new Map();
  const sessions = {
    start: async (o) => (started.push(o), live.set('ws-1', { id: 'ws-1', name: o.name, exited: false }), { id: 'ws-1', name: o.name }),
    input: async (id, t) => typed.push([id, t]),
    get: (id) => live.get(id) ?? null,
  };
  const prev = { FR_AGENT: process.env.FR_AGENT, FR_AGENT_DEFINITION: process.env.FR_AGENT_DEFINITION };
  process.env.FR_AGENT = 'fakeagent';
  try {
    const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {}, sessions }, { feedbackFile: path.join(top, 'fb.jsonl') });
    const m = (await r['GET review']({ root: known.root })).model;
    const h = m.files.find((f) => f.hunks.length).hunks[0];
    const f = m.files.find((x) => x.hunks.includes(h));
    const l = h.lines.find(([t]) => t !== '-');
    const a1 = await r['POST ask']({}, { root: known.root, question: 'Why this?', at: { repo: f.repo, file: f.file, side: 'new', line: l[3], quote: l[1], hunk: h.key }, target: { repo: f.repo, file: f.file, line: { side: 'new', n: l[3] }, quote: l[1] } });
    assert.equal(a1.agent.started, true);
    assert.equal(started.length, 1);
    const argv = started[0].argv;
    assert.equal(argv[4], 'fakeagent', 'the agent’s CLI, through a login shell');
    assert.match(argv.at(-1), /Question:\nWhy this\?/, 'the first question: its first prompt');
    assert.match(argv.at(-1), new RegExp(`"asked": "${a1.id}"`));
    assert.equal(started[0].root, known.root);
    // the second: typed into the same session
    const a2 = await r['POST ask']({}, { root: known.root, question: 'And that?', at: { callout: 'finding:0' }, target: { text: 'the note' } });
    assert.equal(a2.agent.started, false);
    assert.equal(started.length, 1);
    assert.match(typed[0][1], /\[fr\] A question from the reviewer\.[\s\S]*And that\?/);
    // kept in the state, where they were asked, waiting
    const st = readState(dir);
    assert.deepEqual(st.questions.map((q) => [q.id, q.question, q.callout ?? null, q.line ?? null]), [[a1.id, 'Why this?', null, l[3]], [a2.id, 'And that?', 'finding:0', null]]);
    const m2 = (await r['GET review']({ root: known.root })).model;
    assert.deepEqual(m2.state.waiting, [a1.id, a2.id]);
    assert.equal(m2.state.questions[0].loc.line, l[3], 'its line, where it is now');
    // ended: the next question starts it again
    live.get('ws-1').exited = true;
    await r['POST ask']({}, { root: known.root, question: 'Again?', at: {}, target: null });
    assert.equal(started.length, 2);
    assert.equal((await r['GET agent']({ root: known.root })).session?.id, 'ws-1');
    // deleting a waiting question
    await r['POST question-delete']({}, { root: known.root, id: a2.id });
    assert.ok(!readState(dir).questions.some((q) => q.id === a2.id));
    // the peek: a file of the change, whole, its hunk in place; nothing outside the worktree
    const pk = await r['GET peek']({ root: known.root, repo: f.repo, file: f.file, side: 'new' });
    assert.ok(pk.diff && pk.lines.some((x) => x.t === '+'));
    await assert.rejects(async () => r['GET peek']({ root: known.root, repo: f.repo, file: '../../etc/passwd', side: 'new' }), /inside the worktree/);
  } finally {
    for (const [k, v] of Object.entries(prev)) v == null ? delete process.env[k] : (process.env[k] = v);
  }
});

test('asking the coordinator: the question with where it was asked, nothing kept', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const before = readState(dir).questions.length;
  const { text } = await r['POST coordinator-text']({}, { root: known.root, question: 'Who decided this?', target: { repo: 'gateway', file: 'src/A.java', line: { side: 'new', n: 3 }, quote: 'int a;' } });
  assert.match(text, /^\[fr\] A question from the reviewer/);
  assert.match(text, /Where: at gateway\/src\/A\.java:\+3[\s\S]*the line: int a;/);
  assert.match(text, /Question:\nWho decided this\?$/);
  assert.match((await r['POST coordinator-text']({}, { root: known.root, question: 'And overall?', target: null })).text, /Where: about the whole change/);
  assert.throws(() => r['POST coordinator-text']({}, { root: known.root, question: ' ', target: null }), /empty/);
  assert.equal(readState(dir).questions.length, before);
});

test('the peek lists what a line points at, as fr does: what it names first, then the item’s citations; each place’s code by its number', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const ann = sampleAnnotations();
  const fi = ann.findings.findIndex((f) => f.ref);
  const got = await r['POST peek-targets']({}, { root: known.root, src: { list: 'findings', i: fi }, row: null });
  assert.ok(got.id && got.targets.length, JSON.stringify(got));
  const t0 = got.targets[0];
  assert.equal(t0.how, 'cited');
  assert.ok(t0.label.where.includes(t0.file));
  const code = await r['GET peek-target']({ root: known.root, id: got.id, n: '0' });
  assert.ok(code.lines.length);
  // a line naming a file of the change: that first
  const f = (await r['GET review']({ root: known.root })).model.files.find((x) => x.hunks.length);
  const named = await r['POST peek-targets']({}, { root: known.root, src: { list: 'findings', i: fi }, row: `see ${f.file.split('/').pop()} for it` });
  assert.equal(named.targets[0].file, f.file);
  // a line linking another part of the review: that part, as an entry of the list
  const g = ann.groups[0];
  const linked = await r['POST peek-targets']({}, { root: known.root, src: null, row: null });
  assert.deepEqual(linked.targets, []);
  const sec = await r['POST peek-targets']({}, { root: known.root, src: { list: 'groups', i: 0 }, row: `[the group](#group:${g.id})` });
  assert.ok(sec.targets.some((t) => t.section?.entry === 'group:0' || t.how === 'section'), JSON.stringify(sec.targets.map((t) => [t.how, t.section])));
  // not a list of the file, nor a place outside it
  assert.equal(await r['POST peek-targets']({}, { root: known.root, src: { list: '__proto__', i: 0 }, row: null }).then((x) => x.targets.length), 0);
  await assert.rejects(async () => r['GET peek-target']({ root: known.root, id: 'nope', n: '0' }), /peek again/);
});

test('without workspace sessions (an older atf-web): asking says why, nothing kept', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: () => known, log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const before = readState(dir).questions.length;
  await assert.rejects(async () => r['POST ask']({}, { root: known.root, question: 'x?', at: {}, target: null }), /workspace sessions/);
  assert.equal(readState(dir).questions.length, before);
});

test('the Markdown field: pasted code is told from prose and Markdown', async () => {
  const { looksLikeCode } = await import('../web/mdedit.mjs');
  assert.equal(looksLikeCode('public int add(int a, int b) {\n    return a + b;\n}'), true);
  assert.equal(looksLikeCode('replicas: 3\nresources:\n  limits:\n    cpu: 1'), true);
  assert.equal(looksLikeCode('one line();'), false);
  assert.equal(looksLikeCode('A sentence that wraps\nonto a second line.'), false);
  assert.equal(looksLikeCode('- a list;\n- of things;'), false);
  assert.equal(looksLikeCode('```java\nint x;\n```'), false); // Markdown: formatted as such
});

test('coverage in the model: each changed file its lines (JaCoCo), each service its reports', async () => {
  const d = makeSample(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-cov-model-')));
  const report = path.join(d, 'refund-service', 'target/site/jacoco/jacoco.xml');
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, '<?xml version="1.0"?><report name="r"><package name="shop/refund"><sourcefile name="RefundService.java"><line nr="4" mi="0" ci="3" mb="0" cb="0"/><line nr="5" mi="0" ci="4" mb="1" cb="1"/><line nr="7" mi="3" ci="0" mb="0" cb="0"/></sourcefile></package></report>');
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(report, later, later); // newer than the file: trusted
  const m = await reviewModel(d);
  const f = m.files.find((x) => x.file.endsWith('refund/RefundService.java'));
  assert.equal(f.coverage.stale, false);
  const added = f.hunks.flatMap((h) => h.lines).filter(([t]) => t === '+').map(([, , , n]) => n);
  assert.ok(added.every((n) => n in f.coverage.lines), 'every added line has its state');
  assert.ok(Object.values(f.coverage.lines).some((s) => s === 'partly'));
  assert.deepEqual(Object.values(f.coverage.branches)[0], { missed: 1, taken: 1 });
  assert.equal(m.repos.find((r) => r.name === 'refund-service').coverage.reports, 1);
  assert.equal(m.repos.find((r) => r.name === 'gateway').coverage.reports, 0); // JVM code changed, no report
  assert.equal(m.files.find((x) => x.repo === 'gateway' && /\.java$/.test(x.file)).coverage, null);
  fs.rmSync(path.dirname(d), { recursive: true, force: true });
});

test('a test cited by its hunk: its method found in the hunk by the test’s name', async () => {
  const { methodLine } = await import('../web/lines.mjs');
  const hunk = (src) => src.split('\n').map((s, i) => ['+', s, null, i + 1]);
  const spock = hunk("class KeySpec extends Specification {\n    def 'a key is required'() {\n        expect: true\n    }\n    def \"a blank key is refused\"() {\n    }\n}");
  assert.equal(methodLine(spock, 'a key is required'), 2);
  assert.equal(methodLine(spock, 'A blank key is refused'), 5);
  assert.equal(methodLine(spock, 'something else entirely'), null);
  const junit = hunk('class RefundTest {\n    @Test\n    @DisplayName("books a refund once per key")\n    void once() {}\n\n    @Test\n    void refundTwiceIsBookedOnce() {}\n    @Test\n    void test_partial_refund() {}\n}');
  assert.equal(methodLine(junit, 'books a refund once per key'), 2); // over its annotations
  assert.equal(methodLine(junit, 'refund twice is booked once'), 6); // the identifier, camelCase
  assert.equal(methodLine(junit, 'partial refund'), 8); // test_ and snake_case
  assert.equal(methodLine(junit, 'RefundTest#refundTwiceIsBookedOnce()'), 6); // named by the method
  assert.equal(methodLine(hunk('void setUp() {\n  service.refund(1);\n}\nvoid refund() {}'), 'refund'), 4); // not the call
  // a line removed is not where the method is now; the old side for a deleted file
  const mixed = [['-', "    def 'gone'() {", 4, null], [' ', '    def x() {', 5, 4]];
  assert.equal(methodLine(mixed, 'gone'), null);
  assert.equal(methodLine(mixed, 'gone', 'old'), 4);
});
