// The feature-review workspace, server part (docs/web.md): a plan's review, read with fr's
// own modules from the plan's project folder. Only known projects' folders are read
// (atf.project throws for any other).
import fs from 'node:fs';
import path from 'node:path';
import { reviewModel } from '../src/model.mjs';
import { STATE_DIR } from '../src/workspace.mjs';
import { update, setMarks, addComment, editComment, deleteComment } from '../src/state.mjs';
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

export default function routes(atf, { feedbackFile = feedbackPath() } = {}) {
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
        return { dir, model: await reviewModel(dir) };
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
