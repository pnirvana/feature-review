#!/usr/bin/env node
// fr: review a feature's change across the worktrees of a parent directory.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, withReviewerState, setThreads, setReview, update, addComment, editComment, deleteComment, commentPlace, questionPlace, locate, dismissFinding, dismissItem, markDismissed, ITEMS, restoreFinding, dismissalOf, DISMISS_HOW, proposeDismissal, acceptProposal, rejectProposal, findingHash } from '../src/state.mjs';
import { buildRows, highlightFiles } from '../src/rows.mjs';
import { annotationsPath, readAnnotations, checkAnnotations, unitIds, hunkRange, stamp, huntPath, readHunt, checkHunt } from '../src/annotations.mjs';
import { fit, plain } from '../src/md/term.mjs';
import { loadConfig, initConfig, SETTINGS } from '../src/config.mjs';
import { configureTheme } from '../src/ui/theme.mjs';
import { overviewRows, TABS } from '../src/overview.mjs';
import { importThread, fromGitLab, isGitLabDiscussion, linkThread, pendingSync, markSynced, forgetDeleted, replyTo, setStatus, takeOver, isMe, ownerOf, statusOf, needsMe, nameOf } from '../src/threads.mjs';
import { feedbackPath, readFeedback, feedbackReport, parseSince, dismissalFeedback } from '../src/feedback.mjs';

