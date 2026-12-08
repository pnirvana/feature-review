// The review as data, for a viewer other than the terminal: the atf-web workspace (web/,
// docs/web.md). The same review the terminal viewer draws, from the same modules: the
// change (workspace.mjs), the annotations checked (annotations.mjs), the notes in the diff
// (inline.mjs), fr's signals, the reviewer's state (state.mjs). Everything in it is plain
// JSON; what it cites carries its resolution (`$res`), so the page needs no file access.
import path from 'node:path';
import { loadWorkspace } from './workspace.mjs';
import { readAnnotations, checkAnnotations, unitIds } from './annotations.mjs';
import { resolutionsOf } from './resolutions.mjs';
import { readState, withReviewerState, locate, pendingQuestions, explanationId, ITEMS, analysisHash } from './state.mjs';
import { collectCallouts } from './inline.mjs';
import { changedSince } from './rounds.mjs';
import { isMe, ownerOf, needsMe, syncStateOf, syncing } from './threads.mjs';
import { notesByUnit, filesInReadingOrder, readingOrder, fid } from './rows.mjs';

/** A citation's resolution, as the page needs it. */
export function slimRes(res) {
  if (!res) return null;
  if (!res.ok) return { ok: false, error: res.error };
  const { ok, repo, file, side, from, to, units, hunkId, external, code } = res;
  return { ok, repo, file, side, from, to, units, ...(hunkId ? { hunkId } : {}), ...(external ? { external: true } : {}), ...(code ? { code } : {}) };
}

/** The annotation file with each citation's resolution beside it ($res). */
function withResolutions(ann, refs) {
  if (!ann) return null;
  return JSON.parse(JSON.stringify(ann, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) && refs?.has(v) ? { ...v, $res: slimRes(refs.get(v)) } : v)));
}

/** Each explanation with its id ($id: what deleting it takes, src/state.mjs explanationId). */
function withIds(out, ann) {
  if (Array.isArray(out?.explanations)) out.explanations.forEach((e, i) => e && (e.$id = explanationId(ann.explanations[i])));
  return out;
}

const LISTS = { finding: 'findings', ghost: 'ghosts', test: 'tests' };

/**
 * The model of a review (dir: the feature's folder, as `fr <dir>` takes it). → {name, root,
 * repos, files, groups, ungrouped, order, callouts, notes, ann, state, check}. See
 * toModel.
 */
export async function reviewModel(dir) {
  return (await loadReview(dir)).model;
}

/** The change itself (workspace.mjs), the annotations checked, and its model: the server part keeps the first two for the peek. */
export async function loadReview(dir) {
  const ws = await loadWorkspace(dir);
  const st = readState(ws.root);
  const { ann, error } = readAnnotations(ws.root);
  withReviewerState(ann, st, ws.root); // the answers the reviewer deleted, the findings they dismissed, their threads
  let checked = null;
  let annError = error ?? null;
  try {
    checked = ann ? { ann, ...(await checkAnnotations(ann, ws)) } : null;
  } catch (e) {
    annError = e.message;
  }
  return { ws, checked, model: toModel(ws, st, checked, annError) };
}

/**
 * - repos: [{name, error?, branch, base, baseRef, head, dirty}]
 * - files: in reading order per repository: [{fid, repo, file, old, status, binary?, add,
 *   del, dirty, key, signals, coverage (of its changed lines: JaCoCo), hunks: [{key, id (gateway:H3), header, oldStart, newStart,
 *   lines: [[t, s, old, new]], signals, mechanical}]}]
 * - groups: [{i (in ann.groups), gid, units, parts: [{i, res}], verified}]; ungrouped: [unit]
 * - order: the units in reading order ([{unit, fid, group}]): "next not reviewed"
 * - callouts: {unit: [a note under its line]}: findings, unchanged callers, test flags,
 *   answers, fr's signals with a line; each with `anchor` ({kind, i}) to its annotation
 * - notes: {unit | '': [{kind: finding|ghost|test, i, res}]}: annotations shown under a
 *   hunk, not at a line ('': under none)
 * - ann: the annotation file, each citation with its $res
 * - state: {marks: [unit], comments: [{…, loc}], questions, waiting: [id]}
 * - check: {errors, warnings, stale, annError}
 */
/** A file's coverage (JaCoCo, src/coverage.mjs) as JSON: {stale, lines: {n: covered|partly|missed}, branches: {n: {missed, taken}}} | null. */
const coverageOf = (c) => (c ? { stale: Boolean(c.stale), lines: Object.fromEntries(c.lines ?? []), branches: Object.fromEntries(c.branches ?? []) } : null);

