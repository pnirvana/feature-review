// The overview (discovery §10, "the map first"): the annotations that describe the whole
// change rather than a hunk, one tab each: design (§7), names (§8), contracts and rollout
// (§6). Each citation is a row the viewer can jump from (⏎: to the code in the review, or
// the cited code expanded in place when it is not part of the change).
//
// Facts the tool can check are added as "fr noticed", apart from the agent's own words.
import { renderBlock } from './md/render.mjs';
import { parseDoc } from './md/parse.mjs';
import { codeView } from './md/render.mjs';
import { pad, plain, restyle } from './md/term.mjs';
import { DISMISS_HOW } from './state.mjs';

export const TABS = [
  { id: 'design', title: 'Design', count: (a) => (Array.isArray(a.design) ? a.design.length : 0) },
  { id: 'names', title: 'Names', count: (a) => (Array.isArray(a.names) ? a.names.length : 0) },
  { id: 'contracts', title: 'Contracts', count: (a) => (Array.isArray(a.contracts) ? a.contracts.length : 0) },
  { id: 'rollout', title: 'Rollout', count: (a) => (a.rollout && typeof a.rollout === 'object' ? 1 : 0) },
  { id: 'questions', title: 'Questions', count: (a) => (Array.isArray(a.explanations) ? a.explanations.length : 0) },
];

const BADGE = { high: 'riskhigh', medium: 'riskmedium', low: 'risklow', broken: 'riskhigh', unclear: 'riskmedium', ok: 'risklow', no: 'riskhigh', yes: 'risklow' };
const badge = (text, style) => [` ${String(text).toUpperCase().replace(/-/g, ' ')} `, style];
const spacer = () => ({ kind: 'blank', spacer: true, segs: [] });
const str = (x) => typeof x === 'string' && x.trim() !== '';

function md(text, width, indent = 2, extra = '') {
  const rows = [];
  parseDoc(String(text ?? '')).forEach((b, i) => {
    if (i) rows.push(spacer());
    for (const r of renderBlock(b, { width: Math.max(10, width - indent), highlight: 'builtin' })) rows.push({ kind: 'text', segs: [[' '.repeat(indent), ''], ...(extra ? restyle(r.segs, extra) : r.segs)] });
  });
  return rows;
}

const where = (res, ref) => {
  if (!res?.ok) return ref?.hunk ?? `${ref?.repo ?? ref?.path ?? '?'}/${ref?.file ?? '?'}:${ref?.lines ?? '?'}`;
  return `${res.repo}/${res.file}:${res.side === 'old' ? '-' : ''}${res.from === res.to ? res.from : `${res.from}-${res.to}`}`;
};

/**
 * A citation as a row to jump from, and, when expanded, its code. inChange: the cited lines
 * are part of the change (⏎ jumps to them in the review); else ⏎ expands them here.
 */
function refRows(ctx, ref, { indent = 2, label = null, note = null } = {}) {
  const res = ctx.refs.get(ref) ?? null;
  const inChange = Boolean(res?.ok && res.units.length);
  const rows = [
    {
      kind: 'ref',
      ref,
      res,
      segs: [
        [' '.repeat(indent), ''],
        ...(label ? [[label, 'dim'], [' ', '']] : []),
        [where(res, ref), res?.ok ? (inChange ? 'link' : 'bold') : 'red'],
        ...(res && !res.ok ? [[`  does not resolve: ${res.error}`, 'red']] : res?.external ? [['  outside the feature', 'dim']] : !inChange && res?.ok ? [['  unchanged', 'dim']] : []),
        ...(note ? [['  ', ''], ...note] : []),
      ],
    },
  ];
  if (res?.ok && !inChange && ctx.expanded.has(ref))
    rows.push(
      ...codeView({ groups: [{ lines: res.code.map((l) => ({ t: ' ', s: l.s, n: l.n })) }], name: res.file, width: ctx.width - indent - 2, highlight: 'builtin' }).map((r) => ({ kind: 'code', ref, segs: [[' '.repeat(indent + 2), ''], ...r.segs] })),
    );
  return rows;
}

/** A heading on a band; a badge keeps its own background. */
const OWN_BG = /\b(risk\w+|role|fact|explain|asked)\b|(^|[ ;])48;/;
const heading = (segs, width) => ({ kind: 'item', segs: pad(segs.map((x) => (OWN_BG.test(x[1] ?? '') ? x : restyle([x], 'band')[0])), width, 'band') });
const empty = (what) => [{ kind: 'text', segs: [[`  The agent wrote no ${what}.`, 'dim']] }];