const USAGE = `usage: fr [dir] [options]          the viewer (or --print)
       fr hunks [dir] [--json]      the hunks with their ids, for citing them
       fr guidelines [dir] [--json] the rules the review holds the change to (organisation,
                                    the coding agents', repository, feature)
       fr check [dir] [--stamp]     check the annotation file (--hunt: the hunt's file instead)
       fr config [init]             the settings in effect; init writes the settings file
       fr feedback [--since 2w] [--json]  what the feedback key (!) recorded, by kind
       fr comment [dir] --at <repo>/<file>[:<line>] | --question <q-id>  [--text T]
                                    a review comment, in Markdown, from the text or stdin
       fr comment [dir] --edit <id> [--text T] | --delete <id> | --list [--json]
                                    change, delete one the agent wrote; list them all
       fr comment [dir] --reply <id> [--text T]   the agent's reply to a thread, for the reviewer
       fr thread [dir] --import <FILE|->  [--repo R --me USER --mr-url URL]
                                    GitLab discussions (JSON: as GitLab's API gives them,
                                    or fr's form; - stdin) into the review: added, or
                                    brought up to date
       fr thread [dir] --link <id> --url U | --ref R  [--kind gitlab|task] [--reply RID]
                                    what a thread (or a reply) became there: a note, a task
       fr thread [dir] --pending [--json]   what waits to go to GitLab (to show the reviewer)
       fr thread [dir] --synced <id> | --forget <id>   resolved / reopened, deleted there
       fr thread [dir] --take <id> | --resolve <id> | --reopen <id>   on the reviewer's word
       fr round [dir] [--note T]   end the round of review: the code as it is now recorded (a
                                    ref per worktree), what changed since shows from then on
       fr round [dir] --list [--json]   the rounds ended so far
       fr round [dir] --brief [--json]  for the re-review agent: the round to look back at,
                                    the hunks changed since, its findings, the dismissals,
                                    the threads to answer, the reviewer's verdicts
       fr resolution [dir] --list [--json]   how each issue of the round before was resolved
                                    (the annotations' resolutions), and the reviewer's verdict
       fr resolution [dir] --confirm <id> | --reopen <id> [--reason R] | --undo <id>
                                    the reviewer's verdict (a finding's id or a thread's)
       fr dismiss [dir] --finding <id|#n> --wontfix | --irrelevant  [--reason R]
       fr dismiss [dir] --undo <id> | --list [--json]
                                    a finding dismissed (it is not shown, and one like
                                    it is folded); undo it; the dismissed findings
       fr dismiss [dir] --finding <id|#n> --wontfix | --irrelevant --reason R --propose [--by B]
                                    the coordinator proposes it: the finding stays shown,
                                    marked, until the reviewer accepts or rejects it
       fr dismiss [dir] --proposals [--json] | --accept <id> | --reject <id> [--reason R]
                                    the proposals and the reviewer's decisions; decide one

<dir> (default: the current directory) is a parent directory with one git worktree
per service, or a single worktree. Each worktree is compared from its merge base with
origin's default branch to its working tree (uncommitted and untracked files
included). Override the base in <dir>/feature-review.toml: base = "origin/x", or per
worktree: [base] <worktree> = "origin/x".

Guidelines: Markdown files in ~/.config/feature-review/guidelines/ (every review),
what the coding agents are told (~/.pi/agent/AGENTS.md, ~/.copilot/, ~/.claude/CLAUDE.md, …, and the
AGENTS.md above the worktrees), the worktrees' own (AGENTS.md, CONTRIBUTING.md, ADRs,
…), and the feature's in
<dir>/.feature-review/guidelines/ or guidelines = ["…"] in <dir>/feature-review.toml.

Settings (vi mode, layout, theme, editor, …): ~/.config/feature-review/config.toml;
fr config shows them, fr config init writes the file with every option explained.

The annotation file is <dir>/.feature-review/annotations.json (docs/annotations.md).
fr check resolves every citation and exits 1 on errors; --stamp then records the
state of the code the annotations fit, so the viewer can tell when they are stale.

options:
  --print           print the review instead of opening the viewer
  --overview        with --print: the overview instead (design, names, contracts, rollout)
  --plain           with --print: no colours
  --width N         with --print: the width (default: the terminal's, or 120)
  --layout L        auto | split | unified (default auto: split from 110 columns)
  --lens L          groups | services (default groups, when there are annotations)
  --highlight M     auto | bat | builtin | none (default auto: bat if installed)
                    (these three override the settings file)
  --since T         with feedback: only entries since T (2w, 10d, 36h or a date)
  --at P            with comment: where, as fr cites: repo/file:12 (the new side), :-9 (a
                    removed line, at the base), or repo/file (the whole file)
  --question ID     with comment: where the reviewer asked that question (q-…)
  --text T          with comment: the comment (Markdown); else read from stdin
  --edit ID         with comment: replace that comment's text (one the agent wrote)
  --delete ID       with comment: delete that comment (one the agent wrote)
  --list            with comment: the comments, with their ids, places and authors;
                    with dismiss: the dismissed findings, and whether the file still has them
  --finding F       with dismiss: the finding, by its id, or #n (its place in the
                    annotation file's findings, from 1); another entry to check:
                    caller#n, contract#n, test#n, name#n
  --wontfix         with dismiss: a deliberate choice not to fix it
  --irrelevant      with dismiss: the agent was wrong (also recorded as feedback: wrong)
  --reason R        with dismiss: why, in a sentence
  --undo ID         with dismiss: show that finding again (its id, or the key --list shows)
  --propose         with dismiss --finding: a proposal for the reviewer, not a dismissal
  --by B            with --propose: who proposes it (default: coordinator)
  --proposals       with dismiss: the dismissals proposed, and what the reviewer decided
  --accept ID       with dismiss: the reviewer accepts a proposal (the finding is dismissed)
  --reject ID       with dismiss: the reviewer rejects it (the finding stays; not proposed again)
  --json            with hunks, guidelines, check, feedback, the lists and round --brief: JSON
  -h, --help        this help

Review state (marks, comments) is kept in <dir>/.feature-review/.`;

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      print: { type: 'boolean' },
      overview: { type: 'boolean' },
      plain: { type: 'boolean' },
      width: { type: 'string' },
      layout: { type: 'string' },
      lens: { type: 'string' },
      highlight: { type: 'string' },
      json: { type: 'boolean' },
      stamp: { type: 'boolean' },
      hunt: { type: 'boolean' },
      since: { type: 'string' },
      at: { type: 'string' },
      question: { type: 'string' },
      text: { type: 'string' },
      edit: { type: 'string' },
      delete: { type: 'string' },
      list: { type: 'boolean' },
      finding: { type: 'string' },
      wontfix: { type: 'boolean' },
      irrelevant: { type: 'boolean' },
      reason: { type: 'string' },
      note: { type: 'string' },
      undo: { type: 'string' },
      reply: { type: 'string' },
      import: { type: 'string' },
      link: { type: 'string' },
      url: { type: 'string' },
      ref: { type: 'string' },
      kind: { type: 'string' },
      pending: { type: 'boolean' },
      repo: { type: 'string' },
      me: { type: 'string' },
      'mr-url': { type: 'string' },
      synced: { type: 'string' },
      forget: { type: 'string' },
      take: { type: 'string' },
      resolve: { type: 'string' },
      reopen: { type: 'string' },
      confirm: { type: 'string' },
      brief: { type: 'boolean' },
      propose: { type: 'boolean' },
      by: { type: 'string' },
      proposals: { type: 'boolean' },
      accept: { type: 'string' },
      reject: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
} catch (e) {
  console.error(`fr: ${e.message}\n\n${USAGE}`);
  process.exit(2);
}
const o = args.values;
if (o.help) {
  console.log(USAGE);
  process.exit(0);
}
const pos = [...args.positionals];
const cmd = ['hunks', 'guidelines', 'check', 'config', 'feedback', 'comment', 'dismiss', 'thread', 'round', 'resolution'].includes(pos[0]) ? pos.shift() : 'view';
let cfg;
try {
  cfg = loadConfig({ flags: { layout: o.layout, lens: o.lens, highlight: o.highlight } });
} catch (e) {
  console.error(`fr: ${e.message}`);
  process.exit(2);
}
const set = cfg.values;
const dir = path.resolve(cmd === 'config' || cmd === 'feedback' ? '.' : (pos[0] ?? '.'));
// piped into head or less that quits early: not an error
process.stdout.on('error', (e) => process.exit(e.code === 'EPIPE' ? 0 : 1));

const range = ([a, b]) => (a === b ? `${a}` : `${a}-${b}`);

