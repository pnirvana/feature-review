// Rounds of review (discovery §15): a review is not one pass. The merge requests are
// reviewed, changes requested, the authors apply them, and the change is reviewed again:
// were the requests met, and what is new? `fr round` ends a round. Per worktree it records
// the code as fr showed it (committed, uncommitted and untracked: a commit made from a
// copy of the index, nothing in the worktree touched) under a ref of its own, so a
// force-push or gc loses nothing; it keeps which hunks the round had (their keys: stable
// across a rebase) and a copy of the annotations. Comments, threads and dismissals carry
// the round they were made in.
//
// state.rounds: [{n, at, note?, units: [key], repos: [{name, head, snapshot, base,
// baseRef, branch, ref}]}]; the round under review is rounds.length + 1.
import fs from 'node:fs';
import path from 'node:path';
import { git, parsePatch, units as unitsOf, workingTreeIndex, STATE_DIR } from './workspace.mjs';

/** The round under review now (1 until one was ended). */
export const currentRound = (st) => (st?.rounds?.length ?? 0) + 1;

/** Where a round's copy of the annotations is kept. */
export const roundDir = (root, n) => path.join(root, STATE_DIR, 'rounds', String(n));

/** A ref per feature and round: two features of one repository do not share it. */
export const roundRef = (ws, n) => `refs/feature-review/${path.basename(ws.root).replace(/[^\w.-]+/g, '-')}/round-${n}`;

// the snapshot commit's author: fr, never the reviewer's identity (no personal details in it)
const FR_IDENTITY = { GIT_AUTHOR_NAME: 'feature-review', GIT_AUTHOR_EMAIL: 'fr@localhost', GIT_COMMITTER_NAME: 'feature-review', GIT_COMMITTER_EMAIL: 'fr@localhost' };

/**
 * The worktree as fr shows it, as a commit: HEAD when nothing is uncommitted, else a
 * commit on top of HEAD with the uncommitted and untracked files (.gitignore respected).
 * Nothing in the worktree, its index or its branches changes. → {head, snapshot}.
 */
export async function snapshot(dir, message) {
  const head = (await git(dir, ['rev-parse', 'HEAD'])).out.trim();
  const idx = await workingTreeIndex(dir);
  try {
    if (!idx.ok) throw new Error(`reading the working tree of ${dir}: ${idx.err}`);
    const tree = (await git(dir, ['write-tree'], { env: idx.env })).out.trim();
    const headTree = (await git(dir, ['rev-parse', 'HEAD^{tree}'])).out.trim();
    if (tree === headTree) return { head, snapshot: head };
    const c = await git(dir, ['commit-tree', tree, '-p', head, '-m', message], { env: FR_IDENTITY });
    if (!c.ok) throw new Error(`recording the working tree of ${dir}: ${c.err}`);
    return { head, snapshot: c.out.trim() };
  } finally {
    idx.done();
  }
}

/**
 * End the round under review: each worktree's code recorded (snapshot, ref), the hunks it
 * had, the annotations copied. ws: the change as loaded now; st is changed (update()).
 * → the round's record.
 */
export async function endRound(ws, st, { note = null } = {}) {
  const n = currentRound(st);
  const ref = roundRef(ws, n);
  const repos = [];
  for (const r of ws.repos) {
    if (r.error) {
      repos.push({ name: r.name, error: r.error });
      continue;
    }
    const s = await snapshot(r.dir, `feature-review: ${path.basename(ws.root)}, the end of round ${n}`);
    const u = await git(r.dir, ['update-ref', ref, s.snapshot]);
    if (!u.ok) throw new Error(`${r.name}: keeping round ${n} under ${ref}: ${u.err}`);
    repos.push({ name: r.name, head: s.head, snapshot: s.snapshot, base: r.base ?? null, baseRef: r.baseRef ?? null, branch: r.branch ?? null, ref });
  }
  // the annotations as they were, for the next round's agent (what it found, what was dismissed: the state has those)
  const ann = path.join(ws.root, STATE_DIR, 'annotations.json');
  if (fs.existsSync(ann)) {
    fs.mkdirSync(roundDir(ws.root, n), { recursive: true });
    fs.copyFileSync(ann, path.join(roundDir(ws.root, n), 'annotations.json'));
  }
  const round = { n, at: new Date().toISOString(), ...(note ? { note: String(note) } : {}), units: unitsOf(ws), repos };
  (st.rounds ??= []).push(round);
  return round;
}

