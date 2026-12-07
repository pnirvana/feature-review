// Whitespace in a diff: which changes are only that, and a hunk's lines without them (W).
// Used by the terminal viewer, fr's signals and the page, so it imports nothing.
//
// Hiding a real change would be worse than showing one that is none, so what may carry
// meaning counts as a change: spaces inside a string, words joined or split, indentation
// where it is syntax, and, outside the languages below, a space beside punctuation
// (`a:b` is not `a: b` in YAML, `a=b` not `a = b` in a shell script).

/** Files where indentation is meaning (Python, YAML, Makefiles): a change of it is not whitespace only. */
const INDENT_MATTERS = /\.(py|ya?ml|mk|haml|pug|slim|coffee|nim)$|(^|\/)(Makefile|GNUmakefile)$/i;
/** Languages where spaces beside punctuation mean nothing: `foo( a ){` is `foo(a) {`. */
const FREE_FORM = /\.(java|kts?|groovy|scala|[cm]?[jt]s|[jt]sx|json|go|rs|c|h|cc|cpp|hpp|cs|swift|php)$/i;
const WORD = /[\p{L}\p{N}_$]/u;
const OPERATOR = /[-+*/%=<>!&|^~?:.]/;

/** A text with the whitespace that means nothing taken out; what is inside quotes stays as it is. */
function squeeze(text, file) {
  const s = text.trim();
  const free = FREE_FORM.test(file);
  let out = '';
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < s.length) out += s[++i];
      else if (c === quote) quote = null;
    } else if (/\s/.test(c)) {
      while (/\s/.test(s[i + 1] ?? '')) i++;
      const a = out.at(-1) ?? '';
      const b = s[i + 1] ?? '';
      if (!free || (WORD.test(a) && WORD.test(b)) || (OPERATOR.test(a) && OPERATOR.test(b))) out += ' ';
    } else {
      if (c === '"' || c === "'" || c === '`') quote = c;
      out += c;
    }
  }
  return out;
}

/** What a line says, whatever its whitespace and its line ending: equal for two lines that differ only in those. */
export function lineKey(s, file) {
  if (!s.trim()) return '';
  const key = squeeze(s, file);
  return INDENT_MATTERS.test(file) ? `${s.match(/^\s*/)[0].replace(/\t/g, '    ').length}:${key}` : key;
}

/** Do a hunk's removed and added lines differ only in whitespace? (blank lines ignored; re-wrapped counts) */
export function whitespaceOnly(lines, file) {
  const side = (x) => lines.filter(([t, s]) => t === x && s.trim()).map(([, s]) => s);
  if (!lines.some(([t]) => t !== ' ')) return false;
  const del = side('-');
  const add = side('+');
  const keys = (xs) => xs.map((s) => lineKey(s, file)).join('\n');
  if (del.length === add.length && keys(del) === keys(add)) return true;
  if (INDENT_MATTERS.test(file)) return false;
  // the same words in the same order, the lines broken elsewhere
  const whole = (xs) => squeeze(xs.map((s) => s.trim()).join(' '), file);
  return whole(del) === whole(add);
}

const MAX_TABLE = 1_000_000; // cells: larger blocks are cut at lines that occur once

