// Review state, in <parent>/.feature-review/state.json: reviewed marks keyed by stable hunk
// key (repository, file and changed lines: a mark survives a rebase and resets when the
// hunk changes), and comments anchored to a line of a file in a repository.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR } from './workspace.mjs';
import { markResolutions } from './resolutions.mjs';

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
  // (round: the round of review it was made in, src/rounds.mjs)
  const c = { id: crypto.randomBytes(4).toString('hex'), ...at, text, at: new Date().toISOString(), round: (st.rounds?.length ?? 0) + 1 };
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
  const c = st.comments.find((x) => x.id === id);
  st.comments = st.comments.filter((x) => x.id !== id);
  // the reviewer's, already on GitLab: the coordinator deletes it there too (src/threads.mjs pendingSync)
  const link = (c?.links ?? []).find((l) => l.kind === 'gitlab');
  if (link && !c.author) (st.unposted ??= []).push({ thread: id, link, text: c.text, at: new Date().toISOString() });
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
  // on the merge request as a whole (a thread of the repo's, src/threads.mjs): no file
  if (c.file == null) return repo || c.repo == null ? { file: null, side: null, line: null, outdated: false, mr: true } : null;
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

// ---------- dismissed findings (discovery §15) ----------
// The reviewer dismisses a finding of the agent's: *won't fix* (a deliberate choice) or
// *not relevant* (the agent was wrong), with a reason. Kept here, in the reviewer's state,
// not in the annotation file (the agent rewrites it, and would bring the finding back).

export const DISMISS_HOW = { wontfix: "won't fix", irrelevant: 'not relevant' };

/** A finding's content, as a key: the same finding written again matches; reworded, it does not. */
export const findingHash = (f) => crypto.createHash('sha1').update(JSON.stringify([f?.kind ?? '', f?.note ?? '', f?.ref ?? null, f?.also ?? null])).digest('hex').slice(0, 12);

/** The finding's citation as the dismissal keeps it: {repo, file, side, from, to} | null. */
function citedSpan(ref) {
  if (!ref?.repo || !ref?.file) return null;
  const m = String(ref.lines ?? '').match(/^\s*(\d+)(?:\s*-\s*(\d+))?/);
  return { repo: String(ref.repo), file: String(ref.file), side: ref.side === 'old' ? 'old' : 'new', ...(m ? { from: +m[1], to: +(m[2] ?? m[1]) } : {}) };
}

/**
 * Dismiss a finding (f: as in the annotation file): how ('wontfix' | 'irrelevant'), why
 * (a sentence), code: the lines it cited, as they read now (so a later round can tell
 * whether they changed). A finding dismissed again replaces its dismissal. → the record.
 */
export function dismissFinding(st, f, how, reason = '', code = null, extra = {}) {
  if (!DISMISS_HOW[how]) throw new Error(`dismiss: ${how}: use ${Object.keys(DISMISS_HOW).join(' or ')}`);
  const hash = findingHash(f);
  const d = {
    hash,
    ...(f?.id ? { id: String(f.id) } : {}),
    how,
    reason: String(reason ?? '').trim(),
    finding: { kind: f?.kind ?? null, severity: f?.severity ?? null, note: f?.note ?? '', ref: f?.ref ?? null },
    ...(code ? { code } : {}),
    at: new Date().toISOString(),
    round: (st.rounds?.length ?? 0) + 1,
    ...extra,
  };
  st.dismissed = (st.dismissed ?? []).filter((x) => x.hash !== hash && !(d.id && x.id === d.id));
  st.dismissed.push(d);
  return d;
}

// ---------- dismissals proposed (by the coordinator), for the reviewer to decide ----------
// The coordinator triages the findings before the reviewer reads them: it may propose a
// dismissal, never make one. A proposal does not hide the finding: the reviewer accepts it
// (then it is dismissed, as if they had) or rejects it (the finding stays; the same finding
// is not proposed again). Kept in st.proposals: {hash, id?, how, reason, by, at, round,
// finding, code?, state: 'proposed' | 'accepted' | 'rejected', decided?: {at, reason?}}.