/**
 * The reviewer's questions asked on an entry of the overview (A there), and the agent's
 * answers: under that entry, tinted apart like in the diff. Every row knows its entry
 * (item) and what x deletes (del).
 */
const QA_OWN = /\b(explain|asked|code)\b|48;/;
function qaRows(ctx, item, list = ctx.qa.get(item) ?? []) {
  const rows = [];
  const bar = [['  ', ''], ['▎ ', 'explainbar']];
  const tint = (segs) => pad([...bar, ...segs.map((x) => (QA_OWN.test(x[1] ?? '') ? x : restyle([x], 'explainband')[0]))], ctx.width, 'explainband');
  const text = (t, extra) => md(t, ctx.width - 4, 2, extra).map((r) => ({ ...r, segs: tint(r.segs) }));
  for (const { q, e, i } of list) {
    const from = rows.length;
    rows.push(spacer());
    const question = String(e?.question ?? q.question ?? '');
    rows.push({ kind: 'item', segs: tint([e ? [' EXPLAINED ', 'explain'] : [' ASKED ', 'asked'], ['  ', ''], ['you asked', 'dim italic']]) });
    rows.push(...text(question, 'bold'));
    if (!e) rows.push({ kind: 'text', segs: tint([["  waiting for the agent's answer (in its pane until then)", 'dim italic']]) });
    else if (str(e.answer)) rows.push({ kind: 'text', segs: tint([]) }, ...text(e.answer));
    rows.slice(from).forEach((r) => !r.spacer && Object.assign(r, { item, asked: q.id, del: e ? `explain:${i}` : `asked:${q.id}`, src: e ?? { question: q.question } }));
  }
  return rows;
}

/** A row's text, to find again where a question was asked (the state keeps it as ov.at). */
export const rowText = (r) => plain(r?.segs ?? []).replace(/\s+/g, ' ').trim();

/**
 * The rows from `from` on are the entry `item` (A asks about it). Its questions follow the
 * paragraph (or other block) they were asked on, as in the diff under the line; at the end
 * of the entry when that text is gone.
 */
function entry(ctx, rows, from, item, src = null) {
  for (const r of rows.slice(from)) if (!r.spacer && r.item === undefined) Object.assign(r, { item, ...(src ? { src } : {}) });
  const at = new Map();
  for (const x of ctx.qa.get(item) ?? []) {
    let end = rows.length;
    const i = x.q.ov?.at ? rows.findIndex((r, j) => j >= from && !r.spacer && !r.del && rowText(r) === x.q.ov.at) : -1;
    if (i >= 0) for (end = i + 1; end < rows.length && !rows[end].spacer; ) end++;
    at.set(end, [...(at.get(end) ?? []), x]);
  }
  for (const end of [...at.keys()].sort((a, b) => b - a)) rows.splice(end, 0, ...qaRows(ctx, item, at.get(end)));
}