/** A service's static analysis reports (SARIF): {reports, newest, unreadable: [file]}, or null (none: it is optional). */
function analysisOf(ws, r) {
  const reps = ws.signals?.analysis?.get(r.name) ?? [];
  if (!reps.length) return null;
  return { reports: reps.length, newest: Math.max(...reps.map((x) => x.mtime)), unreadable: reps.filter((x) => x.error).map((x) => path.relative(r.dir, x.file)) };
}
/** A service's coverage reports, for its files: {reports, newest} (none: JVM code changed and no report), or null (no JVM code). */
function reportsOf(ws, r) {
  if (!r.files.some((f) => /\.(java|kt|groovy|scala)$/.test(f.file))) return null;
  const reps = ws.signals?.reports?.get(r.name) ?? [];
  return { reports: reps.length, newest: reps.length ? Math.max(...reps.map((x) => x.mtime)) : null };
}

/** A comment or thread, as the page shows it: where it is now, what it needs from the reviewer, how it stands against GitLab. */
export function commentShown(c, st, ws, sync = syncing(st)) {
  const loc = locate(c, ws);
  return { ...c, loc: loc ? { side: loc.side, line: loc.line, outdated: loc.outdated, moved: Boolean(loc.moved), ...(loc.mr ? { mr: true } : {}) } : null, $needs: needsMe(c, st.gitlabUser ?? null), $sync: syncStateOf(c, sync), $mine: isMe(c.author), $owner: isMe(ownerOf(c)) ? null : ownerOf(c).name, replies: (c.replies ?? []).map((r) => ({ ...r, $mine: isMe(r.author), $sync: isMe(r.author) && sync && (c.links ?? []).length ? syncStateOf({ ...r, links: r.link ? [r.link] : [] }, true) : null })) };
}