/**
 * The hunks new or changed since round n ended: those whose key the round did not have
 * (a key is the repository, the file and the changed lines: a rebase keeps it, an edit of
 * the hunk changes it). → Set of unit keys, or null (no such round).
 */
export function changedSince(ws, st, n) {
  const r = (st.rounds ?? []).find((x) => x.n === n);
  if (!r) return null;
  const before = new Set(r.units ?? []);
  return new Set(unitsOf(ws).filter((u) => !before.has(u)));
}

/**
 * How a file changed since round n ended: the diff between the round's recorded code and
 * the code now (the working tree, uncommitted and untracked included), for that file. →
 * {patch (unified diff text), baseMoved (the round's base is not the base now: the diff
 * may hold the base's own changes)} | {error}. file null: the whole repository's.
 */
export async function fileSinceRound(ws, st, n, repoName, file = null, old = null) {
  const r = (st.rounds ?? []).find((x) => x.n === n);
  const rr = r?.repos.find((x) => x.name === repoName);
  const repo = ws.repos.find((x) => x.name === repoName);
  if (!rr?.snapshot || !repo) return { error: `round ${n} has no record of ${repoName}` };
  const idx = await workingTreeIndex(repo.dir);
  try {
    if (!idx.ok) return { error: idx.err };
    const paths = [...new Set([file, old].filter(Boolean))];
    const d = await git(repo.dir, ['--no-pager', 'diff', '--cached', '-M', '--no-color', '--no-ext-diff', '-U3', rr.snapshot, ...(paths.length ? ['--', ...paths] : [])], { env: idx.env });
    if (!d.ok) return { error: d.err };
    return { patch: d.out, baseMoved: Boolean(rr.base && repo.base && rr.base !== repo.base) };
  } finally {
    idx.done();
  }
}

/**
 * One hunk compared with the code as it was when round n ended, instead of with the base:
 * the parts of its file's diff since the round (fileSinceRound) that touch the hunk's lines
 * (by their place in the current code). {n, baseMoved, oldStart, oldCount, newStart,
 * newCount, lines} (the parts one after the other), {n, none: true} when nothing of the hunk
 * changed since, or {n, error}. h: a hunk, or any lines ({newStart, newCount}); since: the
 * repository's changes when they were read already (repoSinceRound).
 */
export async function hunkSinceRound(ws, st, n, repoName, f, h, since = null) {
  const d = since ?? (await fileSinceRound(ws, st, n, repoName, f.file, f.old ?? null));
  if (d.error) return { n, error: d.error };
  const from = h.newStart;
  const to = h.newStart + Math.max(h.newCount, 1) - 1;
  // where a changed line is in the current code: an added line its own; a removed one, the line after it
  const touches = (x) => {
    let next = x.newStart;
    for (const [t, , , nw] of x.lines) {
      if (nw != null) next = nw + 1;
      const at = t === '+' ? nw : t === '-' ? next : null;
      if (at != null && at >= from && at <= to + 1) return true;
    }
    return false;
  };
  const hits = (d.files ? d.files.filter((x) => x.file === f.file) : parsePatch(d.patch)).flatMap((x) => x.hunks).filter(touches);
  if (!hits.length) return { n, none: true, baseMoved: d.baseMoved };
  const last = hits.at(-1);
  return { n, baseMoved: d.baseMoved, oldStart: hits[0].oldStart, oldCount: last.oldStart + last.oldCount - hits[0].oldStart, newStart: hits[0].newStart, newCount: last.newStart + last.newCount - hits[0].newStart, lines: hits.flatMap((x) => x.lines) };
}

/** A repository's changes since round n ended, read once for many hunks: {files (parsed), baseMoved} | {error}. */
export async function repoSinceRound(ws, st, n, repoName) {
  const d = await fileSinceRound(ws, st, n, repoName);
  return d.error ? d : { files: parsePatch(d.patch), baseMoved: d.baseMoved };
}