function design(ctx) {
  const list = Array.isArray(ctx.ann.design) ? ctx.ann.design : [];
  const rows = [];
  // how the change works as a whole, then type by type
  if (str(ctx.ann.overview)) {
    rows.push(heading([[' How it works', 'bold']], ctx.width), spacer(), ...md(ctx.ann.overview, ctx.width));
    entry(ctx, rows, 0, 'design:overview', { overview: ctx.ann.overview });
    rows.push(spacer(), spacer());
  }
  if (!list.length) return rows.length ? rows : empty('design notes');
  list.forEach((d, i) => {
    if (i) rows.push(spacer(), spacer());
    const from = rows.length;
    rows.push(heading([[' ', ''], [String(d.type ?? '?'), 'bold'], ['   ', ''], ...(d.change ? [badge(d.change, 'role'), [' ', '']] : []), ...(d.layer ? [[d.layer, 'dim']] : [])], ctx.width));
    if (d.ref) rows.push(...refRows(ctx, d.ref));
    if (str(d.responsibility)) rows.push(spacer(), ...md(d.responsibility, ctx.width));
    // facts the tool sees for itself
    const noticed = [];
    if (str(d.responsibility) && /\band\b/i.test(d.responsibility)) noticed.push('the responsibility needs an “and”: one type doing two things?');
    for (const dep of Array.isArray(d.dependencies_added) ? d.dependencies_added : [])
      if (d.layer === 'domain' && dep?.layer === 'infrastructure' && !(d.signals ?? []).some((s) => s?.kind === 'domain-depends-on-infrastructure')) noticed.push(`a domain type now depends on infrastructure: ${dep.to}`);
    const deps = Array.isArray(d.dependencies_added) ? d.dependencies_added : [];
    if (deps.length) {
      rows.push(spacer(), { kind: 'text', segs: [['  new dependencies', 'dim bold']] });
      for (const dep of deps) rows.push(...(dep?.ref ? refRows(ctx, dep.ref, { indent: 4, label: `→ ${dep?.to ?? '?'}${dep?.layer ? ` (${dep.layer})` : ''}` }) : [{ kind: 'text', segs: [[`    → ${dep?.to ?? '?'}${dep?.layer ? ` (${dep.layer})` : ''}`, '']] }]));
    }
    for (const s of Array.isArray(d.signals) ? d.signals : []) {
      rows.push(spacer(), { kind: 'text', segs: [['  ', ''], badge(s?.kind ?? '?', 'riskmedium')] });
      if (str(s?.note)) rows.push(...md(s.note, ctx.width, 4));
      for (const r of Array.isArray(s?.refs) ? s.refs : []) rows.push(...refRows(ctx, r, { indent: 4 }));
    }
    for (const n of noticed) rows.push(spacer(), { kind: 'text', segs: [['  ', ''], [' FR NOTICED ', 'fact'], ['  ', ''], [n, '']] });
    const prec = Array.isArray(d.precedent) ? d.precedent : [];
    if (prec.length) {
      rows.push(spacer(), { kind: 'text', segs: [['  how the codebase does it', 'dim bold']] });
      for (const p of prec) {
        if (p?.ref) rows.push(...refRows(ctx, p.ref, { indent: 4 }));
        if (str(p?.note)) rows.push(...md(p.note, ctx.width, 4));
      }
    }
    if (str(d.opinion)) rows.push(spacer(), { kind: 'text', segs: [["  the agent's opinion", 'dim bold']] }, ...md(d.opinion, ctx.width, 4, 'italic'));
    entry(ctx, rows, from, `design:${d.type ?? i}`, d);
  });
  return rows;
}

/** A name or a contract the reviewer dismissed (x): said beside it. */
const dismissedText = (d) => `dismissed · ${DISMISS_HOW[d.how] ?? d.how}${d.reason ? `: ${d.reason}` : ''}`;
const NAME_FLAG = { ok: 'risklow', technical: 'riskmedium', 'differs-from-codebase': 'riskmedium', 'inconsistent-across-services': 'riskhigh' };

function names(ctx) {
  const list = Array.isArray(ctx.ann.names) ? ctx.ann.names : [];
  if (!list.length) return empty('names list');
  // flagged names first, side by side; "ok" ones after
  const settled = (n) => n?.flag === 'ok' || Boolean(n?.$dismissed);
  const order = [...list].sort((a, b) => settled(a) - settled(b));
  const w = Math.min(28, Math.max(...order.map((n) => String(n?.name ?? '').length)));
  const rows = [];
  order.forEach((n, i) => {
    if (i) rows.push(spacer());
    const from = rows.length;
    rows.push({
      kind: 'item',
      segs: [
        [' ', ''],
        [String(n?.name ?? '?').padEnd(w), 'bold'],
        ['  ', ''],
        [String(n?.kind ?? '').padEnd(10), 'dim'],
        ['  ', ''],
        ...(n?.$dismissed ? [[dismissedText(n.$dismissed), 'dim']] : n?.flag ? [badge(n.flag, NAME_FLAG[n.flag] ?? 'riskmedium')] : []),
      ],
    });
    if (n?.ref) rows.push(...refRows(ctx, n.ref, { indent: 3 }));
    for (const c of Array.isArray(n?.codebase) ? n.codebase : []) rows.push(...(c?.ref ? refRows(ctx, c.ref, { indent: 3, label: `the codebase calls it ${c?.name ?? '?'}:` }) : []));
    if (str(n?.note)) rows.push(...md(n.note, ctx.width, 3));
    entry(ctx, rows, from, `names:${n?.name ?? i}`, n);
  });
  return rows;
}