async function hunks() {
  const ws = await loadWorkspace(dir);
  const sigText = (s) => [s.label?.toLowerCase(), s.text].filter(Boolean).join(': ');
  const list = unitIds(ws).map(({ id, unit, repo, f, h }) => ({
    id,
    repo,
    file: f.file,
    ...(f.old && f.old !== f.file ? { old_file: f.old } : {}),
    status: f.status,
    ...(h && f.status !== 'A' ? { old_lines: range(hunkRange(h, 'old')) } : {}),
    ...(h && f.status !== 'D' ? { new_lines: range(hunkRange(h, 'new')) } : {}),
    add: h ? h.lines.filter(([t]) => t === '+').length : 0,
    del: h ? h.lines.filter(([t]) => t === '-').length : 0,
    ...(h?.header ? { context: h.header } : {}),
    ...(f.dirty ? { uncommitted: true } : {}),
    ...(f.binary ? { binary: true } : {}),
    // what fr verified itself: an agent may skip explaining these
    ...(ws.signals.mechanical.has(unit) ? { mechanical: true } : {}),
    ...(ws.signals.units.get(unit)?.length ? { signals: ws.signals.units.get(unit).map(sigText) } : {}),
  }));
  if (o.json) return console.log(JSON.stringify(list, null, 2));
  for (const r of ws.repos) {
    console.log(`${r.name}${r.error ? `  ${r.error}` : `  base ${r.baseRef} ${r.base?.slice(0, 7)}`}`);
    const mine = list.filter((y) => y.repo === r.name);
    const w = Math.max(0, ...mine.map((y) => y.id.length));
    for (const x of mine) {
      const lines = [x.old_lines && `old ${x.old_lines}`, x.new_lines && `new ${x.new_lines}`].filter(Boolean).join(' ') || (x.status === 'R' ? `renamed from ${x.old_file}` : 'no lines');
      console.log(`  ${x.id.padEnd(w)}  ${x.status} ${x.file}  ${lines}  +${x.add} −${x.del}${x.context ? `  ${x.context}` : ''}${x.uncommitted ? '  (uncommitted)' : ''}${x.signals ? `  [${x.signals.join('; ')}]` : ''}`);
    }
  }
}

async function guidelinesCmd() {
  const { discover, readManifest } = await import('../src/workspace.mjs');
  const { guidelines, guidelinesText } = await import('../src/guidelines.mjs');
  const ws = discover(dir);
  const list = guidelines(ws, readManifest(ws.root));
  if (o.json) return console.log(JSON.stringify(list, null, 2));
  console.log(guidelinesText(ws, list));
}

async function check() {
  const ws = await loadWorkspace(dir);
  if (o.hunt) return checkHuntFile(ws);
  const { ann, error } = readAnnotations(ws.root);
  if (error || !ann) {
    const msg = error ?? `no annotation file: ${annotationsPath(ws.root)}`;
    if (o.json) console.log(JSON.stringify({ ok: false, errors: [{ at: '', msg }], warnings: [] }, null, 2));
    else console.error(`fr check: ${msg}`);
    process.exit(1);
  }
  const st = readState(ws.root);
  setThreads(ann, st); // links to the threads (#thread:<id>) resolve
  setReview(ann, st, ws.root); // the resolutions: checked against the rounds ended
  const res = await checkAnnotations(ann, ws);
  // a finding like one the reviewer dismissed: the agent drops it, or says what changed
  (Array.isArray(ann.findings) ? ann.findings : []).forEach((f, i) => {
    const m = dismissalOf(st, f);
    if (m && !m.exact) res.warnings.push({ at: `findings[${i}]`, msg: `like a finding the reviewer dismissed (${DISMISS_HOW[m.d.how]}${m.d.reason ? `: ${m.d.reason}` : ''}): drop it, or say in its note what changed since (fr dismiss --list)` });
  });
  const ok = res.errors.length === 0;
  let stamped = false;
  if (ok && o.stamp) {
    const p = annotationsPath(ws.root);
    fs.writeFileSync(`${p}.tmp`, JSON.stringify(stamp(ann, ws), null, 2) + '\n');
    fs.renameSync(`${p}.tmp`, p);
    stamped = true;
  }
  const citations = [...res.refs.values()].length;
  if (o.json) {
    console.log(JSON.stringify({ ok, errors: res.errors, warnings: res.warnings, groups: res.groups.length, citations, ungrouped: res.ungrouped, multi: res.multi, stamped }, null, 2));
  } else {
    for (const e of res.errors) console.log(`error   ${e.at}: ${e.msg}`);
    for (const w of res.warnings) console.log(`warning ${w.at}: ${w.msg}`);
    const grouped = res.ids.length - res.ungrouped.length;
    console.log(
      `${ok ? 'ok' : `${res.errors.length} error(s)`}: ${res.groups.length} group(s), ${citations} citation(s), ${grouped}/${res.ids.length} hunks grouped` +
        (stamped ? '; stamped with the current state of the code' : ok && !o.stamp ? '' : !ok && o.stamp ? '; not stamped (fix the errors first)' : ''),
    );
  }
  process.exit(ok ? 0 : 1);
}

/** fr check --hunt: the independent hunt's findings (.feature-review/hunt.json). */
async function checkHuntFile(ws) {
  const { hunt, error } = readHunt(ws.root);
  const res = error || !hunt ? { errors: [{ at: '', msg: error ?? `no hunt file: ${huntPath(ws.root)}` }], warnings: [], findings: 0 } : await checkHunt(hunt, ws);
  const ok = res.errors.length === 0;
  if (o.json) console.log(JSON.stringify({ ok, ...res }, null, 2));
  else {
    for (const e of res.errors) console.log(`error   ${e.at}: ${e.msg}`);
    for (const w of res.warnings) console.log(`warning ${w.at}: ${w.msg}`);
    console.log(`${ok ? 'ok' : `${res.errors.length} error(s)`}: ${res.findings} finding(s) in the hunt file`);
  }
  process.exit(ok ? 0 : 1);
}