/** Propose dismissing a finding (f: as in the annotation file). → the proposal. */
export function proposeDismissal(st, f, how, reason, by = 'coordinator', code = null) {
  if (!DISMISS_HOW[how]) throw new Error(`dismiss: ${how}: use ${Object.keys(DISMISS_HOW).join(' or ')}`);
  const why = String(reason ?? '').trim();
  if (!why) throw new Error('dismiss --propose: say why (--reason): the reviewer decides on it');
  const hash = findingHash(f);
  if ((st.dismissed ?? []).some((d) => d.hash === hash)) throw new Error('dismiss --propose: the reviewer dismissed this finding already');
  const prev = (st.proposals ?? []).find((x) => x.hash === hash && x.state === 'rejected');
  if (prev) throw new Error(`dismiss --propose: the reviewer kept this finding${prev.decided?.reason ? ` (${prev.decided.reason})` : ''}: don't propose it again`);
  const p = {
    hash,
    ...(f?.id ? { id: String(f.id) } : {}),
    how,
    reason: why,
    by: String(by || 'coordinator'),
    finding: { kind: f?.kind ?? null, severity: f?.severity ?? null, note: f?.note ?? '', ref: f?.ref ?? null },
    ...(code ? { code } : {}),
    at: new Date().toISOString(),
    round: (st.rounds?.length ?? 0) + 1,
    state: 'proposed',
  };
  st.proposals = (st.proposals ?? []).filter((x) => !(x.state === 'proposed' && (x.hash === hash || (p.id && x.id === p.id))));
  st.proposals.push(p);
  return p;
}

const pendingProposal = (st, key) => (st.proposals ?? []).find((x) => x.state === 'proposed' && (x.hash === key || (x.id && x.id === key)));

/** The reviewer accepts a proposal (key: the finding's id or hash; findings: the annotation file's). → {p, d} (d: the dismissal). */
export function acceptProposal(st, key, findings = []) {
  const p = pendingProposal(st, key);
  if (!p) throw new Error(`no dismissal proposed for ${key} (fr dismiss --proposals)`);
  const f = findings.find((x) => x && findingHash(x) === p.hash);
  if (!f) throw new Error('the finding changed since the proposal (the agent rewrote it): decide on it as it is now');
  const d = dismissFinding(st, f, p.how, p.reason, p.code ?? null, { proposedBy: p.by });
  p.state = 'accepted';
  p.decided = { at: d.at };
  return { p, d };
}

/** The reviewer rejects a proposal: the finding stays, and is not proposed again. → the proposal. */
export function rejectProposal(st, key, reason = '') {
  const p = pendingProposal(st, key);
  if (!p) throw new Error(`no dismissal proposed for ${key} (fr dismiss --proposals)`);
  p.state = 'rejected';
  p.decided = { at: new Date().toISOString(), ...(String(reason ?? '').trim() ? { reason: String(reason).trim() } : {}) };
  return p;
}

/** The pending proposal for a finding as it stands (its content), or null. */
export const proposalOf = (st, f) => (f ? ((st?.proposals ?? []).find((x) => x.state === 'proposed' && x.hash === findingHash(f)) ?? null) : null);

/** Undo a dismissal (key: the finding's id or its hash) → the record removed, or null. */
export function restoreFinding(st, key) {
  const d = (st.dismissed ?? []).find((x) => x.hash === key || (x.id && x.id === key));
  if (d) st.dismissed = st.dismissed.filter((x) => x !== d);
  return d ?? null;
}

const overlaps = (a, b) => a && b && a.repo === b.repo && a.file === b.file && a.side === b.side && a.from != null && b.from != null && a.from <= b.to && b.from <= a.to;

/**
 * The dismissal a finding matches: {d, exact}. Exact: the same finding (its content); else
 * like it: the dismissed finding's id, or the same kind citing overlapping lines. A hint,
 * not proof (matching by wording stays rejected, discovery §13).
 */
export function dismissalOf(st, f) {
  const list = (st?.dismissed ?? []).filter((d) => !d.what);
  if (!list.length || !f) return null;
  const hash = findingHash(f);
  const exact = list.find((d) => d.hash === hash);
  if (exact) return { d: exact, exact: true };
  const span = citedSpan(f.ref);
  const like = list.find((d) => (f.id && d.id === String(f.id)) || (d.finding?.kind && d.finding.kind === f.kind && overlaps(citedSpan(d.finding.ref), span)));
  return like ? { d: like, exact: false } : null;
}

// ---------- the other entries to check, dismissed ----------
// An unchanged caller, a contract, a test's flags, a name, an analyser's error: dismissed as
// a finding is, in the same list (st.dismissed, with `what`). They have no id and the agent
// words them anew each round, so one is matched by what it is about: the caller's lines and
// the changed file, the contract's, test's or name's own name. It stays dismissed until it
// says something worse than what was dismissed (a caller unclear, now broken; a new flag).