function contracts(ctx) {
  const list = Array.isArray(ctx.ann.contracts) ? ctx.ann.contracts : [];
  if (!list.length) return empty('contract notes');
  const rows = [];
  list.forEach((c, i) => {
    if (i) rows.push(spacer(), spacer());
    const from = rows.length;
    rows.push(heading([[' ', ''], [String(c?.name ?? '?'), 'bold'], ['   ', ''], ...(c?.kind ? [[c.kind, 'dim'], ['   ', '']] : []), ['backward compatible ', ''], ...(c?.compatible ? [badge(c.compatible, c.$dismissed ? 'risklow' : BADGE[c.compatible] ?? 'riskmedium')] : []), ...(c?.$dismissed ? [['   ', ''], [dismissedText(c.$dismissed), 'dim']] : [])], ctx.width));
    if (c?.producer?.ref) rows.push(...refRows(ctx, c.producer.ref, { label: 'producer' }));
    const fields = Array.isArray(c?.fields) ? c.fields : [];
    if (fields.length) {
      const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
      const table = ['| field | producer | consumer | note |', '|---|---|---|---|', ...fields.map((f) => `| \`${esc(f?.name)}\` | ${esc(f?.producer)} | ${esc(f?.consumer)} | ${esc(f?.note)} |`)].join('\n');
      rows.push(spacer(), ...md(table, ctx.width));
    }
    const cons = Array.isArray(c?.consumers) ? c.consumers : [];
    if (cons.length) {
      rows.push(spacer(), { kind: 'text', segs: [['  consumers', 'dim bold']] });
      for (const x of cons) {
        rows.push(
          ...(x?.ref
            ? refRows(ctx, x.ref, {
                indent: 4,
                note: [...(x?.status ? [badge(x.status, BADGE[x.status] ?? 'riskmedium'), [' ', '']] : []), [x?.changed ? 'changed' : 'not changed', x?.changed ? 'dim' : 'yellow']],
              })
            : []),
        );
        if (str(x?.note)) rows.push(...md(x.note, ctx.width, 6));
      }
    }
    entry(ctx, rows, from, `contracts:${c?.name ?? i}`, c);
  });
  return rows;
}

function rollout(ctx) {
  const ro = ctx.ann.rollout;
  if (!ro || typeof ro !== 'object') return empty('rollout notes');
  const rows = [];
  const order = Array.isArray(ro.order) ? ro.order : [];
  if (order.length) {
    rows.push(heading([[' deploy in this order   ', 'bold'], ...order.flatMap((n, i) => [...(i ? [['  →  ', 'dim']] : []), [`${i + 1}. ${n}`, 'bold']])], ctx.width));
    if (str(ro.why)) rows.push(spacer(), ...md(ro.why, ctx.width));
    entry(ctx, rows, 0, 'rollout:order', { why: ro.why });
  }
  const partial = Array.isArray(ro.partial) ? ro.partial : [];
  if (partial.length) {
    rows.push(spacer(), spacer(), heading([[' while only some services are deployed', 'bold']], ctx.width));
    partial.forEach((p, i) => {
      rows.push(spacer());
      const from = rows.length;
      rows.push({
        kind: 'item',
        segs: [
          ['  ', ''],
          ...(p?.risk ? [badge(p.risk, BADGE[p.risk] ?? 'riskmedium'), ['  ', '']] : []),
          ['deployed ', 'dim'],
          [(p?.deployed ?? []).join(', ') || '?', 'bold'],
          ['   not yet ', 'dim'],
          [(p?.not ?? []).join(', ') || '?', 'bold'],
        ],
      });
      if (str(p?.effect)) rows.push(...md(p.effect, ctx.width, 4));
      entry(ctx, rows, from, `rollout:partial:${i}`, p);
    });
  }
  const config = Array.isArray(ro.config) ? ro.config : [];
  if (config.length) {
    rows.push(spacer(), spacer(), heading([[' configuration', 'bold']], ctx.width));
    config.forEach((c, i) => {
      rows.push(spacer());
      const from = rows.length;
      if (c?.ref) rows.push(...refRows(ctx, c.ref));
      if (str(c?.note)) rows.push(...md(c.note, ctx.width, 4));
      entry(ctx, rows, from, `rollout:config:${i}`, c);
    });
  }
  return rows.length ? rows : empty('rollout notes');
}

/**
 * The reviewer's questions and the agent's answers (the ask key), in the order asked: the
 * general ones only here, the ones about a line also under that line in the diff, the ones
 * about an entry of the overview also under that entry.
 */
