// How each issue of an earlier round was resolved (discovery §15, step 5). After a round
// ends and the authors apply their changes, the re-review agent writes, for every finding
// of the earlier round and every thread that asked for a change, whether it is resolved,
// partly, not, or obsolete (the code is gone), how (Markdown), and the code that does it:
// the annotation file's `resolutions`. The reviewer confirms or reopens each (a verdict,
// kept in the review state, as dismissals are): the reviewer resolves, not the agent. On a
// thread the reviewer owns, confirming resolves it and reopening opens it again (the
// coordinator sends that state to GitLab, once confirmed: src/threads.mjs).
//
// A resolution: {finding: id | thread: id, state, how, refs?: [citation], round?: n (the
// round it looks back at: the last one ended, by default)}.
// st.verdicts: {"finding:<id>" | "thread:<id>": {verdict: confirmed | reopened, reason?,
// at, hash (the resolution's: a new one asks again)}}.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { roundDir } from './rounds.mjs';
import { setStatus, statusOf, isMe, ownerOf } from './threads.mjs';

export const RESOLUTION_STATES = ['resolved', 'partly', 'not', 'obsolete'];
/** As the views say it. */
export const STATE_SHOWN = { resolved: 'RESOLVED', partly: 'PARTLY RESOLVED', not: 'NOT RESOLVED', obsolete: 'OBSOLETE' };
export const VERDICTS = ['confirmed', 'reopened'];

/** A resolution's key: what it is about. */
export const resolutionKey = (r) => (r?.finding != null ? `finding:${r.finding}` : r?.thread != null ? `thread:${r.thread}` : null);

/** A resolution's content as a key: the same written again matches, a new one asks the reviewer again. */
export const resolutionHash = (r) => crypto.createHash('sha1').update(JSON.stringify([r?.state ?? '', r?.how ?? '', r?.refs ?? null])).digest('hex').slice(0, 12);

/** The findings of a round's annotations (the copy fr round kept). → [finding] */
const roundCache = new Map(); // file → {mtime, findings}: the views ask on every redraw
export function roundFindings(root, n) {
  const file = path.join(roundDir(root, n), 'annotations.json');
  try {
    const mtime = fs.statSync(file).mtimeMs;
    const hit = roundCache.get(file);
    if (hit?.mtime === mtime) return hit.findings;
    const ann = JSON.parse(fs.readFileSync(file, 'utf8'));
    const findings = Array.isArray(ann?.findings) ? ann.findings.filter((f) => f && typeof f === 'object') : [];
    roundCache.set(file, { mtime, findings });
    return findings;
  } catch {
    return [];
  }
}

/** The findings of the rounds ended, by id; the latest round's where several have it. → Map id → {f, round} */
export function earlierFindings(root, st) {
  const out = new Map();
  for (const r of st?.rounds ?? []) for (const f of roundFindings(root, r.n)) if (f.id != null) out.set(String(f.id), { f, round: r.n });
  return out;
}

/** The reviewer's verdict on a resolution, if it is on this one (not an older one of the same issue). */
export function verdictOf(st, r) {
  const v = st?.verdicts?.[resolutionKey(r)];
  return v && v.hash === resolutionHash(r) ? v : null;
}

/** The threads that asked for a change in an earlier round and are not settled: what a resolution answers. */
export function requestThreads(st) {
  const now = (st?.rounds?.length ?? 0) + 1;
  return (st?.comments ?? []).filter((c) => c.resolvable !== false && statusOf(c) !== 'resolved' && (c.round ?? 1) < now);
}

/**
 * The resolutions of the annotations, each with what it is about. ann: the annotation file
 * (with $threads: state.mjs setThreads); root: the feature's folder. → [{r, i (in
 * ann.resolutions), key, kind ('finding' | 'thread'), id, round, finding (the finding, as
 * the round had it, or as it is now), current (the finding is still in the annotations),
 * thread, verdict}]
 */
export function resolutionsOf(ann, st, root) {
  const list = Array.isArray(ann?.resolutions) ? ann.resolutions : [];
  if (!list.length) return [];
  const earlier = earlierFindings(root, st);
  const now = new Map((Array.isArray(ann.findings) ? ann.findings : []).filter((f) => f?.id != null).map((f) => [String(f.id), f]));
  const last = st?.rounds?.length ?? 0;
  return list
    .map((r, i) => {
      const key = resolutionKey(r);
      if (!key || !r || typeof r !== 'object') return null;
      const kind = r.finding != null ? 'finding' : 'thread';
      const id = String(r.finding ?? r.thread);
      const out = { r, i, key, kind, id, round: Number.isInteger(r.round) ? r.round : last, verdict: verdictOf(st, r) };
      if (kind === 'finding') Object.assign(out, { finding: now.get(id) ?? earlier.get(id)?.f ?? null, current: now.has(id) });
      else out.thread = (st?.comments ?? []).find((c) => c.id === id) ?? null;
      return out;
    })
    .filter(Boolean);
}