/** what → the list it is in, and what it is called. */
export const ITEMS = { ghost: { list: 'ghosts', name: 'caller' }, contract: { list: 'contracts', name: 'contract' }, test: { list: 'tests', name: 'test' }, name: { list: 'names', name: 'name' } };
const WORSE = { unclear: 1, broken: 2, no: 2 };
const arr = (x) => (Array.isArray(x) ? x : []);
const sha = (x) => crypto.createHash('sha1').update(JSON.stringify(x)).digest('hex').slice(0, 12);
const repoOf = (ref) => ref?.repo ?? ref?.path ?? (ref?.hunk ? String(ref.hunk).split(':')[0] : '');
const flagKinds = (t) => arr(t?.flags).map((f) => String(f?.kind ?? ''));

/** Whether an entry is one to check (the others were looked at and are fine): only those are dismissed. */
export const toCheck = (what, x) =>
  Boolean(x && typeof x === 'object') && (what === 'ghost' ? x.status !== 'ok' : what === 'contract' ? x.compatible !== 'yes' : what === 'test' ? arr(x.flags).length > 0 : what === 'name' ? Boolean(x.flag) && x.flag !== 'ok' : what === 'finding');

/** An entry's own text: what a page or a command names it by. */
export const itemText = (what, x) => String((what === 'finding' ? x?.note : what === 'ghost' ? x?.why : x?.name) ?? '');

/** What an entry is about, as its dismissal keeps it: enough to know it again. */
function aboutItem(what, x) {
  if (what === 'ghost') return { ref: x.ref ?? null, because: arr(x.because).map((r) => [repoOf(r), r?.file ?? '']), level: WORSE[x.status] ?? 1 };
  if (what === 'contract') return { name: String(x.name ?? ''), level: WORSE[x.compatible] ?? 1 };
  if (what === 'test') return { name: String(x.name ?? ''), repo: repoOf(x.ref), flags: flagKinds(x) };
  return { name: String(x.name ?? ''), repo: repoOf(x.ref), kind: x.kind ?? null, flag: x.flag };
}
const spanOf = (ref) => citedSpan(ref && { ...ref, repo: repoOf(ref) });
/** Whether an entry is the one dismissed, written again, and says nothing worse. */
function sameItem(d, x) {
  const was = d.item;
  const now = aboutItem(d.what, x);
  if (d.what === 'ghost') {
    const sameChange = now.because.some(([r, f]) => was.because.some(([r2, f2]) => r === r2 && (!f || !f2 || f === f2)));
    return now.level <= was.level && sameChange && Boolean(overlaps(spanOf(was.ref), spanOf(now.ref)));
  }
  if (!now.name || now.name !== was.name) return false;
  if (d.what === 'contract') return now.level <= was.level;
  if (now.repo !== was.repo) return false;
  return d.what === 'test' ? now.flags.every((k) => was.flags.includes(k)) : now.kind === was.kind && now.flag === was.flag;
}
const itemHash = (what, x) => sha([what, aboutItem(what, x), itemText(what, x)]);

/** Dismiss an entry to check that is no finding (what: ITEMS' keys; x: as in the annotation file). → the record. */
export function dismissItem(st, what, x, how, reason = '', code = null) {
  if (what === 'finding') return dismissFinding(st, x, how, reason, code);
  if (!ITEMS[what]) throw new Error(`dismiss: ${what}: one of finding, ${Object.keys(ITEMS).join(', ')}`);
  if (!toCheck(what, x)) throw new Error(`dismiss: nothing is flagged on this ${ITEMS[what].name}`);
  const named = [x.name, what === 'test' ? flagKinds(x).join(', ') : x.note].filter(Boolean).join(': ');
  return keepItem(st, how, {
    hash: itemHash(what, x),
    what,
    item: aboutItem(what, x),
    about: `agent:${what}${what === 'ghost' && x.status ? `:${x.status}` : ''}`,
    finding: { kind: ITEMS[what].name, severity: null, note: what === 'ghost' ? x.why ?? '' : named, ref: x.ref ?? x.producer?.ref ?? null },
    ...(code ? { code } : {}),
  }, reason);
}
function keepItem(st, how, d, reason) {
  if (!DISMISS_HOW[how]) throw new Error(`dismiss: ${how}: use ${Object.keys(DISMISS_HOW).join(' or ')}`);
  const out = { ...d, how, reason: String(reason ?? '').trim(), at: new Date().toISOString(), round: (st.rounds?.length ?? 0) + 1 };
  st.dismissed = [...(st.dismissed ?? []).filter((x) => x.hash !== d.hash), out];
  return out;
}

