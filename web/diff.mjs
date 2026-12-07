// A hunk as the review shows it: highlighted, inline or side by side, with what is said
// about its lines (findings, fr's notes, answers, comments) right under them and those
// lines marked in the gutter. Plain DOM, no framework.

import { GAP } from './whitespace.mjs';

export const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false && x !== ''));
  return e;
};

/**
 * Highlighted code split into lines: the cockpit's highlighter (atf.render.code) on the
 * whole text (a comment or string over several lines stays right), then each line with
 * the spans open at its start opened again. → [Node] one per line.
 */
export function highlightLines(atf, lines, file) {
  if (!lines.length) return [];
  let code = null;
  try {
    code = atf.render.code(lines.join('\n'), file).querySelector('pre.src code, code');
  } catch {
    code = null;
  }
  if (!code) return lines.map((s) => document.createTextNode(s));
  const out = [];
  let stack = [document.createElement('span')];
  const newline = () => {
    out.push(stack[0]);
    const next = [document.createElement('span')];
    for (const s of stack.slice(1)) {
      const c = s.cloneNode(false);
      next[next.length - 1].append(c);
      next.push(c);
    }
    stack = next;
  };
  const walk = (node) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        n.data.split('\n').forEach((part, i) => {
          if (i) newline();
          if (part) stack[stack.length - 1].append(part);
        });
      } else if (n.nodeType === 1) {
        const c = n.cloneNode(false);
        stack[stack.length - 1].append(c);
        stack.push(c);
        walk(n);
        stack.pop();
      }
    }
  };
  walk(code);
  out.push(stack[0]);
  while (out.length < lines.length) out.push(document.createTextNode(''));
  return out.slice(0, lines.length);
}

/** Each line of a hunk with its highlighted text: [{t, s, old, new, node}]. */
function highlighted(atf, file, hunk) {
  const lines = hunk.lines.map(([t, s, o, n]) => ({ t, s, old: o, new: n }));
  const newSide = lines.filter((l) => l.t !== '-' && l.t !== GAP);
  const oldSide = lines.filter((l) => l.t === '-');
  // the new side as one text; removed lines on their own (with the context around them
  // they would be a text that never existed)
  highlightLines(atf, newSide.map((l) => l.s), file).forEach((node, i) => (newSide[i].node = node));
  highlightLines(atf, oldSide.map((l) => l.s), file).forEach((node, i) => (oldSide[i].node = node));
  return lines;
}

/** fr's coverage dots: a test runs the line; some of its branches not; none. */
const COVER_DOT = { covered: '●', partly: '◐', missed: '○' };

const lineOn = (l, side) => (side === 'old' ? l.old : l.new);

/**
 * A hunk as a table. opts: layout ('unified'|'split'), below(l) → [Node] (what goes under
 * line l: callouts, comments), above(l) → [Node] (what goes over it: a test's intent over
 * its method), marked(l) → class or null (a gutter mark), focus: {side, from, to} (lines to
 * show highlighted).
 */
