// Threads (discovery §15): the reviewer's comments and the merge requests' discussions, as
// the coordinator brings them in and sends them out (src/threads.mjs, fr thread).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, update, addComment, deleteComment, locate, withReviewerState } from '../src/state.mjs';
import { importThread, linkThread, pendingSync, markSynced, forgetDeleted, replyTo, setStatus, takeOver, needsMe, syncStateOf, textHash } from '../src/threads.mjs';
import { checkAnnotations } from '../src/annotations.mjs';
import { buildRows } from '../src/rows.mjs';
import { plain } from '../src/md/term.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
let ws;
let RS; // refund-service's changed file, and a line of the diff in it
let line;
const text = (rows) => rows.map((r) => plain(r.segs)).join('\n');
before(async () => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-threads-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.feature-review', 'annotations.json'), JSON.stringify(sampleAnnotations(), null, 2));
  ws = await loadWorkspace(dir);
  const f = ws.repos.find((r) => r.name === 'refund-service').files.find((x) => x.file.endsWith('RefundService.java'));
  RS = f.file;
  line = f.hunks[0].lines.find(([t]) => t === '+')[3];
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

const alice = { name: 'alice' };
const me = { name: 'pat', me: true };
const discussion = (over = {}) => ({ id: 'd1', url: 'https://gitlab/x/-/merge_requests/1#note_1', repo: 'refund-service', file: RS, side: 'new', line, resolved: false, notes: [{ id: 'n1', author: alice, body: 'Why a set and not the ledger?', at: '2026-12-01T10:00:00Z' }], ...over });

test('a GitLab discussion comes in at its line, its replies and state brought up to date on each import', () => {
  const st = { comments: [] };
  const { thread: c, created } = importThread(st, ws, discussion());
  assert.ok(created);
  assert.deepEqual([c.repo, c.file, c.line, c.side, c.author.name, c.status, c.text, c.md], ['refund-service', RS, line, 'new', 'alice', 'open', 'Why a set and not the ledger?', true]);
  assert.ok(c.hunk && c.quote, 'placed on the diff, as a comment is');
  assert.equal(needsMe(c), null, "someone else's, the reviewer not in it");
  assert.equal(needsMe({ ...c, replies: [{ author: alice, text: '@pat, your take?' }] }, 'pat'), 'asks you');
  assert.equal(needsMe({ ...c, replies: [{ author: alice, text: 'ask @patrick' }] }, 'pat'), null);
  // the reviewer replies in fr: waiting to go out; then GitLab has it (matched by its text), and alice answers
  replyTo(st, c.id, 'The ledger is another service.');
  assert.equal(syncStateOf(c), 'pending');
  assert.deepEqual(pendingSync(st).map((p) => p.action), ['reply']);
  importThread(st, ws, discussion({ notes: [...discussion().notes, { id: 'n2', author: me, body: 'The ledger is another service.' }, { id: 'n3', author: alice, body: 'Fair, but it is lost on restart.' }] }));
  assert.equal(st.comments.length, 1, 'the same thread, not a second one');
  assert.deepEqual(c.replies.map((r) => [r.author?.name ?? 'me', r.link?.note]), [['me', 'n2'], ['alice', 'n3']]);
  assert.equal(needsMe(c), 'awaiting your reply');
  assert.deepEqual(pendingSync(st), []);
  // a third import changes nothing
  importThread(st, ws, discussion({ notes: [...discussion().notes, { id: 'n2', author: me, body: 'The ledger is another service.' }, { id: 'n3', author: alice, body: 'Fair, but it is lost on restart.' }] }));
  assert.equal(c.replies.length, 2);
  // resolved there by alice, who owns it: resolved here
  importThread(st, ws, discussion({ resolved: true, resolved_by: alice }));
  assert.equal(c.status, 'resolved');
});

test('who resolves: the owner; the author resolving the reviewer\'s thread makes it "to verify"; taking over', () => {
  const st = { comments: [] };
  const mine = addComment(st, { repo: 'refund-service', file: RS, side: 'new', line, quote: null, hunk: null, md: true }, 'Add a test for the second refund.');
  assert.equal(needsMe(mine), null, 'nobody answered yet: nothing new');
  assert.deepEqual(pendingSync(st).map((p) => p.action), ['post']);
  linkThread(st, mine.id, { url: 'https://gitlab/x#note_9', ref: 'd9' });
  assert.equal(mine.links[0].note, '9', 'its note, for an edit or a delete');
  assert.equal(syncStateOf(mine), 'posted');
  // the author resolves it on GitLab: to verify
  importThread(st, ws, { id: 'd9', resolved: true, resolved_by: alice, notes: [{ id: 'n9', author: me, body: 'Add a test for the second refund.' }, { id: 'n10', author: alice, body: 'Added.' }] });
  assert.deepEqual([mine.status, needsMe(mine), mine.resolvedBy.name], ['addressed', 'to verify', 'alice']);
  assert.deepEqual(pendingSync(st), [], 'already resolved there: nothing to send');
  setStatus(st, mine.id, 'resolved');
  assert.deepEqual(pendingSync(st), []);
  // reopened by the reviewer: to send
  setStatus(st, mine.id, 'open');
  assert.deepEqual(pendingSync(st).map((p) => p.action), ['reopen']);
  markSynced(st, mine.id);
  assert.deepEqual(pendingSync(st), []);
  // alice asks the reviewer's opinion: hers to resolve, until the reviewer takes it over
  const { thread: hers } = importThread(st, ws, discussion({ id: 'd2', url: null, notes: [{ id: 'm1', author: alice, body: '@pat what do you think?' }] }));
  assert.throws(() => setStatus(st, hers.id, 'resolved'), /alice owns this thread: take it over first/);
  takeOver(st, hers.id);
  assert.equal(needsMe(hers), 'awaiting your reply', 'she asked: the reviewer answers');
  replyTo(st, hers.id, 'Keep it.');
  assert.equal(needsMe(hers), 'yours', 'answered: theirs to resolve');
  setStatus(st, hers.id, 'resolved');
  assert.deepEqual(pendingSync(st).map((p) => [p.action, p.thread]), [['reply', hers.id], ['resolve', hers.id]]);
  // edited after posting, and deleted: both wait for the coordinator
  st.comments.find((x) => x.id === mine.id).text = 'Add a test for the second refund, with the same key.';
  assert.equal(syncStateOf(mine), 'changed');
  deleteComment(st, mine.id);
  assert.deepEqual(pendingSync(st).map((p) => p.action), ['reply', 'resolve', 'delete']);
  assert.ok(forgetDeleted(st, mine.id));
  assert.deepEqual(pendingSync(st).map((p) => p.action), ['reply', 'resolve']);
});

test('a thread on the merge request as a whole, and one whose line left the diff', () => {
  const st = { comments: [] };
  const { thread: mr } = importThread(st, ws, { id: 'd3', repo: 'gateway', notes: [{ id: 'x', author: alice, body: 'Please squash.' }] });
  assert.equal(mr.file, null);
  assert.deepEqual(locate(mr, ws), { file: null, side: null, line: null, outdated: false, mr: true });
  const { thread: old } = importThread(st, ws, discussion({ id: 'd4', line: 999 }));
  assert.deepEqual([old.file, old.line], [RS, 999]);
  assert.equal(locate(old, ws).outdated, true, 'on its file, outdated, as a moved comment is');
  // in fr: the merge request's under Discussion at the top; the outdated one on its file
  const rows = text(buildRows(ws, { marks: {}, comments: st.comments }, { width: 110, layout: 'unified', tint: false, lens: 'services' }));
  assert.match(rows, /Discussion {2}1 thread on the merge request/);
  assert.match(rows, /alice · .*\n.*Please squash\./);
  assert.match(rows, /alice · .* {2}outdated: was at \+999/);
});

test('fr shows a thread: its author, state, what it needs, replies; resolved folded until opened', () => {
  const st = { marks: {}, comments: [] };
  const { thread: c } = importThread(st, ws, discussion());
  replyTo(st, c.id, 'The ledger is another service.');
  linkThread(st, c.id, { ref: 'd1' }); // (synced: the reply waits to go)
  const rows = text(buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services' }));
  assert.match(rows, /┌ alice · .*/);
  assert.match(rows, /Why a set and not the ledger\?/);
  assert.match(rows, /┌ alice · .* {2}to send to GitLab/);
  assert.match(rows, /├ you · just now {2}not on GitLab yet/);
  setStatus(takeOver(st, c.id) && st, c.id, 'resolved');
  const folded = text(buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services' }));
  assert.match(folded, /┌ alice · .* {2}resolved .*▸ space shows it/);
  assert.doesNotMatch(folded, /Why a set/);
  const open = text(buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services', fold: new Map([[`t:${c.id}`, false]]) }));
  assert.match(open, /Why a set/);
  // layers: the threads others started (f 6) apart from the reviewer's comments (f 4)
  addComment(st, { repo: 'refund-service', file: RS, side: 'new', line, quote: null, hunk: null }, 'Mine, on the same line.');
  const only = (show) => text(buildRows(ws, st, { width: 120, layout: 'unified', tint: false, lens: 'services', show, fold: new Map([[`t:${c.id}`, false]]) }));
  assert.doesNotMatch(only({ threads: false }), /Why a set/);
  assert.match(only({ threads: false }), /Mine, on the same line/);
  assert.match(only({ comments: false }), /Why a set/);
  assert.doesNotMatch(only({ comments: false }), /Mine, on the same line/);
});

test('fr thread and fr comment for the coordinator and the agents', () => {
  fs.rmSync(path.join(dir, '.feature-review', 'state.json'), { force: true });
  const fr = (args, input) => execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), ...args], { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
  const fails = (re, args) => assert.throws(() => fr(args), (e) => re.test(String(e.stderr)));
  const file = path.join(top, 'discussions.json');
  fs.writeFileSync(file, JSON.stringify([discussion(), { id: 'd3', repo: 'gateway', notes: [{ id: 'x', author: 'bob', body: 'Please squash.' }] }]));
  assert.match(fr(['thread', dir, '--import', file]), /imported 2 discussion\(s\): 2 new, 0 brought up to date/);
  assert.match(fr(['thread', dir, '--import', '-'], JSON.stringify(discussion())), /0 new, 1 brought up to date/);
  let list = JSON.parse(fr(['comment', dir, '--list', '--json']));
  assert.deepEqual(list.map((c) => [c.by, c.place.split('/').pop()]), [['alice', `${RS.split('/').pop()}:+${line}`], ['bob', 'gateway (the merge request)']]);
  const id = list[0].id;
  // the agent replies for the reviewer; the reviewer's comment on a merge request
  assert.match(fr(['comment', dir, '--reply', id, '--text', 'Restarts lose `seen`: see the finding.']), /^reply \w+ to /);
  assert.match(fr(['comment', dir, '--at', 'gateway', '--text', 'Rebase on main, please.']), /on gateway \(the merge request\)/);
  list = JSON.parse(fr(['comment', dir, '--list', '--json']));
  assert.deepEqual(list[0].replies.map((r) => r.by), ['agent']);
  assert.equal(list[0].links[0].id, 'd1');
  // what waits to go out: the reply (its thread is on GitLab), the new comment
  const pending = JSON.parse(fr(['thread', dir, '--pending', '--json']));
  assert.deepEqual(pending.map((p) => p.action).sort(), ['post', 'reply']);
  const post = pending.find((p) => p.action === 'post');
  fr(['thread', dir, '--link', post.thread, '--url', 'https://gitlab/g/-/merge_requests/2#note_5', '--ref', 'd5']);
  const reply = pending.find((p) => p.action === 'reply');
  fr(['thread', dir, '--link', id, '--reply', reply.reply, '--ref', 'n7']);
  assert.match(fr(['thread', dir, '--pending']), /nothing waits to go to GitLab/);
  // resolving: the owner's; tasks as links (the own-agents case)
  fails(/alice owns this thread: take it over first/, ['thread', dir, '--resolve', id]);
  fr(['thread', dir, '--take', id]);
  assert.match(fr(['thread', dir, '--resolve', id]), /resolved/);
  assert.deepEqual(JSON.parse(fr(['thread', dir, '--pending', '--json'])).map((p) => p.action), ['resolve']);
  fr(['thread', dir, '--synced', id]);
  fr(['thread', dir, '--link', post.thread, '--kind', 'task', '--ref', 'T7']);
  assert.deepEqual(JSON.parse(fr(['comment', dir, '--list', '--json'])).find((c) => c.id === post.thread).links.map((l) => [l.kind, l.id]), [['gitlab', 'd5'], ['task', 'T7']]);
  fails(/give one of/, ['thread', dir, '--pending', '--take', id]);
  fails(/no thread nope/, ['thread', dir, '--take', 'nope']);
  assert.throws(() => fr(['thread', dir, '--import', '-'], 'not json'), (e) => /not JSON/.test(String(e.stderr)));
});

test('#thread:<id> links resolve, in fr check too; a missing one is an error', async () => {
  const st = { comments: [] };
  const { thread: c } = importThread(st, ws, discussion());
  const ann = sampleAnnotations();
  ann.findings[0].note += ` Discussed in [alice's thread](#thread:${c.id}).`;
  withReviewerState(ann, st);
  assert.deepEqual((await checkAnnotations(ann, ws)).errors, []);
  assert.equal(JSON.stringify(ann).includes('$threads'), false, 'not in the file, nor in the JSON the page gets');
  ann.findings[0].note += ' And [another](#thread:nope).';
  assert.match((await checkAnnotations(ann, ws)).errors.map((e) => e.msg).join('\n'), /#thread:nope: no thread nope/);
});

test('the web: reply, resolve (the owner), take over, edit only your own', async () => {
  fs.rmSync(path.join(dir, '.feature-review', 'state.json'), { force: true });
  update(dir, (st) => importThread(st, ws, discussion()));
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({ projects: () => [known], project: (root) => (root === known.root ? known : (() => { throw new Error('unknown project'); })()), log: () => {} }, { feedbackFile: path.join(top, 'fb.jsonl') });
  const id = readState(dir).comments[0].id;
  assert.throws(() => r['POST comment-edit']({}, { root: known.root, id, text: 'mine now' }), /not yours to edit/);
  assert.throws(() => r['POST comment-delete']({}, { root: known.root, id }), /not yours to delete/);
  const { reply } = r['POST reply']({}, { root: known.root, id, text: 'The ledger is another service.' });
  assert.ok(reply.id);
  assert.throws(() => r['POST thread-status']({}, { root: known.root, id, status: 'resolved' }), /alice owns this thread/);
  r['POST thread-take']({}, { root: known.root, id });
  r['POST thread-status']({}, { root: known.root, id, status: 'resolved' });
  let c = readState(dir).comments[0];
  assert.deepEqual([c.status, c.owner.me, c.replies.length], ['resolved', true, 1]);
  r['POST reply-edit']({}, { root: known.root, id, reply: reply.id, text: 'The ledger is a service of its own.' });
  r['POST reply-delete']({}, { root: known.root, id, reply: reply.id });
  c = readState(dir).comments[0];
  assert.equal(c.replies.length, 0);
  // the model: what it needs, the sync state, the merge request's own
  r['POST comment']({}, { root: known.root, at: { repo: 'gateway', mr: true }, text: 'Rebase, please.' });
  const m = (await r['GET review']({ root: known.root })).model;
  assert.equal(m.state.syncing, true);
  const mr = m.state.comments.find((x) => x.file == null);
  assert.deepEqual([mr.loc.mr, mr.$mine, mr.$sync], [true, true, 'unposted']);
  assert.equal(textHash(' a '), textHash('a'));
});

test("GitLab's own discussions import as they come: system notes skipped, the place from the position, resolved from the notes", () => {
  fs.rmSync(path.join(dir, '.feature-review', 'state.json'), { force: true });
  const gl = [
    { id: 'abc', individual_note: true, notes: [{ id: 1, system: true, body: 'added 1 commit', author: { username: 'alice' } }] },
    {
      id: 'def',
      individual_note: false,
      notes: [
        { id: 11, system: false, body: 'Why a set?', author: { username: 'alice', name: 'Alice A.' }, created_at: '2026-12-01T10:00:00Z', resolvable: true, resolved: true, resolved_by: { username: 'pat' }, position: { new_path: RS, old_path: RS, new_line: line, old_line: null } },
        { id: 12, system: false, body: 'Because.', author: { username: 'pat' }, created_at: '2026-12-01T11:00:00Z', resolvable: true, resolved: true, resolved_by: { username: 'pat' } },
      ],
    },
    { id: 'ghi', individual_note: true, notes: [{ id: 21, system: false, body: 'Squash, please.', author: { username: 'bob' }, resolvable: false }] },
  ];
  const fr = (args, input) => execFileSync(process.execPath, [path.resolve('bin/fr.mjs'), ...args], { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
  assert.throws(() => fr(['thread', dir, '--import', '-'], JSON.stringify(gl)), (e) => /say whose merge request with --repo/.test(String(e.stderr)));
  assert.match(fr(['thread', dir, '--import', '-', '--repo', 'refund-service', '--me', 'pat', '--mr-url', 'https://gitlab/x/-/merge_requests/3'], JSON.stringify(gl)), /imported 2 discussion\(s\): 2 new/);
  const [t, mr] = readState(dir).comments;
  assert.deepEqual([t.author.name, t.line, t.side, t.replies[0].author ?? 'me', t.links[0].url], ['alice', line, 'new', 'me', 'https://gitlab/x/-/merge_requests/3#note_11']);
  assert.deepEqual([t.status, t.owner.me], ['resolved', true], 'the reviewer resolved her thread there: they took it over');
  assert.deepEqual([mr.repo, mr.file, mr.author.name, mr.status, mr.resolvable], ['refund-service', null, 'bob', 'open', false]);
  // a reply makes it a thread on GitLab, resolvable: so in fr too, on the next import
  gl[2].individual_note = false;
  gl[2].notes = [{ ...gl[2].notes[0], resolvable: true, resolved: false }, { id: 22, system: false, body: 'Fine.', author: { username: 'pat' }, resolvable: true, resolved: false }];
  fr(['thread', dir, '--import', '-', '--repo', 'refund-service', '--me', 'pat'], JSON.stringify(gl));
  assert.equal(readState(dir).comments[1].resolvable, undefined);
});