/** The pairs [i, j] of equal keys in a and b, both in order, as many as can be (nearly, in large blocks). */
function align(a, b) {
  const out = [];
  const step = (a0, a1, b0, b1) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) out.push([a0++, b0++]);
    const tail = [];
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) tail.push([--a1, --b1]);
    const n = a1 - a0;
    const m = b1 - b0;
    if (n && m && n * m <= MAX_TABLE) {
      const w = m + 1;
      const t = new Uint32Array((n + 1) * w); // the longest common sequence from i, j on
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i * w + j] = a[a0 + i] === b[b0 + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
      for (let i = 0, j = 0; i < n && j < m; ) {
        if (a[a0 + i] === b[b0 + j]) out.push([a0 + i++, b0 + j++]);
        else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++;
        else j++;
      }
    } else if (n && m) {
      // the lines that occur once on each side, the longest run of them in order
      const once = (xs, from, to) => {
        const at = new Map();
        for (let i = from; i < to; i++) at.set(xs[i], at.has(xs[i]) ? -1 : i);
        return at;
      };
      const inB = once(b, b0, b1);
      const both = [...once(a, a0, a1)].filter(([k, i]) => i >= 0 && (inB.get(k) ?? -1) >= 0).map(([k, i]) => ({ i, j: inB.get(k), prev: null }));
      const ends = [];
      for (const x of both) {
        let lo = 0;
        let hi = ends.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (ends[mid].j < x.j) lo = mid + 1;
          else hi = mid;
        }
        x.prev = ends[lo - 1] ?? null;
        ends[lo] = x;
      }
      const anchors = [];
      for (let x = ends.at(-1); x; x = x.prev) anchors.unshift(x);
      if (anchors.length) {
        let [pa, pb] = [a0, b0];
        for (const { i, j } of anchors) {
          step(pa, i, pb, j);
          out.push([i, j]);
          [pa, pb] = [i + 1, j + 1];
        }
        step(pa, a1, pb, b1);
      }
    }
    out.push(...tail.reverse());
  };
  step(0, a.length, 0, b.length);
  return out;
}

/**
 * A hunk's lines ([t, s, old, new]) with the changes that are only whitespace or line
 * endings shown as unchanged lines (the new text, both numbers).
 * → {lines, hidden: how many lines, endings: 'CRLF → LF' | 'LF → CRLF' | null (all that was
 * hidden), none: nothing else changes in it}; lines itself when there is nothing to hide.
 */
export function withoutWhitespace(lines, file) {
  const out = [];
  let hidden = 0;
  const ends = new Set();
  for (let i = 0; i < lines.length; ) {
    if (lines[i][0] === ' ') {
      out.push(lines[i++]);
      continue;
    }
    const del = [];
    const add = [];
    for (; i < lines.length && lines[i][0] !== ' '; i++) (lines[i][0] === '-' ? del : add).push(lines[i]);
    let [d, a] = [0, 0];
    for (const [x, y] of align(del.map((l) => lineKey(l[1], file)), add.map((l) => lineKey(l[1], file)))) {
      out.push(...del.slice(d, x), ...add.slice(a, y), [' ', add[y][1], del[x][2], add[y][3]]);
      [d, a] = [x + 1, y + 1];
      hidden++;
      const [was, is] = [del[x][1], add[y][1]];
      ends.add(was === `${is}\r` ? 'CRLF → LF' : is === `${was}\r` ? 'LF → CRLF' : '');
    }
    out.push(...del.slice(d), ...add.slice(a));
  }
  return { lines: hidden ? out : lines, hidden, endings: ends.size === 1 ? [...ends][0] || null : null, none: whitespaceOnly(lines, file) };
}

/** A gap in a hunk's lines: ['⋯', how many lines are left out, null, null]. */
export const GAP = '⋯';

/**
 * The lines near a change (3 either side, as git's) or that keep(line) asks for; the others
 * as gaps. A file whose line endings all changed is one hunk: without this, all of it shows.
 */
export function nearChanges(lines, keep = () => false, around = 3) {
  const show = new Array(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (l[0] !== ' ' || keep(l)) show.fill(true, Math.max(0, i - around), i + around + 1);
  });
  const out = [];
  for (let i = 0; i < lines.length; ) {
    if (show[i]) {
      out.push(lines[i++]);
      continue;
    }
    const from = i;
    while (i < lines.length && !show[i]) i++;
    // (a gap of one line would take as much room as the line)
    if (i - from === 1) out.push(lines[from]);
    else out.push([GAP, i - from, null, null]);
  }
  return out;
}

/** What was hidden, in words: "12 lines: whitespace only", "340 lines: CRLF → LF only". */
export const hiddenText = ({ hidden, endings }) => `${hidden} line${hidden === 1 ? '' : 's'} changed only in ${endings ? `line endings (${endings})` : 'whitespace'}`;