export function toModel(ws, st, checked, annError = null) {
  const ids = new Map(unitIds(ws).map((u) => [u.unit, u.id]));
  const sig = ws.signals ?? { units: new Map(), files: new Map(), mechanical: new Set() };
  // an analyser's error the reviewer dismissed: marked with its dismissal's key, and where it is in the list
  const dismissedAnalysis = new Set((st.dismissed ?? []).filter((d) => d.what === 'analysis').map((d) => d.hash));
  const analysisAt = new Map();
  const dismissedSignal = (repo, file, h, s, k) => {
    if (!dismissedAnalysis.size || s.kind !== 'analysis' || !s.at) return {};
    const key = analysisHash(repo, file, s, h.lines.find((l) => l[0] === '+' && l[3] === s.at.line)?.[1]);
    if (!dismissedAnalysis.has(key)) return {};
    analysisAt.set(key, `analysis:${h.key}:${s.at.line}:${k}`);
    return { dismissed: key };
  };
  const files = ws.repos.flatMap((r) =>
    filesInReadingOrder(r, ws.signals).map((f) => ({
      fid: fid(f),
      repo: f.repo,
      file: f.file,
      old: f.old,
      status: f.status,
      ...(f.binary ? { binary: true } : {}),
      add: f.add,
      del: f.del,
      dirty: f.dirty,
      key: f.key,
      id: f.hunks.length ? null : ids.get(f.key),
      signals: sig.files.get(fid(f)) ?? [],
      coverage: coverageOf(sig.coverage?.get(fid(f))),
      hunks: f.hunks.map((h) => ({
        key: h.key,
        id: ids.get(h.key),
        header: h.header,
        oldStart: h.oldStart,
        newStart: h.newStart,
        lines: h.lines,
        signals: (sig.units.get(h.key) ?? []).map(({ at, ...s }, k) => ({ ...s, ...(at ? { at } : {}), ...dismissedSignal(r.name, f.file, h, { at, ...s }, k) })),
        mechanical: sig.mechanical.has(h.key),
      })),
    })),
  );

  const ann = checked?.ann ?? null;
  const indexIn = (list, x) => (Array.isArray(ann?.[list]) ? ann[list].indexOf(x) : -1);

  // the notes in the diff, under their line
  const { byUnit, inlined } = collectCallouts(ws, checked);
  const anchorOf = (key) => {
    const m = /^(finding|ghost|flag|explain):(\d+)(?::(\d+))?/.exec(key);
    if (!m) return null;
    if (m[1] === 'flag') return { kind: 'test', i: +m[2], flag: +m[3] };
    return { kind: m[1] === 'explain' ? 'explanation' : m[1], i: +m[2] };
  };
  // an answer to a question asked here goes where the question was asked (with it), not at the lines it cites
  const asked = new Set((st.questions ?? []).map((q) => q.id));
  const callouts = {};
  for (const [u, list] of byUnit)
    callouts[u] = list.filter((c) => !(c.asked && asked.has(c.asked))).map(({ src, expand, ref, refRaw, ...c }) => ({ ...c, anchor: anchorOf(c.key), ...(ref ? { ref: slimRes(ref) } : {}) }));

  // the annotations shown under a hunk rather than at a line
  const notes = {};
  for (const [u, list] of notesByUnit(checked, inlined)) notes[u ?? ''] = list.map(({ kind, x, res }) => ({ kind, i: indexIn(LISTS[kind], x), res: slimRes(res) }));

  const groups = (checked?.groups ?? []).map(({ g, parts, units }, gi) => ({
    i: indexIn('groups', g),
    gid: g?.id ?? `#${gi + 1}`,
    units,
    parts: parts.map(({ p, res }) => ({ i: Array.isArray(g?.parts) ? g.parts.indexOf(p) : -1, res: slimRes(res) })),
    verified: units.length > 0 && units.every((u) => sig.mechanical.has(u)),
  }));
  const grouped = new Set(groups.flatMap((g) => g.units));
  const ungrouped = files.flatMap((f) => (f.hunks.length ? f.hunks.map((h) => h.key) : [f.key])).filter((u) => !grouped.has(u));

  const sync = syncing(st);
  return {
    name: ws.name,
    root: ws.root,
    single: Boolean(ws.single),
    repos: ws.repos.map((r) => ({ name: r.name, path: path.relative(ws.root, r.dir) || '.', ...(r.error ? { error: r.error } : {}), branch: r.branch ?? null, base: r.base ?? null, baseRef: r.baseRef ?? null, head: r.head ?? null, dirty: r.dirty ?? 0, coverage: reportsOf(ws, r), analysis: analysisOf(ws, r) })),
    files,
    groups,
    ungrouped,
    order: readingOrder(ws, checked, groups.length ? 'groups' : 'services').map(({ unit, fid: f, group }) => ({ unit, fid: f, group })),
    callouts,
    notes,
    ann: withIds(withResolutions(ann, checked?.refs), ann),
    state: {
      marks: Object.keys(st.marks ?? {}),
      // the reviewer's comments and the merge requests' threads (src/threads.mjs): where each
      // is now, what it needs from the reviewer, how it stands against GitLab
      comments: (st.comments ?? []).map((c) => commentShown(c, st, ws, sync)),
      syncing: sync,
      // the rounds of review ended (src/rounds.mjs), each with the hunks changed since it ended
      rounds: (st.rounds ?? []).map((r) => ({ n: r.n, at: r.at, ...(r.note ? { note: r.note } : {}), changed: [...(changedSince(ws, st, r.n) ?? [])], repos: r.repos.map(({ name, head, snapshot: s, error }) => ({ name, head, snapshot: s, ...(error ? { error } : {}) })) })),
      questions: (st.questions ?? []).map((q) => {
        // its answer (the explanation asked for it), and where its line is now
        const i = Array.isArray(ann?.explanations) ? ann.explanations.findIndex((e) => e?.asked && String(e.asked) === q.id) : -1;
        const loc = q.line != null && q.file ? locate(q, ws) : null;
        return { ...q, answer: i >= 0 ? i : null, ...(loc ? { loc: { side: loc.side, line: loc.line, outdated: loc.outdated } } : {}) };
      }),
      waiting: pendingQuestions(st, ann).map((q) => q.id),
      // the findings the reviewer dismissed: i, the finding in ann.findings when it is still there as it was
      // (what: 'finding' or another entry to check; id: the entry in the browser's list, while there)
      dismissed: (st.dismissed ?? []).map((d) => {
        if (d.what) {
          const i = d.what === 'analysis' ? -1 : (ann?.[ITEMS[d.what]?.list] ?? []).findIndex((x) => x?.$dismissed?.key === d.hash);
          return { key: d.hash, what: d.what, how: d.how, reason: d.reason, at: d.at, finding: d.finding, i: i >= 0 ? i : null, id: i >= 0 ? `${d.what}:${i}` : analysisAt.get(d.hash) ?? null };
        }
        const i = Array.isArray(ann?.findings) ? ann.findings.findIndex((f) => f?.$dismissed && (f.$dismissed.key === (d.id ?? d.hash))) : -1;
        return { key: d.id ?? d.hash, how: d.how, reason: d.reason, at: d.at, finding: d.finding, what: 'finding', i: i >= 0 ? i : null, id: i >= 0 ? `finding:${i}` : null };
      }),
    },
    // how each issue of the round before was resolved, as the agent says (src/resolutions.mjs):
    // i (in ann.resolutions), the finding as it was (current: still in ann.findings, at
    // findingIndex), the thread by its id; verdict: the reviewer's
    resolutions: resolutionsOf(ann, st, ws.root).map((x) => ({
      key: x.key,
      i: x.i,
      kind: x.kind,
      id: x.id,
      state: x.r.state,
      how: x.r.how ?? '',
      round: x.round,
      ...(x.kind === 'finding' ? { finding: x.finding ? { kind: x.finding.kind ?? null, severity: x.finding.severity ?? null, note: x.finding.note ?? '', ref: x.finding.ref ?? null } : null, current: x.current, findingIndex: x.current ? ann.findings.findIndex((f) => f?.id != null && String(f.id) === x.id) : null } : { thread: x.thread ? x.thread.id : null }),
      verdict: x.verdict ? { verdict: x.verdict.verdict, ...(x.verdict.reason ? { reason: x.verdict.reason } : {}) } : null,
    })),
    check: {
      errors: checked?.errors ?? [],
      warnings: checked?.warnings ?? [],
      stale: checked?.stale ?? [],
      annError,
    },
  };
}
