#!/usr/bin/env node
// fr: review a feature's change across the worktrees of a parent directory.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, withoutDeleted, markDismissed, update, addComment, editComment, deleteComment, commentPlace, questionPlace, locate, dismissFinding, restoreFinding, dismissalOf, DISMISS_HOW } from '../src/state.mjs';
import { buildRows, highlightFiles } from '../src/rows.mjs';
import { annotationsPath, readAnnotations, checkAnnotations, unitIds, hunkRange, stamp } from '../src/annotations.mjs';
import { fit, plain } from '../src/md/term.mjs';
import { loadConfig, initConfig, SETTINGS } from '../src/config.mjs';
import { configureTheme } from '../src/ui/theme.mjs';
import { overviewRows, TABS } from '../src/overview.mjs';
import { feedbackPath, readFeedback, feedbackReport, parseSince, dismissalFeedback } from '../src/feedback.mjs';

const USAGE = `usage: fr [dir] [options]          the viewer (or --print)
       fr hunks [dir] [--json]      the hunks with their ids, for citing them
       fr check [dir] [--stamp]     check the annotation file
       fr config [init]             the settings in effect; init writes the settings file
       fr feedback [--since 2w] [--json]  what the feedback key (!) recorded, by kind
       fr comment [dir] --at <repo>/<file>[:<line>] | --question <q-id>  [--text T]
                                    a review comment, in Markdown, from the text or stdin
       fr comment [dir] --edit <id> [--text T] | --delete <id> | --list [--json]
                                    change, delete one the agent wrote; list them all
       fr dismiss [dir] --finding <id|#n> --wontfix | --irrelevant  [--reason R]
       fr dismiss [dir] --undo <id> | --list [--json]
                                    a finding dismissed (it is not shown, and one like
                                    it is folded); undo it; the dismissed findings

<dir> (default: the current directory) is a parent directory with one git worktree
per service, or a single worktree. Each worktree is compared from its merge base with
origin's default branch to its working tree (uncommitted and untracked files
included). Override the base in <dir>/feature-review.toml: base = "origin/x", or per
worktree: [base] <worktree> = "origin/x".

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
                    annotation file's findings, from 1)
  --wontfix         with dismiss: a deliberate choice not to fix it
  --irrelevant      with dismiss: the agent was wrong (also recorded as feedback: wrong)
  --reason R        with dismiss: why, in a sentence
  --undo ID         with dismiss: show that finding again (its id, or the key --list shows)
  --json            with hunks, check, feedback, comment --list and dismiss --list: JSON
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
      undo: { type: 'string' },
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
const cmd = ['hunks', 'check', 'config', 'feedback', 'comment', 'dismiss'].includes(pos[0]) ? pos.shift() : 'view';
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

async function check() {
  const ws = await loadWorkspace(dir);
  const { ann, error } = readAnnotations(ws.root);
  if (error || !ann) {
    const msg = error ?? `no annotation file: ${annotationsPath(ws.root)}`;
    if (o.json) console.log(JSON.stringify({ ok: false, errors: [{ at: '', msg }], warnings: [] }, null, 2));
    else console.error(`fr check: ${msg}`);
    process.exit(1);
  }
  const res = await checkAnnotations(ann, ws);
  // a finding like one the reviewer dismissed: the agent drops it, or says what changed
  const st = readState(ws.root);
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
  const modes = ['at', 'question', 'edit', 'delete', 'list'].filter((k) => o[k] != null);
  if (modes.length !== 1) throw new Error('comment: give one of --at <repo>/<file>[:<line>], --question <q-id>, --edit <id>, --delete <id>, --list');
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

const placeOf = (c) => `${c.repo}/${c.file}${c.line != null ? `:${c.side === 'old' ? '-' : '+'}${c.line}` : ''}`;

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
  const list = readState(ws.root).comments.map((c) => {
    const at = locate(c, ws);
    const where = !at ? 'gone' : at.outdated ? 'outdated' : null;
    const now = at && !at.outdated ? { ...c, side: at.side, line: at.line } : c;
    return { id: c.id, by: c.by === 'agent' ? 'agent' : 'reviewer', place: placeOf(now), ...(where ? { state: where } : {}), text: c.text };
  });
  if (o.json) return console.log(JSON.stringify(list, null, 2));
  if (!list.length) return console.log('no comments');
  for (const c of list) {
    const first = c.text.split('\n').find((l) => l.trim()) ?? '';
    console.log(`${c.id}  ${c.by.padEnd(8)}  ${c.place}${c.state ? ` (${c.state})` : ''}\n          ${first.length > 100 ? first.slice(0, 99) + '…' : first}`);
  }
}

/**
 * fr dismiss: a finding of the agent's dismissed for the reviewer (won't fix, not
 * relevant), undone, or listed; for the coordinator and the agents, on the reviewer's word.
 */
async function dismiss() {
  const ws = await loadWorkspace(dir);
  const modes = ['finding', 'undo', 'list'].filter((k) => o[k] != null);
  if (modes.length !== 1) throw new Error('dismiss: give one of --finding <id|#n> (with --wontfix or --irrelevant), --undo <id>, --list');
  const { ann } = readAnnotations(ws.root);
  const findings = Array.isArray(ann?.findings) ? ann.findings : [];
  if (o.list) {
    const list = (readState(ws.root).dismissed ?? []).map((d) => {
      // still in the annotation file as it was, or like it, or gone
      const st1 = { dismissed: [d] };
      const i = findings.findIndex((f) => dismissalOf(st1, f)?.exact);
      const j = i >= 0 ? -1 : findings.findIndex((f) => dismissalOf(st1, f));
      const now = i >= 0 ? 'in the file' : j >= 0 ? `like #${j + 1}${findings[j].id ? ` (${findings[j].id})` : ''}` : 'gone from the file';
      return { key: d.id ?? d.hash, how: d.how, reason: d.reason, at: d.at, now, finding: d.finding, ...(d.code ? { code: d.code } : {}) };
    });
    if (o.json) return console.log(JSON.stringify(list, null, 2));
    if (!list.length) return console.log('no dismissed findings');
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
    return console.log(`finding ${o.undo} shown again`);
  }
  if (!o.wontfix === !o.irrelevant) throw new Error('dismiss: say how: --wontfix (a deliberate choice) or --irrelevant (the agent was wrong)');
  const how = o.wontfix ? 'wontfix' : 'irrelevant';
  const n = /^#(\d+)$/.exec(o.finding);
  const f = n ? findings[Number(n[1]) - 1] : findings.find((x) => x?.id === o.finding);
  if (!f) throw new Error(`dismiss: no finding ${o.finding} in the annotation file (its id, or #n: its place among the findings, from 1)`);
  const checked = await checkAnnotations(ann, ws);
  const code = checked.refs.get(f.ref)?.code?.slice(0, 40).map((x) => x.s) ?? null;
  let d;
  update(ws.root, (st) => (d = dismissFinding(st, f, how, o.reason ?? '', code)));
  dismissalFeedback(feedbackPath(process.env, set['feedback.file']), d, ws.root, 'cli');
  console.log(`dismissed ${f.id ? `finding ${f.id}` : `finding #${findings.indexOf(f) + 1}`} (${DISMISS_HOW[how]}${d.reason ? `: ${d.reason}` : ''})${how === 'irrelevant' ? '; recorded as feedback (wrong)' : ''}`);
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
    withoutDeleted(ann, st); // the explanations the reviewer deleted
    markDismissed(ann, st); // the findings the reviewer dismissed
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
  await { hunks, check, config, feedback, comment, dismiss, view }[cmd]();
} catch (e) {
  console.error(`fr: ${e.message}`);
  process.exit(1);
}
