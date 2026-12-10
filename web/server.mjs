// The feature-review workspace, server part (docs/web.md): a plan's review, read with fr's
// own modules from the plan's project folder (or a folder in it). Only known projects' folders are read
// (atf.project throws for any other).
import fs from 'node:fs';
import path from 'node:path';
import { loadReview, commentShown } from '../src/model.mjs';
import { peekLines, targetsFor, targetText } from '../src/peek.mjs';
import { STATE_DIR, parsePatch } from '../src/workspace.mjs';
import { hunkSinceRound, repoSinceRound } from '../src/rounds.mjs';
import { resolutionsOf, setVerdict } from '../src/resolutions.mjs';
import crypto from 'node:crypto';
import { readState, update, setMarks, addComment, editComment, deleteComment, addQuestion, deleteQuestion, deleteExplanation, explanationId, dismissItem, dismissAnalysis, toCheck, itemText, ITEMS, restoreFinding, DISMISS_HOW, acceptProposal, rejectProposal } from '../src/state.mjs';
import { readAnnotations } from '../src/annotations.mjs';
import { isMe, replyTo, editReply, deleteReply, setStatus, takeOver } from '../src/threads.mjs';
import { askSession, sessionFile, placeText } from '../src/agent.mjs';
import { loadConfig } from '../src/config.mjs';
import { recordFeedback, feedbackPath, VERDICTS, dismissalFeedback } from '../src/feedback.mjs';

const has = (dir) => fs.existsSync(path.join(dir, STATE_DIR, 'annotations.json'));
/**
 * The review in a project's folder: the folder itself, else one of its folders (the feature
 * beside the plan's documents: ATF's New plan makes a project folder per plan); several:
 * the one annotated last. null: none.
 */