function config() {
  if (pos[0] === 'init') {
    const { file, written } = initConfig();
    console.log(written ? `wrote ${file}: every option is commented out, uncomment what you change` : `${file} exists: not changed`);
    return;
  }
  if (pos[0]) throw new Error(`fr config ${pos[0]}: use fr config, or fr config init`);
  console.log(`${cfg.file}${cfg.exists ? '' : '  (not there: fr config init writes it)'}\n`);
  const w = Math.max(...SETTINGS.map((s) => s.key.length));
  for (const s of SETTINGS) {
    const src = cfg.sources[s.key];
    console.log(`${s.key.padEnd(w)}  ${JSON.stringify(set[s.key]).padEnd(12)}  ${src === cfg.file ? 'from the file' : src === 'default' ? 'default' : src === 'flag' ? 'from the command line' : `from ${src}`}`);
  }
}

function feedback() {
  const file = feedbackPath(process.env, set['feedback.file']);
  const { entries, bad } = readFeedback(file);
  const from = o.since ? parseSince(o.since) : -Infinity;
  const es = entries.filter((e) => Date.parse(e.at) >= from);
  if (o.json) return console.log(JSON.stringify(es, null, 2));
  console.log(feedbackReport(es, { bad, file }));
}

/**
 * fr comment: a review comment, as the reviewer's, written by the agent the reviewer asked
 * to (kept in the review state, marked as the agent's, its text Markdown).
 */
async function comment() {
  const modes = ['at', 'question', 'edit', 'delete', 'list', 'reply'].filter((k) => o[k] != null);
  if (modes.length !== 1) throw new Error('comment: give one of --at <repo>/<file>[:<line>], --question <q-id>, --edit <id>, --delete <id>, --reply <id>, --list');
  if (o.list) return listComments();
  if (o.delete) {
    const root = (await loadWorkspace(dir)).root;
    ownComment(readState(root), o.delete);
    update(root, (st) => deleteComment(st, o.delete));
    return console.log(`deleted comment ${o.delete}`);
  }
  const text = o.text ?? (process.stdin.isTTY ? '' : fs.readFileSync(0, 'utf8'));
  if (!text.trim()) throw new Error('comment: the comment is empty (--text, or the text on stdin)');
  if (text.length > 20000) throw new Error('comment: at most 20000 characters');
  const ws = await loadWorkspace(dir);
  if (o.reply) {
    let r;
    update(ws.root, (st) => (r = replyTo(st, o.reply, text.trim(), { by: 'agent' })));
    return console.log(`reply ${r.id} to ${o.reply}`);
  }
  if (o.edit) {
    ownComment(readState(ws.root), o.edit);
    let c;
    update(ws.root, (st) => (c = editComment(st, o.edit, text.trim(), true)));
    return console.log(`edited comment ${c.id} on ${placeOf(c)}`);
  }
  let want;
  if (o.question) {
    const { ann } = readAnnotations(ws.root);
    want = questionPlace(readState(ws.root), ann, o.question);
    if (!want) throw new Error(`comment: question ${o.question} was asked on text or on the whole change, not on code: name the place with --at`);
  } else {
    // a worktree's name alone: on its merge request as a whole
    if (ws.repos.some((r) => r.name === o.at)) {
      let c;
      update(ws.root, (st) => (c = addComment(st, { repo: o.at, file: null, side: null, line: null, quote: null, hunk: null, by: 'agent', md: true }, text.trim())));
      return console.log(`comment ${c.id} on ${placeOf(c)}`);
    }
    const repo = ws.repos.map((r) => r.name).filter((n) => o.at.startsWith(`${n}/`)).sort((a, b) => b.length - a.length)[0];
    if (!repo) throw new Error(`comment: --at ${o.at}: starts with no worktree's name (${ws.repos.map((r) => r.name).join(', ')})`);
    const m = o.at.slice(repo.length + 1).match(/^(.+?)(?::([+-]?)(\d+))?$/);
    want = { repo, file: m[1], side: m[2] === '-' ? 'old' : 'new', line: m[3] ? +m[3] : null };
  }
  const at = commentPlace(ws, want);
  let c;
  update(ws.root, (st) => (c = addComment(st, { ...at, by: 'agent', md: true }, text.trim())));
  console.log(`comment ${c.id} on ${placeOf(c)}`);
}

const placeOf = (c) => (c.file == null ? `${c.repo ?? 'the change'} (the merge request)` : `${c.repo}/${c.file}${c.line != null ? `:${c.side === 'old' ? '-' : '+'}${c.line}` : ''}`);

/**
 * A comment the agent may change: one it wrote. The reviewer's own comments are theirs
 * (they edit them in fr); throws, saying so, otherwise.
 */
function ownComment(st, id) {
  const c = st.comments.find((x) => x.id === id);
  if (!c) throw new Error(`comment: no comment ${id} (fr comment --list shows them)`);
  if (c.by !== 'agent') throw new Error(`comment: ${id} is the reviewer's comment: only they change it (write a new one, or ask them)`);
  return c;
}

