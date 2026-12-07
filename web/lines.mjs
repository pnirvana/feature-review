// The reading cursor's lines: the detail pane as the rows a terminal would show (fr's cursor
// is a row). A line of code (a row of a diff) is one line; text is each visual line, as the
// browser wraps it, so a line of a paragraph depends on the pane's width, as a row in fr
// depends on the terminal's.

/** What is not read, so no line of its own: controls, editors, the peek, the cursor itself. */
const SKIP = 'button, .fr-open, .fr-fb, .fr-editor, .fr-ask-field, .fr-peek, .fr-cur-line, [hidden], [aria-hidden="true"]';

/** In a row of code (a diff's, a cited range's), not in a note shown under one (tr.fr-below). */
const inCode = (e) => {
  const tr = e?.closest('table.fr-diff tr');
  return Boolean(tr && !tr.classList.contains('fr-below'));
};

/**
 * The lines in `root` (a scrolling element), top to bottom, in its content's coordinates:
 * [{top, bottom, row?: the <tr> of a diff, nodes?: [text node]}].
 */
export function linesOf(root) {
  const box = root.getBoundingClientRect();
  const off = root.scrollTop - box.top;
  const out = [];
  for (const tr of root.querySelectorAll('table.fr-diff tr')) {
    if (tr.closest(SKIP) || !inCode(tr) || tr.classList.contains('fr-gap')) continue;
    const r = tr.getBoundingClientRect();
    if (r.height) out.push({ top: r.top + off, bottom: r.bottom + off, row: tr });
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => (!t.data.trim() || !t.parentElement || t.parentElement.closest(SKIP) || inCode(t.parentElement) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const range = document.createRange();
  const frags = [];
  for (let t; (t = walk.nextNode()); ) {
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) if (r.width && r.height) frags.push({ top: r.top + off, bottom: r.bottom + off, node: t });
  }
  frags.sort((a, b) => a.top - b.top);
  // the pieces on one visual line (inline code, a link, a badge beside text): one line
  let line = null;
  for (const f of frags) {
    const mid = (f.top + f.bottom) / 2;
    if (line && mid >= line.top && mid <= line.bottom) {
      line.top = Math.min(line.top, f.top);
      line.bottom = Math.max(line.bottom, f.bottom);
      if (!line.nodes.includes(f.node)) line.nodes.push(f.node);
    } else out.push((line = { top: f.top, bottom: f.bottom, nodes: [f.node] }));
  }
  return out.sort((a, b) => a.top - b.top);
}

/** The text on a line (whitespace collapsed), as fr keeps the text a question was asked on (q.prose). */
export function lineText(root, line) {
  if (line.row) return line.row.innerText.replace(/\s+/g, ' ').trim();
  const box = root.getBoundingClientRect();
  const off = root.scrollTop - box.top;
  const range = document.createRange();
  let s = '';
  // in reading order (the pieces were gathered by height: inline code sits a little higher)
  const nodes = [...line.nodes].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  for (const t of nodes) {
    for (let i = 0; i < t.data.length; i++) {
      range.setStart(t, i);
      range.setEnd(t, i + 1);
      const r = range.getClientRects()[0];
      const mid = r ? (r.top + r.bottom) / 2 + off : NaN;
      // (a space at a line's end has no box of its own: it goes with the text before it)
      if (r ? mid >= line.top && mid <= line.bottom : s) s += t.data[i];
    }
    s += ' ';
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** The element a line starts in. */
export const lineElement = (line) => line.row ?? line.nodes[0].parentElement;

/** Text compared as fr compares it: whitespace collapsed, without a list's bullet or number. */
export const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/^([•◦▪‣*-]|\d+[.)])\s+/, '');

/**
 * Where a test's method starts in a hunk, found by the test's name (for a test the agent
 * cited by its hunk, not by its method's lines). lines: the hunk's [[t, s, old, new]];
 * side: the side to look on. → the line number (the first of the annotations right over
 * the method: @Test, @DisplayName) or null.
 *
 * The name as written in the code: quoted (Spock `def 'books a refund'()`, JUnit's
 * @DisplayName, Kotest, Jest, Go's t.Run), or as an identifier (`booksARefundOncePerKey`,
 * `test_books_a_refund_once_per_key`), or the name is the method's own (`refundTwice`,
 * `RefundServiceTest#refundTwice()`).
 */
export function methodLine(lines, name, side = 'new') {
  const n = String(name ?? '').trim();
  if (!n) return null;
  const on = (l) => (side === 'old' ? l[2] : l[3]);
  const shown = lines.filter((l) => l[0] !== (side === 'old' ? '+' : '-') && on(l) != null);
  const words = n.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return null;
  const squash = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const prose = squash(n);
  // the method's own name, when the test is named by it (Class#method(), Class.method)
  const ident = /^[\w$.#]+(\(\))?$/.test(n) ? n.replace(/\(\)$/, '').split(/[.#]/).pop() : null;
  const quoted = (s) => [...s.matchAll(/(["'`])((?:(?!\1).)+)\1/g)].map((m) => squash(m[2]));
  const idents = (s) => (s.match(/[A-Za-z_$][\w$]*/g) ?? []).map((w) => squash(w.replace(/^test_?/i, '')));
  const hit = (s) => {
    // (a declaration, not a call on something: `service.refund(` is not the method)
    if (ident && new RegExp(`(?<![.\\w$])${ident.replace(/\$/g, '\\$')}\\s*\\(`).test(s)) return true;
    if (words.length < 2 && !ident) return quoted(s).includes(prose);
    return quoted(s).includes(prose) || (words.length >= 2 && idents(s).includes(prose));
  };
  const i = shown.findIndex((l) => hit(l[1]));
  if (i < 0) return null;
  // up over the annotations right above it (@Test, @DisplayName(...), @ParameterizedTest)
  let k = i;
  while (k > 0 && /^\s*@\w/.test(shown[k - 1][1])) k--;
  return on(shown[k]);
}