export function reviewIn(dir) {
  if (has(dir)) return dir;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => !n.startsWith('.') && n !== 'node_modules'); // (has() checks: a folder, or a link to one)
  } catch {}
  const found = names.map((n) => path.join(dir, n)).filter(has);
  return found.sort((a, b) => mtime(path.join(b, STATE_DIR, 'annotations.json')) - mtime(path.join(a, STATE_DIR, 'annotations.json')))[0] ?? null;
}
const mtime = (p) => {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

const MAX_TEXT = 20000;
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
/** What the state's functions refuse (a thread that is not there, not the reviewer's): a bad request. */
const wrap = (fn) => {
  try {
    return fn();
  } catch (e) {
    throw bad(e.message);
  }
};
const text = (t) => {
  if (typeof t !== 'string' || !t.trim()) throw bad('the text is empty');
  if (t.length > MAX_TEXT) throw bad(`at most ${MAX_TEXT} characters`);
  return t;
};
const str = (x, what) => {
  if (typeof x !== 'string' || !x || x.length > 4096) throw bad(`${what}: missing`);
  return x;
};

/** fr's settings (fr config): the agent to ask; defaults when the file cannot be read. */
function settings() {
  try {
    return loadConfig().values;
  } catch {
    return {};
  }
}
/** Where the question is about, as the agent reads it (agent.mjs placeText): strings and a line only. */
function targetOf(t) {
  if (!t || typeof t !== 'object') return null;
  const s = (k) => (typeof t[k] === 'string' && t[k] ? { [k]: t[k].slice(0, 4000) } : {});
  const line = t.line && (t.line.side === 'old' || t.line.side === 'new') && Number.isInteger(t.line.n) ? { line: { side: t.line.side, n: t.line.n } } : {};
  return { ...s('repo'), ...s('file'), ...s('hunk'), ...s('group'), ...s('quote'), ...s('text'), ...line };
}
/** The annotation item a peek starts from: {list, i}, 'overview' (the file's text at its top) or 'rollout'. */
const ITEM_LISTS = new Set(['findings', 'ghosts', 'tests', 'design', 'names', 'contracts', 'groups', 'explanations']);
function itemOf(ann, src) {
  if (src === 'overview') return Object.fromEntries(Object.entries(ann).filter(([, v]) => typeof v === 'string'));
  if (src === 'rollout') return ann.rollout ?? null;
  if (!src || typeof src !== 'object' || !ITEM_LISTS.has(src.list) || !Number.isInteger(src.i)) return null;
  return Array.isArray(ann[src.list]) ? (ann[src.list][src.i] ?? null) : null;
}
/** Where the question was asked, kept with it in the state (as fr keeps it): only known fields. */
function askedAt(a) {
  if (!a || typeof a !== 'object') return {};
  const out = {};
  for (const k of ['repo', 'file', 'quote', 'hunk', 'group', 'prose', 'callout', 'entry']) if (typeof a[k] === 'string' && a[k]) out[k] = a[k].slice(0, 4000);
  if (a.side === 'old' || a.side === 'new') out.side = a.side;
  if (Number.isInteger(a.line)) out.line = a.line;
  return out;
}

export default function routes(atf, { feedbackFile: givenFile = null } = {}) {
  const changes = new Map(); // review folder → {ws, checked}: the change last read (for the peek)
  // a repository's changes since a round: read once for the change last read, for all its hunks
  const sinceRounds = new WeakMap(); // ws → Map 'n repo' → promise
  const sinceOf = (ws, dir, n, repo) => {
    if (!sinceRounds.has(ws)) sinceRounds.set(ws, new Map());
    const of = sinceRounds.get(ws);
    const key = `${n} ${repo}`;
    if (!of.has(key)) {
      const p = repoSinceRound(ws, readState(dir), n, repo);
      of.set(key, p);
      // (a failure is not kept: the next one tries again)
      p.then((d) => d.error && of.delete(key), () => of.delete(key));
    }
    return of.get(key);
  };
  const changeOf = async (dir) => {
    if (!changes.has(dir)) {
      const { ws, checked } = await loadReview(dir);
      changes.set(dir, { ws, checked });
    }
    return changes.get(dir);
  };
  const peekSets = new Map(); // id → [target]: the places a peek lists (the page asks for each by its number)
  const feedbackFile = () => givenFile ?? feedbackPath(process.env, settings()['feedback.file'] || ''); // (each time: it can change in the settings dialog)
  /** A project's review folder (reviewIn), checked: atf.project throws for an unknown root. */
  const reviewDir = (root) => {
    const { dir } = atf.project(root);
    const r = reviewIn(dir);
    if (!r) throw bad(`${dir} has no review`);
    return r;
  };
  const stampOf = (dir) => {
    const d = path.join(dir, STATE_DIR);
    return `${mtime(path.join(d, 'annotations.json'))}:${mtime(path.join(d, 'state.json'))}`;
  };
  // the reviewer's state, changed as fr changes it (src/state.mjs): the same file
  const change = (root, fn) => {
    const dir = reviewDir(root);
    let out = null;
    update(dir, (st) => (out = fn(st)));
    return { ok: true, stamp: stampOf(dir), ...(out && typeof out === 'object' ? out : {}) };
  };
  return {
    /** GET reviews: which projects have a review ({root: true|false}). */
    'GET reviews': () => Object.fromEntries(atf.projects().map((p) => [p.root, Boolean(reviewIn(p.dir))])),
    /** GET review?root: the review of that project's folder (src/model.mjs). */
    'GET review': async ({ root }) => {
      const { dir: proj } = atf.project(root);
      const dir = reviewIn(proj);
      if (!dir) return { none: true, dir: proj };
      try {
        const { ws, checked, model } = await loadReview(dir);
        changes.set(dir, { ws, checked });
        return { dir, model };
      } catch (e) {
        atf.log(`feature-review: ${dir}: ${e.message}`);
        return { dir, error: e.message };
      }
    },
    /**
     * GET compare?root&n&unit: a hunk compared with round n's code instead of the base
     * (src/rounds.mjs hunkSinceRound); or &repo&file&from&to: those lines of a file.
     */
    'GET compare': async ({ root, n, unit, repo, file, from, to }) => {
      const dir = reviewDir(root);
      const ws = changes.get(dir)?.ws;
      if (!ws) throw bad('the review is not loaded: reload');
      for (const r of ws.repos) for (const f of r.files) for (const h of f.hunks) if (h.key === unit) return hunkSinceRound(ws, readState(dir), Number(n), r.name, f, h, await sinceOf(ws, dir, Number(n), r.name));
      if (repo && file) {
        const [a, b] = [Number(from), Number(to)];
        if (!ws.repos.some((r) => r.name === repo) || !(a >= 1 && b >= a)) throw bad('repo, file, from, to: lines of a worktree of the review');
        return hunkSinceRound(ws, readState(dir), Number(n), repo, { file }, { newStart: a, newCount: b - a + 1 }, await sinceOf(ws, dir, Number(n), repo));
      }
      throw bad(`no hunk ${unit} in the change`);
    },
    /** GET stamp?root: changes when the annotations or the reviewer's state change (the page then reloads). */
    'GET stamp': ({ root }) => ({ stamp: stampOf(reviewIn(atf.project(root).dir) ?? atf.project(root).dir) }),
    /** POST mark {root, units, on}: these hunks (or whole files) reviewed, or not. */
    'POST mark': (q, { root, units, on } = {}) => {
      if (!Array.isArray(units) || !units.length || units.some((u) => typeof u !== 'string' || !/^[0-9a-f]{16}$/.test(u))) throw bad('units: hunk keys');
      return change(root, (st) => setMarks(st, units, Boolean(on)));
    },
    /** POST comment {root, at: {repo, file, side, line, quote, hunk}, text}: a comment on a line (line null: the file). */
    'POST comment': (q, { root, at, text: t } = {}) => {
      const a = at ?? {};
      // (a.mr: on the merge request as a whole, a thread of the repo's with no file)
      if (a.mr) return change(root, (st) => ({ comment: addComment(st, { repo: str(a.repo, 'repo'), file: null, side: null, line: null, quote: null, hunk: null, md: true }, text(t)) }));
      const where = { repo: str(a.repo, 'repo'), file: str(a.file, 'file'), side: a.side === 'old' ? 'old' : 'new', line: Number.isInteger(a.line) ? a.line : null, quote: typeof a.quote === 'string' ? a.quote : null, hunk: typeof a.hunk === 'string' ? a.hunk : null };
      // written in the Markdown field: Markdown, shown rendered (fr too)
      return change(root, (st) => ({ comment: addComment(st, { ...where, md: true }, text(t)) }));
    },
    /** POST comment-edit {root, id, text}. */
    'POST comment-edit': (q, { root, id, text: t } = {}) => change(root, (st) => {
      if (!isMe(st.comments.find((c) => c.id === id)?.author)) throw bad("someone else's thread: not yours to edit");
      if (!editComment(st, str(id, 'id'), text(t), true)) throw bad('no such comment');
    }),
    /** POST comment-delete {root, id}. */
    'POST comment-delete': (q, { root, id } = {}) => change(root, (st) => {
      if (!isMe(st.comments.find((c) => c.id === id)?.author)) throw bad("someone else's thread: not yours to delete");
      deleteComment(st, str(id, 'id'));
    }),
    // threads (src/threads.mjs): replies, resolving, taking over
    /** POST reply {root, id, text}: the reviewer's reply to a thread. */
    'POST reply': (q, { root, id, text: t } = {}) => change(root, (st) => ({ reply: wrap(() => replyTo(st, str(id, 'id'), text(t))) })),
    /** POST reply-edit {root, id, reply, text}. */
    'POST reply-edit': (q, { root, id, reply, text: t } = {}) => change(root, (st) => void wrap(() => editReply(st, str(id, 'id'), str(reply, 'reply'), text(t)))),
    /** POST reply-delete {root, id, reply}. */
    'POST reply-delete': (q, { root, id, reply } = {}) => change(root, (st) => void wrap(() => deleteReply(st, str(id, 'id'), str(reply, 'reply')))),
    /** POST thread-status {root, id, status: open | resolved}: the owner resolves, or opens it again. */
    'POST thread-status': (q, { root, id, status } = {}) => change(root, (st) => void wrap(() => setStatus(st, str(id, 'id'), status === 'resolved' ? 'resolved' : 'open'))),
    /**
     * POST resolution-verdict {root, key, verdict, reason}: the reviewer's verdict on the
     * agent's resolution of an earlier finding or thread (src/resolutions.mjs): 'confirmed',
     * 'reopened' (reason: why not), null (taken back). → a thread's also as it now shows
     * ({comment}), so the page need not read the review again.
     */
    'POST resolution-verdict': (q, { root, key, verdict, reason } = {}) => {
      const dir = reviewDir(root);
      const { ann } = readAnnotations(dir);
      const x = resolutionsOf(ann, readState(dir), dir).find((y) => y.key === key);
      if (!x) throw bad('no such resolution (the annotations changed meanwhile? reload)');
      const ws = changes.get(dir)?.ws;
      return change(root, (st) => {
        wrap(() => setVerdict(st, x.r, verdict ?? null, typeof reason === 'string' ? reason.slice(0, 2000) : ''));
        const c = x.kind === 'thread' && ws ? (st.comments ?? []).find((y) => y.id === x.id) : null;
        return c ? { comment: commentShown(c, st, ws) } : {};
      });
    },
    /** POST thread-take {root, id}: the reviewer takes over a thread someone else started (resolves it from then on). */
    'POST thread-take': (q, { root, id } = {}) => change(root, (st) => void wrap(() => takeOver(st, str(id, 'id')))),
    /**
     * POST ask {root, question, at, target}: a question for the agent (the one fr asks, in
     * an atf-web session of its own: atf.sessions). Kept in the state like fr's, so it shows,
     * waiting, until the agent writes the answer into the annotations. at: where it was asked
     * (as fr keeps it: a line, a note, text, an entry of the list); target: where, for the agent.
     */
    'POST ask': async (q, { root, question, at, target } = {}) => {
      const dir = reviewDir(root);
      const asked = text(question).trim();
      if (!atf.sessions) throw bad('this atf-web cannot start the agent: it needs workspace sessions (atf.sessions, ATF docs/workspaces.md)');
      const id = `q-${crypto.randomBytes(3).toString('hex')}`;
      const set = settings();
      const r = await askSession({
        root: dir,
        atfRoot: atf.project(root).root,
        sessions: atf.sessions,
        question: asked,
        target: targetOf(target),
        id,
        kind: set['agent.kind'] || 'pi',
        definition: set['agent.definition'] ?? 'feature-review-ask',
        model: set['agent.model'] || null,
        args: String(set['agent.args'] ?? '').split(/\s+/).filter(Boolean),
      });
      const out = change(root, (st) => void addQuestion(st, id, askedAt(at), asked));
      return { ...out, id, agent: { name: r.name, session: r.id, started: r.started, definition: r.definition, model: r.model, kind: r.kind } };
    },
    /**
     * POST coordinator-text {root, question, target}: the question as the plan's coordinator
     * gets it (the page types it in: atf.askCoordinator), with where it was asked. → {text}
     */
    'POST coordinator-text': (q, { root, question, target } = {}) => {
      const dir = reviewDir(root);
      const asked = text(question).trim();
      if (!asked) throw bad('the question is empty');
      const t = targetOf(target);
      return {
        text: [
          `[fr] A question from the reviewer of the feature in ${dir}, asked while reviewing it (feature review, the Review tab of atf-web). Answer here, in your terminal.`,
          `The review: ${path.join(dir, '.feature-review', 'annotations.json')}.`,
          '',
          `Where: ${t ? placeText(t) : 'about the whole change'}`,
          '',
          'Question:',
          asked,
        ].join('\n'),
      };
    },
    /**
     * GET peek?root&repo&file&side: a file of the change, whole, with its hunks in place
     * (src/peek.mjs): {lines: [{t, s, old, new}]} or, for a file the change does not touch,
     * {lines: [{t, s, n}]}. side old: as it was at the base.
     */
    'GET peek': async ({ root, repo, file, side }) => {
      const dir = reviewDir(root);
      const { ws } = await changeOf(dir);
      const r = ws.repos.find((x) => x.name === str(repo, 'repo'));
      if (!r) throw bad(`no worktree ${repo}`);
      const f = str(file, 'file');
      // a path inside the worktree, never outside it
      if (path.isAbsolute(f) || path.normalize(f).split(path.sep).includes('..')) throw bad('a path inside the worktree');
      const out = await peekLines(ws, { repo: r.name, dir: r.dir, file: f, side: side === 'old' ? 'old' : 'new', rev: side === 'old' ? r.base : null });
      if (out.error) throw bad(out.error);
      return { lines: out.lines, diff: out.diff };
    },
    /**
     * POST peek-targets {root, src, row}: what the cursor's line points at, as fr's peek lists
     * it (src/peek.mjs targetsFor): what the line names first, then the item's citations, its
     * links, the files and the types it names. src: the item the line belongs to
     * ({list: findings|ghosts|tests|design|names|contracts|groups|explanations, i} or
     * 'overview' or 'rollout'); row: the line's text. → {id, targets: [{label: {where, what},
     * how, repo, file, side, from, to, units, section: {kind, key, entry} | null, error}]}
     */
    'POST peek-targets': async (q, { root, src, row } = {}) => {
      const dir = reviewDir(root);
      const { ws, checked } = await changeOf(dir);
      const ann = checked?.ann ?? {};
      const item = itemOf(ann, src);
      const r = typeof row === 'string' && row.trim() ? row.slice(0, 2000) : null;
      if (!item && !r) return { id: null, targets: [] };
      const { targets } = await targetsFor(ws, checked, item ?? {}, { row: r });
      const id = crypto.randomBytes(6).toString('hex');
      peekSets.set(id, { dir, targets });
      while (peekSets.size > 40) peekSets.delete(peekSets.keys().next().value);
      const entryOf = (sec) => {
        if (!sec?.ok) return null;
        if (sec.kind === 'thread') return `comment:${sec.item.id}`;
        if (sec.kind === 'group') {
          const gi = (checked?.groups ?? []).findIndex((x) => x.g === sec.item);
          return gi >= 0 ? `group:${gi}` : null;
        }
        const list = { finding: 'findings', design: 'design', name: 'names', contract: 'contracts', ghost: 'ghosts', test: 'tests' }[sec.kind];
        const i = list && Array.isArray(ann[list]) ? ann[list].indexOf(sec.item) : -1;
        return i >= 0 ? `${sec.kind}:${i}` : null;
      };
      return {
        id,
        targets: targets.map((t) => ({
          label: targetText(t),
          how: t.how,
          named: t.named ?? null,
          repo: t.repo,
          file: t.file,
          side: t.side,
          from: t.from ?? null,
          to: t.to ?? null,
          units: t.units ?? [],
          external: Boolean(t.external),
          error: t.error ?? null,
          section: t.how === 'section' ? (t.section ? { kind: t.section.kind, key: t.section.key, label: t.section.label ?? null, entry: entryOf(t.section) } : null) : null,
        })),
      };
    },
    /** GET peek-target?root&id&n: the code of a place a peek listed (as GET peek: {lines, diff}). */
    'GET peek-target': async ({ root, id, n }) => {
      const dir = reviewDir(root);
      const set = peekSets.get(str(id, 'id'));
      const t = set && set.dir === dir ? set.targets[Number(n)] : null;
      if (!t) throw bad('that peek is gone: peek again');
      if (t.how === 'section') throw bad('not code');
      const { ws } = await changeOf(dir);
      const out = await peekLines(ws, t);
      if (out.error) throw bad(out.error);
      return { lines: out.lines, diff: out.diff };
    },
    /** GET agent?root: the agent's session for this review, if it runs ({session: {id, name}} | {session: null}). */
    'GET agent': ({ root }) => {
      const dir = reviewDir(root);
      let rec = null;
      try {
        rec = JSON.parse(fs.readFileSync(sessionFile(dir), 'utf8'));
      } catch {}
      const s = rec?.id && atf.sessions ? atf.sessions.get(rec.id) : null;
      return { session: s && !s.exited ? { id: s.id, name: s.name } : null, sessions: Boolean(atf.sessions) };
    },
    /** POST question-delete {root, id}: a question still waiting (its answer, when it comes, is not shown). */
    'POST question-delete': (q, { root, id } = {}) => change(root, (st) => deleteQuestion(st, str(id, 'id'))),
    /** POST answer-delete {root, id}: an answer and its question (explanationId; kept in the state, as fr does). */
    'POST answer-delete': (q, { root, id } = {}) => {
      const dir = reviewDir(root);
      const e = (readAnnotations(dir).ann?.explanations ?? []).find((x) => explanationId(x) === str(id, 'id'));
      if (!e) throw bad('no such answer (the file changed meanwhile?)');
      return change(root, (st) => deleteExplanation(st, e));
    },
    /**
     * POST dismiss {root, what?, i, note, how, reason?}: the finding (or what: ghost,
     * contract, test, name) at i in the annotation file (note: its text as the page showed
     * it, state.mjs itemText: the file may have changed meanwhile) dismissed for the
     * reviewer, won't fix or not relevant (that also as feedback: wrong). what 'analysis':
     * an analyser's error, {hunk, i: its place among the hunk's signals}.
     */
    'POST dismiss': (q, { root, what = 'finding', hunk, i, note, how, reason } = {}) => {
      const dir = reviewDir(root);
      if (!DISMISS_HOW[how]) throw bad(`how: one of ${Object.keys(DISMISS_HOW).join(', ')}`);
      // the review as the page has it (its citations resolved: the code the finding cites), else the file
      const shown = changes.get(dir)?.checked;
      const why = typeof reason === 'string' ? reason.slice(0, 2000) : '';
      let dismissIt;
      if (what === 'analysis') {
        const ws = changes.get(dir)?.ws;
        const s = Number.isInteger(i) ? ws?.signals?.units?.get(hunk)?.[i] : null;
        if (s?.kind !== 'analysis' || !s.at || s.text !== note) throw bad('no such issue (the code or the report changed meanwhile? reload)');
        const [f, h] = ws.repos.flatMap((r) => r.files.flatMap((x) => x.hunks.map((y) => [x, y]))).find(([, y]) => y.key === hunk);
        dismissIt = (st) => dismissAnalysis(st, f.repo, f.file, s, h.lines.find((l) => l[0] === '+' && l[3] === s.at.line)?.[1], how, why);
      } else {
        if (what !== 'finding' && !Object.hasOwn(ITEMS, what)) throw bad('what: finding, analysis, ' + Object.keys(ITEMS).join(', '));
        const key = what === 'finding' ? 'findings' : ITEMS[what].list;
        const list = shown?.ann?.[key] ?? readAnnotations(dir).ann?.[key] ?? [];
        const f = Number.isInteger(i) ? list[i] : null;
        if (!f || itemText(what, f) !== String(note ?? '')) throw bad(`no such ${what === 'finding' ? what : ITEMS[what].name} (the annotations changed meanwhile? reload)`);
        if (!toCheck(what, f)) throw bad('nothing is flagged on it');
        const code = shown?.refs?.get(f.ref)?.code?.slice(0, 40).map((x) => x.s) ?? null;
        dismissIt = (st) => dismissItem(st, what, f, how, why, code);
      }
      let d;
      const out = change(root, (st) => void (d = dismissIt(st)));
      try {
        dismissalFeedback(feedbackFile(), d, dir, 'web');
      } catch (e) {
        atf.log(`feature-review: feedback not recorded: ${e.message}`);
      }
      return { ...out, key: d.id ?? d.hash };
    },
    /**
     * POST proposal {root, key, verdict: 'accept' | 'reject', reason?}: the reviewer decides
     * a dismissal the coordinator proposed: accepted, the finding is dismissed (as if they
     * had); rejected, it stays, and is not proposed again.
     */
    'POST proposal': (q, { root, key, verdict, reason } = {}) => {
      const dir = reviewDir(root);
      if (verdict !== 'accept' && verdict !== 'reject') throw bad('verdict: accept or reject');
      const findings = changes.get(dir)?.checked?.ann?.findings ?? readAnnotations(dir).ann?.findings ?? [];
      let d = null;
      const out = change(root, (st) => {
        try {
          if (verdict === 'accept') d = acceptProposal(st, str(key, 'key'), findings).d;
          else rejectProposal(st, str(key, 'key'), typeof reason === 'string' ? reason.slice(0, 2000) : '');
        } catch (e) {
          throw bad(e.message);
        }
      });
      if (d)
        try {
          dismissalFeedback(feedbackFile(), d, dir, 'web');
        } catch (e) {
          atf.log(`feature-review: feedback not recorded: ${e.message}`);
        }
      return { ...out, ...(d ? { key: d.id ?? d.hash } : {}) };
    },
    /** POST dismiss-undo {root, key}: a dismissed finding (or other entry) shown again. */
    'POST dismiss-undo': (q, { root, key } = {}) => change(root, (st) => {
      if (!restoreFinding(st, str(key, 'key'))) throw bad('no such dismissed entry');
    }),
    /**
     * POST feedback {root, verdict, note?, target: {about, text, repo?, file?, hunk?, group?,
     * line?, quote?}}: the feedback key (src/feedback.mjs), into the same log as fr's.
     */
    'POST feedback': (q, { root, verdict, note, target } = {}) => {
      const dir = reviewDir(root);
      if (!VERDICTS.includes(verdict)) throw bad(`verdict: one of ${VERDICTS.join(', ')}`);
      const t = target ?? {};
      const pick = (k) => (typeof t[k] === 'string' && t[k] ? { [k]: t[k].slice(0, 4096) } : {});
      const line = t.line && (t.line.side === 'old' || t.line.side === 'new') && Number.isInteger(t.line.n) ? { line: { side: t.line.side, n: t.line.n } } : {};
      recordFeedback(feedbackFile(), {
        verdict,
        ...(typeof note === 'string' && note.trim() ? { note: note.trim().slice(0, 4000) } : {}),
        feature: dir,
        about: str(t.about, 'about'),
        text: String(t.text ?? '').slice(0, 2000),
        ...pick('repo'),
        ...pick('file'),
        ...pick('hunk'),
        ...pick('group'),
        ...pick('quote'),
        ...line,
        via: 'web',
      });
      return { ok: true };
    },
  };
}
