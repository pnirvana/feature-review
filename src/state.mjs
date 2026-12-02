// Review state, in <parent>/.feature-review/state.json: reviewed marks keyed by stable hunk
// key (repository, file and changed lines: a mark survives a rebase and resets when the
// hunk changes), and comments anchored to a line of a file in a repository.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './workspace.mjs';

export const statePath = (root) => path.join(root, STATE_DIR, 'state.json');

const empty = () => ({ version: 1, marks: {}, comments: [], questions: [] });

export function readState(root) {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(root), 'utf8'));
    return { ...empty(), ...s };
  } catch (e) {
    if (e.code === 'ENOENT') return empty();
    throw new Error(`${statePath(root)}: ${e.message}`);
  }
}

/** Write atomically (a reader never sees half a file). */
export function writeState(root, st) {
  const p = statePath(root);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

/** Read, change, write: the file is re-read first so two viewers do not undo each other. */
export function update(root, fn) {
  const st = readState(root);
  fn(st);
  writeState(root, st);
  return st;
}

export function setMarks(st, keys, on) {
  const at = new Date().toISOString();
  for (const k of keys) {
    if (on) st.marks[k] ??= { at };
    else delete st.marks[k];
  }
}

/** A comment at {repo, file, side ('old'|'new'), line, quote, hunk} (line null: the whole file). */
export function addComment(st, at, text) {
  const c = { id: crypto.randomBytes(4).toString('hex'), ...at, text, at: new Date().toISOString() };
  st.comments.push(c);
  return c;
}

/**
 * Where a comment goes, from what an agent names (fr comment): {repo, file, side, line} →
 * the place a comment keeps ({repo, file, side, line, quote, hunk}; line null: the file).
 * A line must be one of the diff's, so the comment shows under it; throws, saying what
 * would do, otherwise.
 */
export function commentPlace(ws, { repo, file, side = 'new', line = null }) {
  const r = ws.repos.find((x) => x.name === repo);
  if (!r) throw new Error(`no worktree "${repo}" in the feature (${ws.repos.map((x) => x.name).join(', ')})`);
  const f = r.files.find((x) => x.file === file || x.old === file);
  if (!f) throw new Error(`${repo}/${file} is not in the change (fr hunks lists its files)`);
  if (line == null) return { repo, file: f.file, side: null, line: null, quote: null, hunk: null };
  const on = (l) => (side === 'old' ? l[2] : l[3]);
  for (const h of f.hunks) {
    const l = h.lines.find((x) => on(x) === line);
    if (l) return { repo, file: f.file, side, line, quote: l[1], hunk: h.key };
  }
  const ranges = f.hunks.map((h) => {
    const ns = h.lines.map(on).filter((n) => n != null);
    return ns.length ? `${ns[0]}-${ns.at(-1)}` : null;
  });
  throw new Error(`${repo}/${f.file}:${side === 'old' ? '-' : ''}${line} is not a line of the diff (its ${side} lines: ${ranges.filter(Boolean).join(', ') || 'none'}); comment on one of them, or on the file (no line)`);
}

/**
 * Where a question was asked, as fr comment's place (--question): its line, else the lines
 * its answer is about (the explanation's ref), else null (asked on text or on the whole
 * change: a comment then needs a place named).
 */
export function questionPlace(st, ann, id) {
  const q = (st.questions ?? []).find((x) => x.id === id);
  const e = (Array.isArray(ann?.explanations) ? ann.explanations : []).find((x) => x?.asked && String(x.asked) === id);
  if (!q && !e) throw new Error(`no question ${id} (its id is in the prompt fr sent: q-…)`);
  if (q?.file) return { repo: q.repo, file: q.file, side: q.side === 'old' ? 'old' : 'new', line: q.line ?? null };
  const ref = e?.ref;
  if (ref?.repo && ref?.file) {
    const m = String(ref.lines ?? '').match(/^\s*(\d+)/);
    return { repo: ref.repo, file: ref.file, side: ref.side === 'old' ? 'old' : 'new', line: m ? +m[1] : null };
  }
  return null;
}

/** md: the new text is Markdown (written in the web's Markdown field); else it stays as it was. */
export function editComment(st, id, text, md = false) {
  const c = st.comments.find((x) => x.id === id);
  if (c) (c.text = text), (c.edited = new Date().toISOString()), md && (c.md = true);
  return c;
}

export function deleteComment(st, id) {
  st.comments = st.comments.filter((x) => x.id !== id);
}

/**
 * A question sent to the agent (the ask key), at {repo, file, side, line, quote, hunk,
 * group} or nowhere (the whole change): kept so it shows until the agent's answer, which
 * carries its id (`asked`), is in the annotation file.
 */
export function addQuestion(st, id, at, question) {
  const q = { id, ...at, question, at: new Date().toISOString() };
  (st.questions ??= []).push(q);
  return q;
}

/** The questions with no answer in the annotations yet (ann: the annotation file's object). */
export function pendingQuestions(st, ann) {
  const answered = new Set((Array.isArray(ann?.explanations) ? ann.explanations : []).map((e) => e?.asked).filter(Boolean));
  return (st?.questions ?? []).filter((q) => !answered.has(q.id));
}

/**
 * An explanation's id: the question's (asked), else one from its question and answer (an
 * answer to a question typed in the agent's pane has no id of its own).
 */
export const explanationId = (e) => (e?.asked ? String(e.asked) : `x-${crypto.createHash('sha1').update(`${e?.question ?? ''}\n${e?.answer ?? ''}`).digest('hex').slice(0, 12)}`);

/**
 * Deletes an explanation the reviewer no longer needs, and its question: kept in the review
 * state, not removed from the annotation file (the agent rewrites that file, and would
 * bring it back). fr shows it nowhere from then on.
 */
export function deleteExplanation(st, e) {
  const id = explanationId(e);
  (st.deleted ??= []).push({ id, question: String(e?.question ?? ''), at: new Date().toISOString() });
  st.questions = (st.questions ?? []).filter((q) => q.id !== id);
}

/** Deletes a question still waiting for its answer (the answer, when it comes, is not shown). */
export function deleteQuestion(st, id) {
  st.questions = (st.questions ?? []).filter((q) => q.id !== id);
  (st.deleted ??= []).push({ id, at: new Date().toISOString() });
}

/** The annotations without the explanations the reviewer deleted (ann is changed in place). */
export function withoutDeleted(ann, st) {
  const gone = new Set((st?.deleted ?? []).map((d) => d.id));
  if (ann && Array.isArray(ann.explanations) && gone.size) ann.explanations = ann.explanations.filter((e) => !gone.has(explanationId(e)));
  return ann;
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * Where a comment is now. The line it was made on if its text is unchanged, else the
 * nearest line of the same file and side with that text, else the file (outdated), else
 * nowhere (the file is no longer in the change). → {file, side, line, outdated} | null.
 */
export function locate(c, ws) {
  const repo = ws.repos.find((r) => r.name === c.repo);
  const f = repo?.files.find((x) => x.file === c.file);
  if (!f) return null;
  if (c.line == null) return { file: f, side: null, line: null, outdated: false };
  const lines = f.hunks.flatMap((h) => h.lines.map(([t, s, o, n]) => ({ t, s, o, n })));
  const on = (l) => (c.side === 'old' ? l.o : l.n);
  const exact = lines.find((l) => on(l) === c.line && (c.quote == null || norm(l.s) === norm(c.quote)));
  if (exact) return { file: f, side: c.side, line: c.line, outdated: false };
  if (c.quote != null) {
    const same = lines.filter((l) => on(l) != null && norm(l.s) === norm(c.quote)).sort((a, b) => Math.abs(on(a) - c.line) - Math.abs(on(b) - c.line))[0];
    if (same) return { file: f, side: c.side, line: on(same), outdated: false, moved: true };
  }
  return { file: f, side: null, line: null, outdated: true };
}