/** The resolutions that wait for the reviewer's verdict. */
export const awaitingVerdict = (list) => list.filter((x) => !x.verdict);

/**
 * The reviewer's verdict on a resolution (r: as in the annotation file): 'confirmed',
 * 'reopened' (reason: why not), or null (taken back). On a thread they own, confirming
 * resolves it and reopening opens it again; another's thread keeps its state (its owner
 * resolves). → the verdict, or null.
 */
export function setVerdict(st, r, verdict, reason = '') {
  const key = resolutionKey(r);
  if (!key) throw new Error('a resolution names a finding or a thread');
  if (verdict != null && !VERDICTS.includes(verdict)) throw new Error(`verdict: ${verdict}: confirmed or reopened`);
  st.verdicts ??= {};
  if (verdict == null) {
    delete st.verdicts[key];
    return null;
  }
  if (r.thread != null) {
    const c = (st.comments ?? []).find((x) => x.id === String(r.thread));
    if (!c) throw new Error(`no thread ${r.thread}`);
    if (c.resolvable !== false && isMe(ownerOf(c))) {
      const s = statusOf(c);
      if (verdict === 'confirmed' && s !== 'resolved') setStatus(st, c.id, 'resolved');
      if (verdict === 'reopened' && s !== 'open') setStatus(st, c.id, 'open');
    }
  }
  const v = { verdict, ...(String(reason ?? '').trim() ? { reason: String(reason).trim() } : {}), at: new Date().toISOString(), hash: resolutionHash(r), round: (st.rounds?.length ?? 0) + 1 };
  st.verdicts[key] = v;
  return v;
}

/** A resolution by its key or bare id (a finding's id, or a thread's). */
export function findResolution(list, key) {
  const k = String(key ?? '');
  const hits = list.filter((x) => x.key === k || x.id === k);
  if (!hits.length) throw new Error(`no resolution of ${k} (fr resolution --list shows them)`);
  if (hits.length > 1) throw new Error(`${k}: both a finding and a thread: say finding:${k} or thread:${k}`);
  return hits[0];
}

/**
 * Check the resolutions (fr check). ann: with $threads and $review ({root, st}: state.mjs
 * withReviewerState); err, warn: as checkAnnotations has them.
 */
export function checkResolutions(ann, err, warn) {
  const list = ann?.resolutions;
  if (list === undefined) return void checkCoverage(ann, warn, []);
  if (!Array.isArray(list)) return err('resolutions', 'must be a list');
  const review = ann.$review ?? null;
  const st = review?.st ?? null;
  const ended = st?.rounds?.length ?? 0;
  const earlier = review ? earlierFindings(review.root, st) : null;
  const findings = new Set((Array.isArray(ann.findings) ? ann.findings : []).filter((f) => f?.id != null).map((f) => String(f.id)));
  const threads = new Set((ann.$threads ?? []).map((c) => c.id));
  const seen = new Set();
  list.forEach((r, i) => {
    const at = `resolutions[${i}]`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return err(at, 'must be an object');
    if ((r.finding != null) === (r.thread != null)) return err(at, 'names a finding (its id) or a thread (its id: fr comment --list), one of the two');
    const key = resolutionKey(r);
    if (seen.has(key)) err(at, `${key} has two resolutions`);
    seen.add(key);
    if (r.finding != null && earlier && !earlier.has(String(r.finding)) && !findings.has(String(r.finding))) err(`${at}.finding`, `no finding "${r.finding}" in an earlier round${ended ? '' : ' (no round has ended: fr round)'}`);
    if (r.thread != null && st && !threads.has(String(r.thread))) err(`${at}.thread`, `no thread "${r.thread}" (fr comment --list --json shows their ids)`);
    if (!RESOLUTION_STATES.includes(r.state)) err(`${at}.state`, `${r.state === undefined ? 'missing' : `"${r.state}"`}: use one of ${RESOLUTION_STATES.join(', ')}`);
    if (typeof r.how !== 'string' || !r.how.trim()) err(`${at}.how`, 'missing: how it was resolved (or why not), for the reviewer');
    if (r.refs !== undefined && !Array.isArray(r.refs)) err(`${at}.refs`, 'must be a list of citations');
    else if (r.state === 'resolved' && !(r.refs ?? []).length) warn(`${at}.refs`, 'cite the code that resolves it');
    if (r.round !== undefined && !(Number.isInteger(r.round) && r.round >= 1 && r.round <= ended)) err(`${at}.round`, `a round ended (1 to ${ended})`);
  });
  checkCoverage(ann, warn, list);
}