/** fr comment --list: every comment, where it is now, who wrote it, its first line. */
async function listComments() {
  const ws = await loadWorkspace(dir);
  const st0 = readState(ws.root);
  const list = st0.comments.map((c) => {
    const at = locate(c, ws);
    const where = !at ? 'gone' : at.outdated ? 'outdated' : null;
    const now = at && !at.outdated ? { ...c, side: at.side, line: at.line } : c;
    // a thread (src/threads.mjs): who, its state, who resolves it, its replies, its links
    const thread = {
      ...(isMe(c.author) ? {} : { author: c.author.name }),
      ...(statusOf(c) !== 'open' ? { status: statusOf(c) } : {}),
      ...(c.owner ? { owner: nameOf(ownerOf(c)) } : {}),
      ...(needsMe(c, st0.gitlabUser) ? { needs: needsMe(c, st0.gitlabUser) } : {}),
      ...((c.replies ?? []).length ? { replies: c.replies.map((r) => ({ id: r.id, by: r.by === 'agent' ? 'agent' : nameOf(r.author ?? null), text: r.text, at: r.at })) } : {}),
      ...((c.links ?? []).length ? { links: c.links.map(({ hash, ...l }) => l) } : {}),
    };
    return { id: c.id, by: c.by === 'agent' ? 'agent' : isMe(c.author) ? 'reviewer' : c.author.name, place: placeOf(now), ...(where ? { state: where } : {}), text: c.text, ...thread };
  });
  if (o.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no comments');
  for (const c of list) {
    const first = c.text.split('\n').find((l) => l.trim()) ?? '';
    const tags = [c.status, c.needs, c.replies && `${c.replies.length} repl${c.replies.length === 1 ? 'y' : 'ies'}`, c.owner && `owned by ${c.owner}`].filter(Boolean).join(', ');
    console.log(`${c.id}  ${c.by.padEnd(8)}  ${c.place}${c.state ? ` (${c.state})` : ''}${tags ? `  [${tags}]` : ''}\n          ${first.length > 100 ? first.slice(0, 99) + '…' : first}`);
  }
}

/**
 * fr thread: the coordinator's side of the merge requests' threads (src/threads.mjs). It
 * imports GitLab's discussions, says what it posted or made of a thread, and asks what waits
 * to go out; the reviewer confirms everything before it goes (references/rounds.md).
 */
async function thread() {
  const modes = ['import', 'link', 'pending', 'synced', 'forget', 'take', 'resolve', 'reopen'].filter((k) => o[k] != null && o[k] !== false);
  if (modes.length !== 1) throw new Error('thread: give one of --import <FILE|->, --link <id>, --pending, --synced <id>, --forget <id>, --take <id>, --resolve <id>, --reopen <id>');
  const ws = await loadWorkspace(dir);
  if (o.pending) {
    const list = pendingSync(readState(ws.root));
    if (o.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('nothing waits to go to GitLab');
    for (const p of list) {
      const first = String(p.text ?? '').split('\n').find((l) => l.trim()) ?? '';
      console.log(`${p.action.padEnd(12)} ${p.thread}${p.reply ? `/${p.reply}` : ''}  ${p.repo ? placeOf(p) : ''}\n             ${first.length > 100 ? first.slice(0, 99) + '…' : first}`);
    }
    return;
  }
  if (o.import) {
    const raw = fs.readFileSync(o.import === '-' ? 0 : o.import, 'utf8');
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      throw new Error(`thread --import: not JSON: ${e.message}`);
    }
    let list = Array.isArray(data) ? data : Array.isArray(data?.discussions) ? data.discussions : [data];
    // GitLab's own form (the API's discussions), as it comes: --repo, --me, --mr-url say what it does not
    if (list.some(isGitLabDiscussion)) {
      if (!o.repo && ws.repos.length > 1) throw new Error(`thread --import: GitLab's discussions: say whose merge request with --repo (${ws.repos.map((r) => r.name).join(', ')})`);
      list = list.map((d) => (isGitLabDiscussion(d) ? fromGitLab(d, { repo: o.repo ?? ws.repos[0].name, me: o.me ?? null, mrUrl: o['mr-url'] ?? null }) : d)).filter(Boolean);
    }
    let added = 0;
    let updated = 0;
    update(ws.root, (st) => {
      if (o.me) st.gitlabUser = o.me; // (a note naming them, @user, asks them)
      for (const t of list) importThread(st, ws, t).created ? added++ : updated++;
    });
    return console.log(`imported ${list.length} discussion(s): ${added} new, ${updated} brought up to date`);
  }
  if (o.link) {
    let l;
    update(ws.root, (st) => (l = linkThread(st, o.link, { kind: o.kind ?? 'gitlab', url: o.url ?? null, ref: o.ref ?? null, reply: o.reply ?? null })));
    return console.log(`linked ${o.link}${o.reply ? `/${o.reply}` : ''} to ${l.kind} ${l.url ?? l.id}`);
  }
  if (o.synced) {
    update(ws.root, (st) => markSynced(st, o.synced));
    return console.log(`${o.synced}: in step with GitLab`);
  }
  if (o.forget) {
    let gone;
    update(ws.root, (st) => (gone = forgetDeleted(st, o.forget)));
    if (!gone) throw new Error(`thread --forget: nothing deleted waits for ${o.forget}`);
    return console.log(`${o.forget}: deleted on GitLab too`);
  }
  const id = o.take ?? o.resolve ?? o.reopen;
  update(ws.root, (st) => (o.take ? takeOver(st, id) : setStatus(st, id, o.resolve ? 'resolved' : 'open')));
  console.log(`${id}: ${o.take ? 'taken over: the reviewer resolves it' : o.resolve ? 'resolved' : 'open again'}`);
}

/**
 * fr round: end the round of review (src/rounds.mjs), or list the rounds. The coordinator
 * runs it when it brings the authors' update in; the reviewer can too.
 */
async function round() {
  const ws = await loadWorkspace(dir);
  if (o.list) {
    const rs = readState(ws.root).rounds ?? [];
    if (o.json) return console.log(JSON.stringify(rs.map(({ units: u, ...r }) => ({ ...r, hunks: u.length })), null, 2));
    if (!rs.length) return console.log('no round ended yet: this is round 1');
    for (const r of rs) console.log(`round ${r.n}  ended ${r.at.slice(0, 16).replace('T', ' ')}  ${r.units.length} hunks${r.note ? `  ${r.note}` : ''}\n${r.repos.map((x) => `    ${x.name}  ${x.error ? x.error : `${x.snapshot.slice(0, 9)}${x.snapshot !== x.head ? ` (HEAD ${x.head.slice(0, 9)} + uncommitted)` : ''}  ${x.ref}`}`).join('\n')}`);
    return console.log(`now: round ${rs.length + 1}`);
  }
  if (o.brief) {
    const { changedSince } = await import('../src/rounds.mjs');
    const { brief } = await import('../src/resolutions.mjs');
    const st = readState(ws.root);
    const n = st.rounds?.length ?? 0;
    const { ann } = readAnnotations(ws.root);
    const b = brief(ws, st, { changed: n ? changedSince(ws, st, n) : new Set(), ids: unitIds(ws), current: Array.isArray(ann?.findings) ? ann.findings : [] });
    b.own = Boolean(ws.manifest?.own); // the reviewer's own agents' work (references/rounds.md, the first pass)
    if (o.json) return console.log(JSON.stringify(b, null, 2));
    if (!b.round) return console.log(`${b.note}${b.own ? '\nown work: the coordinator may fix findings before the reviewer reads them' : ''}`);
    const out = [`round ${b.now}: looking back at round ${b.round} (ended ${b.ended.slice(0, 16).replace('T', ' ')}${b.note ? `, ${b.note}` : ''}); its annotations: ${b.annotations}`];
    out.push(`changed since: ${b.changed.length ? b.changed.join(' ') : 'nothing'}`, `unchanged: ${b.unchanged.length} hunk(s)`);
    out.push(`findings of round ${b.round}: ${b.findings.length}`);
    for (const f of b.findings) out.push(`    ${f.id ?? '(no id)'}  ${f.kind ?? 'finding'}${f.dismissed ? '  (dismissed)' : ''}${f.stillListed ? '  (still in the annotations)' : ''}`);
    out.push(`dismissed: ${b.dismissed.length}`, `threads to answer: ${b.threads.length}`);
    if (b.own) out.push('own work: the coordinator may fix findings before the reviewer reads them');
    for (const t of b.threads) out.push(`    ${t.id}  ${t.author}, ${t.status}${t.file ? `  ${t.repo}/${t.file}:${t.line ?? ''}` : `  ${t.repo ?? ''} (the merge request)`}: ${String(t.text).split('\n')[0].slice(0, 70)}`);
    if (b.verdicts.length) out.push(`the reviewer's verdicts: ${b.verdicts.map((v) => `${v.key} ${v.verdict}${v.reason ? ` (${v.reason})` : ''}`).join('; ')}`);
    return console.log(out.join('\n'));
  }
  const { endRound } = await import('../src/rounds.mjs');
  // (the snapshots are made before the state is written: update() reads, then writes)
  const st = readState(ws.root);
  const r = await endRound(ws, st, { note: o.note ?? null });
  update(ws.root, (s) => void (s.rounds = [...(s.rounds ?? []), r]));
  console.log(`round ${r.n} ended: ${r.units.length} hunks, ${r.repos.filter((x) => !x.error).length} worktree(s) recorded (${r.repos[0]?.ref ?? ''}); now round ${r.n + 1}: what changes from here shows as new`);
}

/**
 * fr dismiss: a finding of the agent's dismissed for the reviewer (won't fix, not
 * relevant), undone, or listed; for the coordinator and the agents, on the reviewer's word.
 */
async function dismiss() {
  const ws = await loadWorkspace(dir);
  const modes = ['finding', 'undo', 'list', 'proposals', 'accept', 'reject'].filter((k) => o[k] != null);
  if (modes.length !== 1) throw new Error('dismiss: give one of --finding <id|#n> (with --wontfix or --irrelevant), --undo <id>, --list, --proposals, --accept <id>, --reject <id>');
  const { ann } = readAnnotations(ws.root);
  const findings = Array.isArray(ann?.findings) ? ann.findings : [];
  if (o.proposals) {
    const list = (readState(ws.root).proposals ?? []).map((p) => {
      const i = findings.findIndex((f) => f && findingHash(f) === p.hash);
      return { key: p.id ?? p.hash, state: p.state, how: p.how, reason: p.reason, by: p.by, at: p.at, ...(p.decided ? { decided: p.decided } : {}), now: i >= 0 ? 'in the file' : 'changed or gone from the file', finding: p.finding };
    });
    if (o.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('no dismissals proposed');
    for (const p of list) {
      const r = p.finding?.ref;
      const st = p.state === 'proposed' ? 'waiting for the reviewer' : p.state === 'accepted' ? 'accepted: dismissed' : `rejected: kept${p.decided?.reason ? ` (${p.decided.reason})` : ''}`;
      console.log(`${p.key}  ${st}\n    ${DISMISS_HOW[p.how]}: ${p.reason}  (by ${p.by})\n    ${p.finding?.kind ?? 'finding'}${r?.repo ? ` at ${r.repo}/${r.file}${r.lines ? `:${r.side === 'old' ? '-' : ''}${r.lines}` : ''}` : ''}  (${p.now})`);
    }
    return;
  }
  if (o.accept) {
    let r;
    update(ws.root, (st) => (r = acceptProposal(st, o.accept, findings)));
    dismissalFeedback(feedbackPath(process.env, set['feedback.file']), r.d, ws.root, 'cli');
    return console.log(`accepted: finding ${o.accept} dismissed (${DISMISS_HOW[r.d.how]}: ${r.d.reason})`);
  }
  if (o.reject) {
    update(ws.root, (st) => rejectProposal(st, o.reject, o.reason ?? ''));
    return console.log(`rejected: finding ${o.reject} stays${o.reason ? ` (${o.reason})` : ''}`);
  }
  if (o.list) {
    markDismissed(ann, readState(ws.root));
    const list = (readState(ws.root).dismissed ?? []).map((d) => {
      // a caller, a contract, a test's flags, a name; an analyser's error (its report is not read here)
      if (d.what) {
        const i = d.what === 'analysis' ? -1 : (ann?.[ITEMS[d.what]?.list] ?? []).findIndex((x) => x?.$dismissed?.key === d.hash);
        return { key: d.hash, what: d.what, how: d.how, reason: d.reason, at: d.at, now: d.what === 'analysis' ? 'from an analyser' : i >= 0 ? 'in the file' : 'gone from the file, or worse now', finding: d.finding, ...(d.code ? { code: d.code } : {}) };
      }
      // still in the annotation file as it was, or like it, or gone
      const st1 = { dismissed: [d] };
      const i = findings.findIndex((f) => dismissalOf(st1, f)?.exact);
      const j = i >= 0 ? -1 : findings.findIndex((f) => dismissalOf(st1, f));
      const now = i >= 0 ? 'in the file' : j >= 0 ? `like #${j + 1}${findings[j].id ? ` (${findings[j].id})` : ''}` : 'gone from the file';
      return { key: d.id ?? d.hash, what: 'finding', how: d.how, reason: d.reason, at: d.at, now, finding: d.finding, ...(d.code ? { code: d.code } : {}) };
    });
    if (o.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('nothing dismissed');
    for (const d of list) {
      const r = d.finding?.ref;
      console.log(`${d.key}  ${DISMISS_HOW[d.how]}${d.reason ? `: ${d.reason}` : ''}\n    ${d.finding?.kind ?? 'finding'}${r?.repo ? ` at ${r.repo}/${r.file}${r.lines ? `:${r.side === 'old' ? '-' : ''}${r.lines}` : ''}` : ''}  (${d.now})`);
    }
    return;
  }
  if (o.undo) {
    let d;
    update(ws.root, (st) => (d = restoreFinding(st, o.undo)));
    if (!d) throw new Error(`dismiss: no dismissed finding ${o.undo} (fr dismiss --list)`);
    return console.log(`${d.what ? ITEMS[d.what]?.name ?? d.what : 'finding'} ${o.undo} shown again`);
  }
  if (!o.wontfix === !o.irrelevant) throw new Error('dismiss: say how: --wontfix (a deliberate choice) or --irrelevant (the agent was wrong)');
  const how = o.wontfix ? 'wontfix' : 'irrelevant';
  // another entry to check: caller#2, contract#1, test#3, name#1 (its place in its list, from 1)
  const it = /^(caller|ghost|contract|test|name)#(\d+)$/.exec(o.finding);
  if (it) {
    const what = it[1] === 'caller' ? 'ghost' : it[1];
    const x = ann?.[ITEMS[what].list]?.[Number(it[2]) - 1];
    if (!x) throw new Error(`dismiss: no ${o.finding} in the annotation file (${ITEMS[what].list}, from 1)`);
    if (o.propose) throw new Error('dismiss --propose: findings only');
    const code = (await checkAnnotations(ann, ws)).refs.get(x.ref)?.code?.slice(0, 40).map((y) => y.s) ?? null;
    let d;
    update(ws.root, (st) => (d = dismissItem(st, what, x, how, o.reason ?? '', code)));
    dismissalFeedback(feedbackPath(process.env, set['feedback.file']), d, ws.root, 'cli');
    return console.log(`dismissed ${o.finding} (${DISMISS_HOW[how]}${d.reason ? `: ${d.reason}` : ''})${how === 'irrelevant' ? '; recorded as feedback (wrong)' : ''}`);
  }
  const n = /^#(\d+)$/.exec(o.finding);
  const f = n ? findings[Number(n[1]) - 1] : findings.find((x) => x?.id === o.finding);
  if (!f) throw new Error(`dismiss: no finding ${o.finding} in the annotation file (its id, or #n: its place among the findings, from 1)`);
  const checked = await checkAnnotations(ann, ws);
  const code = checked.refs.get(f.ref)?.code?.slice(0, 40).map((x) => x.s) ?? null;
  if (o.propose) {
    let p;
    update(ws.root, (st) => (p = proposeDismissal(st, f, how, o.reason ?? '', o.by ?? 'coordinator', code)));
    return console.log(`proposed: dismiss ${f.id ? `finding ${f.id}` : `finding #${findings.indexOf(f) + 1}`} (${DISMISS_HOW[how]}: ${p.reason}); the reviewer decides`);
  }
  let d;
  update(ws.root, (st) => (d = dismissFinding(st, f, how, o.reason ?? '', code)));
  dismissalFeedback(feedbackPath(process.env, set['feedback.file']), d, ws.root, 'cli');
  console.log(`dismissed ${f.id ? `finding ${f.id}` : `finding #${findings.indexOf(f) + 1}`} (${DISMISS_HOW[how]}${d.reason ? `: ${d.reason}` : ''})${how === 'irrelevant' ? '; recorded as feedback (wrong)' : ''}`);
}

/**
 * fr resolution: how each issue of the round before was resolved, as the re-review agent
 * wrote it (src/resolutions.mjs), and the reviewer's verdict on each: confirmed, reopened.
 */
async function resolution() {
  const ws = await loadWorkspace(dir);
  const { resolutionsOf, findResolution, setVerdict, STATE_SHOWN } = await import('../src/resolutions.mjs');
  const modes = ['list', 'confirm', 'reopen', 'undo'].filter((k) => o[k] != null && o[k] !== false);
  if (modes.length !== 1) throw new Error('resolution: give one of --list, --confirm <id>, --reopen <id>, --undo <id>');
  const { ann, error } = readAnnotations(ws.root);
  if (error) throw new Error(error);
  const list = resolutionsOf(ann, readState(ws.root), ws.root);
  if (o.list) {
    const out = list.map((x) => ({ key: x.key, state: x.r.state, how: x.r.how ?? '', refs: x.r.refs ?? [], round: x.round, ...(x.kind === 'finding' ? { finding: x.finding ? { kind: x.finding.kind ?? null, note: x.finding.note ?? '' } : null, current: x.current } : { thread: x.thread ? { author: x.thread.author?.name ?? 'the reviewer', status: statusOf(x.thread), text: x.thread.text } : null }), verdict: x.verdict ? { verdict: x.verdict.verdict, ...(x.verdict.reason ? { reason: x.verdict.reason } : {}) } : null }));
    if (o.json) return console.log(JSON.stringify(out, null, 2));
    if (!out.length) return console.log('no resolutions in the annotations');
    for (const x of out) {
      const what = x.finding ? `${x.finding.kind ?? 'finding'}${x.current ? '' : ' (no longer listed)'}` : x.thread ? `${x.thread.author}: ${String(x.thread.text).split('\n')[0].slice(0, 60)}` : '(not found)';
      console.log(`${x.key}  ${STATE_SHOWN[x.state] ?? x.state}  ${what}  ${x.verdict ? `${x.verdict.verdict}${x.verdict.reason ? `: ${x.verdict.reason}` : ''}` : 'to confirm'}\n    ${String(x.how).split('\n')[0].slice(0, 100)}`);
    }
    return;
  }
  const x = findResolution(list, o.confirm ?? o.reopen ?? o.undo);
  update(ws.root, (st) => void setVerdict(st, x.r, o.confirm ? 'confirmed' : o.reopen ? 'reopened' : null, o.reason ?? ''));
  console.log(o.undo ? `${x.key}: verdict taken back` : `${x.key}: ${o.confirm ? 'confirmed' : 'reopened'}${x.kind === 'thread' ? ` (the thread: ${statusOf(readState(ws.root).comments.find((c) => c.id === x.id))})` : ''}`);
}

async function view() {
  const askTerminal = configureTheme(set);
  const lensWanted = o.lens ?? (cfg.sources['viewer.lens'] === 'default' ? null : set['viewer.lens']);
  if (o.print || !process.stdout.isTTY || !process.stdin.isTTY) {
    const ws = await loadWorkspace(dir);
    const st = readState(ws.root);
    const width = Number(o.width) || process.stdout.columns || 120;
    const { ann, error } = readAnnotations(ws.root);
    if (error) console.error(`fr: ${error}`);
    withReviewerState(ann, st, ws.root); // the answers the reviewer deleted, the findings they dismissed, their threads
    const checked = ann ? await checkAnnotations(ann, ws) : null;
    const hl = await highlightFiles(ws, o.plain ? 'none' : set['viewer.highlight']);
    if (o.overview) {
      if (!ann) throw new Error(`no annotations: ${annotationsPath(ws.root)}`);
      const out = [];
      for (const t of TABS) {
        out.push(`${o.plain ? '' : '\x1b[1m'}${t.title}${o.plain ? '' : '\x1b[0m'}`, '');
        for (const r of overviewRows({ ann, ...checked }, t.id, { width })) out.push(o.plain ? plain(r.segs).trimEnd() : fit(r.segs, width));
        out.push('', '');
      }
      return void process.stdout.write(out.join('\n').trimEnd() + '\n');
    }
    const lens = lensWanted ?? (checked?.groups.length ? 'groups' : 'services');
    const rows = buildRows(ws, st, { width, layout: set['viewer.layout'], hl, tint: !o.plain, lens, ann: checked && { ann, ...checked } });
    process.stdout.write(rows.map((r) => (o.plain ? plain(r.segs).trimEnd() : fit(r.segs, width))).join('\n') + '\n');
  } else {
    const { runViewer } = await import('../src/viewer.mjs');
    await runViewer({ dir, layout: set['viewer.layout'], highlight: set['viewer.highlight'], lens: lensWanted, queryTheme: askTerminal, viMode: set['viewer.vi_mode'], editor: set['viewer.editor'], feedbackFile: feedbackPath(process.env, set['feedback.file']), agentKind: set['agent.kind'], agentDefinition: set['agent.definition'], agentModel: set['agent.model'], agentArgs: set['agent.args'].split(/\s+/).filter(Boolean) });
  }
}

try {
  await { hunks, guidelines: guidelinesCmd, check, config, feedback, comment, dismiss, thread, round, resolution, view }[cmd]();
} catch (e) {
  console.error(`fr: ${e.message}`);
  process.exit(1);
}
