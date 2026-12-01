// The feature-review workspace, server part (docs/web.md): a plan's review, read with fr's
// own modules from the plan's project folder. Only known projects' folders are read
// (atf.project throws for any other).
import fs from 'node:fs';
import path from 'node:path';
import { loadReview } from '../src/model.mjs';
import { peekLines } from '../src/peek.mjs';
import { STATE_DIR } from '../src/workspace.mjs';
import crypto from 'node:crypto';
import { update, setMarks, addComment, editComment, deleteComment, addQuestion, deleteQuestion, deleteExplanation, explanationId } from '../src/state.mjs';
import { readAnnotations } from '../src/annotations.mjs';
import { askSession, sessionFile, placeText } from '../src/agent.mjs';
import { loadConfig } from '../src/config.mjs';
import { recordFeedback, feedbackPath, VERDICTS } from '../src/feedback.mjs';

const has = (dir) => fs.existsSync(path.join(dir, STATE_DIR, 'annotations.json'));
const mtime = (p) => {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

const MAX_TEXT = 20000;
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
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
/** Where the question was asked, kept with it in the state (as fr keeps it): only known fields. */
function askedAt(a) {
  if (!a || typeof a !== 'object') return {};
  const out = {};
  for (const k of ['repo', 'file', 'quote', 'hunk', 'group', 'prose', 'callout', 'entry']) if (typeof a[k] === 'string' && a[k]) out[k] = a[k].slice(0, 4000);
  if (a.side === 'old' || a.side === 'new') out.side = a.side;
  if (Number.isInteger(a.line)) out.line = a.line;
  return out;
}

export default function routes(atf, { feedbackFile = null } = {}) {
  const changes = new Map(); // review folder → the change last read (for the peek)
  feedbackFile ??= feedbackPath(process.env, settings()['feedback.file'] || '');
  /** A project's review folder, checked: atf.project throws for an unknown root. */
  const reviewDir = (root) => {
    const { dir } = atf.project(root);
    if (!has(dir)) throw bad(`${dir} has no review`);
    return dir;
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
    'GET reviews': () => Object.fromEntries(atf.projects().map((p) => [p.root, has(p.dir)])),
    /** GET review?root: the review of that project's folder (src/model.mjs). */
    'GET review': async ({ root }) => {
      const { dir } = atf.project(root);
      if (!has(dir)) return { none: true, dir };
      try {
        const { ws, model } = await loadReview(dir);
        changes.set(dir, ws);
        return { dir, model };
      } catch (e) {
        atf.log(`feature-review: ${dir}: ${e.message}`);
        return { dir, error: e.message };
      }
    },
    /** GET stamp?root: changes when the annotations or the reviewer's state change (the page then reloads). */
    'GET stamp': ({ root }) => ({ stamp: stampOf(atf.project(root).dir) }),
    /** POST mark {root, units, on}: these hunks (or whole files) reviewed, or not. */
    'POST mark': (q, { root, units, on } = {}) => {
      if (!Array.isArray(units) || !units.length || units.some((u) => typeof u !== 'string' || !/^[0-9a-f]{16}$/.test(u))) throw bad('units: hunk keys');
      return change(root, (st) => setMarks(st, units, Boolean(on)));
    },
    /** POST comment {root, at: {repo, file, side, line, quote, hunk}, text}: a comment on a line (line null: the file). */
    'POST comment': (q, { root, at, text: t } = {}) => {
      const a = at ?? {};
      const where = { repo: str(a.repo, 'repo'), file: str(a.file, 'file'), side: a.side === 'old' ? 'old' : 'new', line: Number.isInteger(a.line) ? a.line : null, quote: typeof a.quote === 'string' ? a.quote : null, hunk: typeof a.hunk === 'string' ? a.hunk : null };
      return change(root, (st) => ({ comment: addComment(st, where, text(t)) }));
    },
    /** POST comment-edit {root, id, text}. */
    'POST comment-edit': (q, { root, id, text: t } = {}) => change(root, (st) => {
      if (!editComment(st, str(id, 'id'), text(t))) throw bad('no such comment');
    }),
    /** POST comment-delete {root, id}. */
    'POST comment-delete': (q, { root, id } = {}) => change(root, (st) => deleteComment(st, str(id, 'id'))),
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
      let ws = changes.get(dir);
      if (!ws) changes.set(dir, (ws = (await loadReview(dir)).ws));
      const r = ws.repos.find((x) => x.name === str(repo, 'repo'));
      if (!r) throw bad(`no worktree ${repo}`);
      const f = str(file, 'file');
      // a path inside the worktree, never outside it
      if (path.isAbsolute(f) || path.normalize(f).split(path.sep).includes('..')) throw bad('a path inside the worktree');
      const out = await peekLines(ws, { repo: r.name, dir: r.dir, file: f, side: side === 'old' ? 'old' : 'new', rev: side === 'old' ? r.base : null });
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
     * POST feedback {root, verdict, note?, target: {about, text, repo?, file?, hunk?, group?,
     * line?, quote?}}: the feedback key (src/feedback.mjs), into the same log as fr's.
     */
    'POST feedback': (q, { root, verdict, note, target } = {}) => {
      const dir = reviewDir(root);
      if (!VERDICTS.includes(verdict)) throw bad(`verdict: one of ${VERDICTS.join(', ')}`);
      const t = target ?? {};
      const pick = (k) => (typeof t[k] === 'string' && t[k] ? { [k]: t[k].slice(0, 4096) } : {});
      const line = t.line && (t.line.side === 'old' || t.line.side === 'new') && Number.isInteger(t.line.n) ? { line: { side: t.line.side, n: t.line.n } } : {};
      recordFeedback(feedbackFile, {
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