// what an earlier round left that no resolution answers: a finding gone without a word, a
// thread that asked for a change (only once a round has ended: the re-review's task)
function checkCoverage(ann, warn, list) {
  const review = ann?.$review;
  const st = review?.st;
  if (!st?.rounds?.length) return;
  const said = new Set(list.map(resolutionKey));
  const now = new Set((Array.isArray(ann.findings) ? ann.findings : []).map((f) => (f?.id != null ? String(f.id) : null)).filter(Boolean));
  const dismissed = new Set((st.dismissed ?? []).map((d) => d.id).filter(Boolean));
  const last = st.rounds.length;
  for (const f of roundFindings(review.root, last)) {
    const id = f.id != null ? String(f.id) : null;
    if (!id || dismissed.has(id) || said.has(`finding:${id}`) || now.has(id)) continue;
    warn('resolutions', `finding ${id} of round ${last} is gone without a resolution: say how it was resolved (or that it is obsolete)`);
  }
  const open = requestThreads(st).filter((c) => !said.has(`thread:${c.id}`));
  if (open.length) warn('resolutions', `${open.length} thread(s) from earlier rounds not settled and without a resolution: ${open.map((c) => c.id).join(', ')}`);
  (Array.isArray(ann.findings) ? ann.findings : []).forEach((f, i) => {
    if (f && typeof f === 'object' && f.id == null) warn(`findings[${i}].id`, 'missing: give every finding an id, so the next round can say how it was resolved');
  });
}

/**
 * What the re-review agent is given (fr round --brief): the round it looks back at, the
 * hunks changed since, the findings that round had, the dismissals, the threads to answer,
 * the reviewer's verdicts so far. ws: the change now; changed: changedSince().
 */
export function brief(ws, st, { changed, ids, current = [] }) {
  const n = st.rounds?.length ?? 0;
  if (!n) return { round: null, now: 1, note: 'no round has ended: there is nothing to re-review (fr round ends one)' };
  const r = st.rounds[n - 1];
  const now = new Set(current.filter((f) => f?.id != null).map((f) => String(f.id)));
  const dismissedIds = new Set((st.dismissed ?? []).map((d) => d.id).filter(Boolean));
  return {
    round: n,
    now: n + 1,
    ended: r.at,
    ...(r.note ? { note: r.note } : {}),
    annotations: path.relative(ws.root, path.join(roundDir(ws.root, n), 'annotations.json')),
    changed: ids.filter((u) => changed.has(u.unit)).map((u) => u.id),
    unchanged: ids.filter((u) => !changed.has(u.unit)).map((u) => u.id),
    findings: roundFindings(ws.root, n).map((f) => ({ id: f.id ?? null, kind: f.kind ?? null, severity: f.severity ?? null, note: f.note ?? '', ref: f.ref ?? null, ...(f.id != null && dismissedIds.has(String(f.id)) ? { dismissed: true } : {}), ...(f.id != null && now.has(String(f.id)) ? { stillListed: true } : {}) })),
    dismissed: (st.dismissed ?? []).map((d) => ({ what: d.what ?? 'finding', id: d.id ?? null, how: d.how, reason: d.reason, finding: d.finding, ...(d.code ? { code: d.code } : {}) })),
    threads: requestThreads(st).map((c) => ({ id: c.id, author: c.author?.name ?? 'the reviewer', status: statusOf(c), repo: c.repo ?? null, file: c.file ?? null, line: c.line ?? null, text: c.text, replies: (c.replies ?? []).map((x) => ({ author: x.author?.name ?? 'the reviewer', text: x.text })) })),
    verdicts: Object.entries(st.verdicts ?? {}).map(([key, v]) => ({ key, verdict: v.verdict, ...(v.reason ? { reason: v.reason } : {}), round: v.round })),
  };
}

/**
 * Each current finding a resolution speaks of gets it as `$resolution` ({state, how, refs,
 * round, key, verdict}), a property no walk or JSON sees: the views show it under the
 * finding (partly, not resolved: it stays).
 */
export function markResolutions(ann, st, root) {
  const findings = Array.isArray(ann?.findings) ? ann.findings : [];
  for (const f of findings) if (f && typeof f === 'object') delete f.$resolution;
  for (const x of resolutionsOf(ann, st, root))
    if (x.kind === 'finding' && x.current) {
      const f = findings.find((y) => y?.id != null && String(y.id) === x.id);
      Object.defineProperty(f, '$resolution', { value: { state: x.r.state, how: x.r.how ?? '', refs: x.r.refs ?? [], round: x.round, key: x.key, i: x.i, verdict: x.verdict }, enumerable: false, configurable: true, writable: true });
    }
}