/** An analyser's issue, known again by its rule, message, file and line of code (not its number: lines move). */
export const analysisHash = (repo, file, s, code) => sha(['analysis', repo, file, s.label, String(s.text).replace(/\blines? \d+(-\d+)?/gi, 'line'), String(code ?? '').trim()]);
/** Dismiss an analyser's error (s: the signal, src/signals.mjs; code: the line it is on). → the record. */
export const dismissAnalysis = (st, repo, file, s, code, how, reason = '') =>
  keepItem(st, how, { hash: analysisHash(repo, file, s, code), what: 'analysis', about: 'fr:analysis', finding: { kind: `analysis: ${s.label}`, severity: s.severity ?? null, note: s.text, ref: { repo, file, lines: String(s.at.line) } }, ...(code != null ? { code: [code] } : {}) }, reason);

/**
 * The dismissed among a list's entries → Map entry → dismissal. The entry as it was wins;
 * only when it is gone, the one entry about the same thing (two: neither, as fr cannot
 * tell which was meant).
 */
export function dismissedItems(st, what, list) {
  const out = new Map();
  const open = arr(list).filter((x) => toCheck(what, x));
  const ds = (st?.dismissed ?? []).filter((d) => d.what === what);
  if (!ds.length) return out;
  const gone = [];
  for (const d of ds) {
    const same = open.filter((x) => itemHash(what, x) === d.hash);
    for (const x of same) out.set(x, d);
    if (!same.length) gone.push(d);
  }
  for (const d of gone) {
    const like = open.filter((x) => !out.has(x) && sameItem(d, x));
    if (like.length === 1) out.set(like[0], d);
  }
  return out;
}

/** What a view shows of a dismissal: {how, reason, at, key}. */
export const dismissalShown = (d) => ({ how: d.how, reason: d.reason, at: d.at, key: d.id ?? d.hash, ...(d.proposedBy ? { proposedBy: d.proposedBy } : {}) });

/**
 * Marks the annotations' findings with the reviewer's dismissals (ann is changed in
 * place): `$dismissed` on a finding dismissed as it stands (the views leave it out; a link
 * to it still resolves), `$like` on one like a dismissed finding (shown folded, saying so).
 * The other entries to check (ITEMS): `$dismissed` only.
 */
export function markDismissed(ann, st) {
  if (!ann || typeof ann !== 'object') return ann;
  for (const [what, { list }] of Object.entries(ITEMS)) {
    const of = dismissedItems(st, what, ann[list]);
    for (const x of arr(ann[list])) {
      if (!x || typeof x !== 'object') continue;
      delete x.$dismissed;
      if (of.has(x)) x.$dismissed = dismissalShown(of.get(x));
    }
  }
  for (const f of arr(ann.findings)) {
    if (!f || typeof f !== 'object') continue;
    delete f.$dismissed;
    delete f.$like;
    delete f.$proposed;
    const m = dismissalOf(st, f);
    if (m) f[m.exact ? '$dismissed' : '$like'] = dismissalShown(m.d);
    const p = !m?.exact && proposalOf(st, f);
    if (p) f.$proposed = { how: p.how, reason: p.reason, by: p.by, at: p.at, key: p.id ?? p.hash };
  }
  return ann;
}

/**
 * The annotations as the reviewer sees them (ann changed in place): without the answers
 * they deleted, the findings they dismissed marked, their threads within reach of a link
 * (`#thread:<id>`, sections.mjs) as `$threads`, and (root: the feature's folder) the
 * review's rounds as `$review` (fr check checks the resolutions against them), each
 * current finding's resolution as `$resolution` (src/resolutions.mjs): properties no walk
 * or JSON sees.
 */
export function withReviewerState(ann, st, root = null) {
  if (!ann || typeof ann !== 'object') return ann;
  withoutDeleted(ann, st);
  markDismissed(ann, st);
  setThreads(ann, st);
  if (root) {
    setReview(ann, st, root);
    markResolutions(ann, st, root);
  }
  return ann;
}
/** The review's state and folder, for checking the resolutions against the rounds (fr check). */
export const setReview = (ann, st, root) => ann && typeof ann === 'object' && Object.defineProperty(ann, '$review', { value: { root, st }, enumerable: false, configurable: true, writable: true });
export const setThreads = (ann, st) => ann && typeof ann === 'object' && Object.defineProperty(ann, '$threads', { value: st?.comments ?? [], enumerable: false, configurable: true, writable: true });