const askedWhere = (q) =>
  q?.ov ? `asked in the overview: ${TABS.find((t) => t.id === q.ov.tab)?.title ?? q.ov.tab}${q.ov.title ? ` · ${q.ov.title}` : ''}` : q?.file ? `about ${q.repo}/${q.file}${q.line != null ? `:${q.side === 'old' ? '-' : '+'}${q.line}` : ''}` : 'about the whole change';
function questions(ctx) {
  const list = Array.isArray(ctx.ann.explanations) ? ctx.ann.explanations : [];
  const rows = [];
  // asked, not answered in the file yet
  // every row of an entry knows it, so x deletes it from any of them
  const tag = (from, del) => rows.slice(from).forEach((r) => !r.spacer && (r.del = del));
  ctx.waiting.forEach((q, i) => {
    const from = rows.length;
    rows.push(...(i ? [spacer()] : []), heading([[' ', ''], [' ASKED ', 'asked'], ['  ', ''], [String(q.question).split('\n')[0].slice(0, ctx.width - 12), 'bold']], ctx.width));
    rows.push({ kind: 'text', segs: [[`  ${askedWhere(q)} · waiting for the agent's answer`, 'dim']] });
    tag(from, `asked:${q.id}`);
  });
  if (rows.length) rows.push(spacer(), spacer());
  if (!list.length && rows.length) return rows;
  if (!list.length) return [{ kind: 'text', segs: [['  No questions yet. A asks the agent about the line under the cursor, or (here) about the whole change. x deletes one.', 'dim']] }];
  list.forEach((e, i) => {
    if (i) rows.push(spacer(), spacer());
    const from = rows.length;
    rows.push(heading([[' ', ''], [' EXPLAINED ', 'explain'], ['  ', ''], [String(e?.question ?? '?').split('\n')[0].slice(0, ctx.width - 6), 'bold']], ctx.width));
    const more = String(e?.question ?? '').split('\n').slice(1).join('\n').trim();
    if (more) rows.push(...md(more, ctx.width, 4, 'dim'));
    const q = e?.asked ? ctx.byId.get(e.asked) : null;
    if (q?.ov) rows.push({ kind: 'text', segs: [[`  ${askedWhere(q)}`, 'dim']] });
    if (e?.ref) rows.push(...refRows(ctx, e.ref, { label: 'about' }));
    else if (!q?.ov) rows.push({ kind: 'text', segs: [['  about the whole change', 'dim']] });
    if (str(e?.answer)) rows.push(spacer(), ...md(e.answer, ctx.width));
    tag(from, `explain:${i}`);
    rows.slice(from).forEach((r) => !r.spacer && (r.src = e));
  });
  return rows;
}

/**
 * One tab's rows. checked: checkAnnotations() plus {ann}; expanded: the refs whose code is
 * shown. Rows: kind 'item' | 'text' | 'ref' (ref, res: a jump target) | 'code' | 'blank'.
 */
export function overviewRows(checked, tab, { width = 100, expanded = new Set(), waiting = [], asked = [] } = {}) {
  const ann = checked?.ann ?? {};
  // the questions asked on an entry here (state: asked), answered or waiting, by entry
  const byId = new Map(asked.map((q) => [q.id, q]));
  const qa = new Map();
  const add = (item, x) => qa.set(item, [...(qa.get(item) ?? []), x]);
  (Array.isArray(ann.explanations) ? ann.explanations : []).forEach((e, i) => {
    const q = e?.asked ? byId.get(e.asked) : null;
    if (q?.ov?.item) add(q.ov.item, { q, e, i });
  });
  for (const q of waiting) if (q.ov?.item) add(q.ov.item, { q });
  const ctx = { ann, refs: checked?.refs ?? new Map(), width, expanded, waiting, byId, qa };
  const fn = { design, names, contracts, rollout, questions }[tab];
  if (!fn) return [];
  const rows = fn(ctx);
  if (tab === 'questions') return rows;
  // asked on the tab, not on an entry: at its top
  const top = qaRows(ctx, `${tab}:`);
  return top.length ? [...top.slice(1), spacer(), spacer(), ...rows] : rows;
}

/** The tab bar: each tab with its count, the current one marked. */
export const tabBar = (checked, current) =>
  TABS.flatMap((t, i) => {
    const n = t.count(checked?.ann ?? {});
    return [[i ? '  ' : '', ''], [` ${i + 1} ${t.title}${n ? ` ${n}` : ''} `, t.id === current ? 'inverse bold' : n ? '' : 'dim']];
  });