export function hunkTable(atf, f, hunk, { layout = 'unified', below = () => [], above = () => [], marked = () => null, cover = null, focus = null } = {}) {
  const lines = highlighted(atf, f.file, hunk);
  const split = layout === 'split';
  const cols = split ? 4 : 3;
  // the columns' widths said once: a table of fixed layout takes them from its first row,
  // and that row may be a note across all of them (a test's hint over its first line)
  const col = (c) => el('col', { class: c });
  const table = el(
    'table',
    { class: `fr-diff ${split ? 'fr-split' : 'fr-unified'} ${cover ? 'fr-has-cov' : ''}` },
    el('colgroup', {}, split ? [col('fr-col-num'), col('fr-col-code'), col('fr-col-num fr-col-new'), col('fr-col-code')] : [col('fr-col-num'), col('fr-col-num fr-col-new'), col('fr-col-code')]),
  );
  // the coverage of an added line (cover(l) → {state, title}): a dot right after its number, as fr's
  const dot = (l, side) => {
    if (!cover || side !== 'new') return null;
    const c = l?.t === '+' ? cover(l) : null;
    // (an empty one where none: the numbers stay in one column)
    return c ? el('span', { class: `fr-cov fr-cov-${c.state} fr-l-coverage`, title: c.title }, COVER_DOT[c.state]) : el('span', { class: 'fr-cov' });
  };
  const focused = (l) => focus && (lineOn(l, focus.side) ?? -1) >= focus.from && lineOn(l, focus.side) <= focus.to;
  const cls = (l) => [l.t === '+' ? 'fr-add' : l.t === '-' ? 'fr-del' : 'fr-ctx', focused(l) ? 'fr-focus' : ''].join(' ');
  // a line number: clicking it comments on that line (side and line in its dataset)
  const num = (n, l, side) => el('td', { class: `fr-num ${l ? marked(l) || '' : ''}`, ...(n == null ? {} : { dataset: { side, line: n }, title: 'comment on this line' }) }, n == null ? '' : String(n), n == null ? null : dot(l, side));
  // (a line shown on both sides needs its own copy of the highlighted text)
  const code = (l, copy = false) => el('td', { class: `fr-code ${l ? cls(l) : 'fr-empty'}` }, l ? [el('span', { class: 'fr-sign' }, l.t === ' ' ? ' ' : l.t), l.node ? (copy ? l.node.cloneNode(true) : l.node) : l.s] : '');
  const after = (rows, ls) => {
    for (const l of ls) for (const n of below(l)) table.append(el('tr', { class: 'fr-below' }, el('td', { colspan: cols }, n)));
  };
  const before = (ls) => {
    for (const l of ls) for (const n of above(l)) table.append(el('tr', { class: 'fr-below fr-above' }, el('td', { colspan: cols }, n)));
  };
  // lines left out (whitespace changes hidden): how many
  const gap = (l) => table.append(el('tr', { class: 'fr-gap' }, el('td', { colspan: cols }, `${GAP} ${l.s} lines without other changes`)));
  if (!split) {
    for (const l of lines) {
      if (l.t === GAP) {
        gap(l);
        continue;
      }
      before([l]);
      table.append(el('tr', { dataset: { old: l.old ?? '', new: l.new ?? '' } }, num(l.old, l, 'old'), num(l.new, l, 'new'), code(l)));
      after(table, [l]);
    }
    return table;
  }
  // side by side: a run of removed lines beside the added lines that follow it
  for (let i = 0; i < lines.length; ) {
    const l = lines[i];
    if (l.t === GAP) {
      gap(l);
      i++;
      continue;
    }
    if (l.t === ' ') {
      before([l]);
      table.append(el('tr', { dataset: { old: l.old, new: l.new } }, num(l.old, l, 'old'), code(l, true), num(l.new, l, 'new'), code(l)));
      after(table, [l]);
      i++;
      continue;
    }
    const del = [];
    const add = [];
    while (i < lines.length && lines[i].t === '-') del.push(lines[i++]);
    while (i < lines.length && lines[i].t === '+') add.push(lines[i++]);
    // what goes over or under a line goes at its own row, not the run's (a test's hint over
    // its method in a block of added lines; a finding under a line in the middle of it)
    for (let k = 0; k < Math.max(del.length, add.length); k++) {
      const d = del[k];
      const a = add[k];
      const both = [d, a].filter(Boolean);
      before(both);
      table.append(el('tr', {}, num(d?.old, d, 'old'), code(d), num(a?.new, a, 'new'), code(a)));
      after(table, both);
    }
  }
  return table;
}

/** Lines of code that are not part of the change (a citation of unchanged code), numbered. */
export function codeTable(atf, lines, file, { focus = null } = {}) {
  const nodes = highlightLines(atf, lines.map((l) => l.s), file);
  return el(
    'table',
    { class: 'fr-diff fr-unified fr-cited' },
    el('colgroup', {}, el('col', { class: 'fr-col-num' }), el('col', { class: 'fr-col-code' })),
    lines.map((l, i) => el('tr', {}, el('td', { class: 'fr-num' }, String(l.n)), el('td', { class: `fr-code fr-ctx ${focus && l.n >= focus.from && l.n <= focus.to ? 'fr-focus' : ''}` }, nodes[i]))),
  );
}
