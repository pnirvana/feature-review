// vi keys in the formatted Markdown field (mdedit.mjs). atf-web gives every textarea and
// text input vi keys when its vi mode is on ([web] vi_mode, vi.js); this is the same for a
// contenteditable, with the same engine (atf-web's textfield.mjs) and the same rules: insert
// mode is the browser's, esc → normal mode; there ⏎ sends and esc cancels.
//
// The engine edits plain text. The field as text: a line per block (a paragraph, a list
// item, a code block's lines). What a command changed goes back line by line, in place, so
// the formatting of everything else stays; a line deleted or copied comes back formatted.

/** What turns the lines `a` into `b`, the lines alike at both ends left alone: {at, del, ins}. */
export function lineChange(a, b) {
  let at = 0;
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  let end = 0;
  while (end < a.length - at && end < b.length - at && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return { at, del: a.length - at - end, ins: b.slice(at, b.length - end) };
}

const BLOCK = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|TABLE|THEAD|TBODY|TR|TD|TH|DETAILS|SUMMARY)$/;
const isBlock = (n) => n.nodeType === 1 && BLOCK.test(n.tagName);

/**
 * The field as text: {chars, at, lines}. at[i]: the place before chars[i], at[chars.length]
 * the end; lines: {start, end, el}, el the block the line is in.
 */
function project(rich) {
  const chars = [];
  const at = [];
  const lines = [];
  let line = null;
  let brk = true; // the next character starts a line
  let end = { node: rich, off: 0 };
  const start = (el, here) => {
    if (line) {
      line.end = chars.length;
      at.push(end);
      chars.push('\n');
    }
    line = { start: chars.length, end: chars.length, el };
    lines.push(line);
    end = here;
    brk = false;
  };
  const walk = (node, el) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) {
        const pre = el.tagName === 'PRE';
        // between blocks: the space of the source, not text
        if (!pre && !n.data.trim() && [...node.childNodes].some(isBlock)) continue;
        let off = 0;
        for (const c of n.data) {
          const here = { node: n, off };
          off += c.length;
          if (c === '​') continue;
          // a code block's last line break only makes its last line show
          if (pre && c === '\n' && off === n.data.length && lastIn(el, n)) {
            if (brk) start(el, here);
            continue;
          }
          if (brk) start(el, here);
          if (c === '\n' && pre) {
            end = here;
            start(el, { node: n, off });
          } else {
            at.push(here);
            chars.push(c === ' ' || c === '\n' ? ' ' : c);
            end = { node: n, off };
          }
        }
      } else if (n.nodeName === 'BR') {
        const i = [...node.childNodes].indexOf(n);
        if (brk) start(el, { node, off: i });
        // one at the end of a block only gives it height
        if (n.nextSibling && !isBlock(n.nextSibling)) start(el, { node, off: i + 1 });
      } else if (isBlock(n)) {
        brk = true;
        const had = lines.length;
        walk(n, n);
        if (lines.length === had) start(n, { node: n, off: 0 });
        brk = true;
      } else if (n.nodeType === 1) walk(n, el);
    }
  };
  walk(rich, rich);
  if (!line) start(rich, { node: rich, off: 0 });
  line.end = chars.length;
  at.push(end);
  return { chars, at, lines };
}
/** Is the text node n the last thing in el? */
function lastIn(el, n) {
  for (let x = n; x !== el; x = x.parentNode) if (x.nextSibling) return false;
  return true;
}

const textOf = (p) => p.lines.map((l) => p.chars.slice(l.start, l.end).join(''));
const emptyP = () => {
  const e = document.createElement('p');
  e.append(document.createElement('br'));
  return e;
};

/**
 * vi keys for `rich`. vi: {on(), engine} (null: none); changed(): after an edit (the field's own
 * upkeep). → {redraw()}: the cursor drawn again, after the field replaced nodes itself.
 */
export function viRich({ rich, vi, changed = () => {} }) {
  let f = null; // the engine's field
  let badge = null;
  let undo = []; // {nodes, html, pos}: the field before each change, with its formatting
  let redo = [];
  let began = null; // the field when insert mode began
  let hole = null; // in a bold (code, …) text just emptied: where typing goes on in it
  const kept = new Map(); // a line's text → its content: what comes back when it is put
  const { textField, keyField, fieldMode } = vi.engine;
  const active = () => vi.on();
  const inNormal = () => f !== null && f.vim.mode !== 'insert';

  const snap = (pos = f?.pos ?? 0) => ({ nodes: [...rich.childNodes].map((n) => n.cloneNode(true)), html: rich.innerHTML, pos });
  const pushUndo = (s) => {
    if (s.html === rich.innerHTML) return;
    undo.push(s);
    if (undo.length > 200) undo.shift();
    redo = [];
  };

  // ---- the text's place in the field, and back ----
  const range = (p, a, b = a) => {
    const r = document.createRange();
    r.setStart(p.at[a].node, p.at[a].off);
    if (b > a) {
      // to the end of the last character, not the start of what follows (it may be another block)
      const z = p.at[b - 1];
      if (z.node.nodeType === 3 && z.off < z.node.data.length) r.setEnd(z.node, z.off + String.fromCodePoint(z.node.data.codePointAt(z.off)).length);
      else r.setEnd(p.at[b].node, p.at[b].off);
    }
    return r;
  };
  const caretPos = (p) => {
    const s = getSelection();
    if (!s.rangeCount || !rich.contains(s.anchorNode)) return p.chars.length;
    const c = document.createRange();
    c.setStart(s.getRangeAt(0).startContainer, s.getRangeAt(0).startOffset);
    const q = document.createRange();
    for (let i = 0; i < p.at.length; i++) {
      q.setStart(p.at[i].node, p.at[i].off);
      if (q.compareBoundaryPoints(Range.START_TO_START, c) >= 0) return i;
    }
    return p.chars.length;
  };

  // ---- changing one line of the field ----
  /** A line's text, changed where it differs; typed into the text beside it, as the browser types. */
  function setLine(i, text) {
    let p = project(rich);
    const l = p.lines[i];
    const was = p.chars.slice(l.start, l.end);
    const now = [...text];
    let a = 0;
    while (a < was.length && a < now.length && was[a] === now[a]) a++;
    let z = 0;
    while (z < was.length - a && z < now.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
    let gap = null; // where text was taken out: what replaces it goes there (bold stays bold)
    if (was.length - z > a) {
      const r = range(p, l.start + a, l.start + was.length - z);
      const from = r.startContainer;
      r.deleteContents();
      if (from.nodeType === 3 && from.isConnected && from.data) gap = { node: from, off: r.startOffset };
      const inl = from.nodeType === 3 && from.isConnected && !from.parentNode.textContent && !isBlock(from.parentNode) ? from.parentNode : null;
      if (inl) {
        inl.replaceChildren('\u200b');
        hole = inl.firstChild;
      }
      p = project(rich);
    }
    const ins = now.slice(a, now.length - z).join('');
    const el = p.lines[i]?.el ?? l.el;
    if (ins) {
      const s = p.lines[i].start + a;
      const prev = a > 0 ? range(p, s - 1, s) : null;
      const to = hole?.isConnected ? { node: hole, off: 1 } : gap ? gap : prev ? { node: prev.endContainer, off: prev.endOffset } : p.at[s];
      if (to.node.nodeType === 3) to.node.insertData(to.off, ins);
      else to.node.insertBefore(document.createTextNode(ins), to.node.childNodes[to.off] ?? null);
    }
    showSpaces(i);
    // nothing left in it: what gives an empty block its height, without the bold that was there
    if (el !== rich && el.tagName !== 'PRE' && !hole?.isConnected && !el.textContent && !el.querySelector('br, img, input')) {
      for (const n of [...el.childNodes]) if (!isBlock(n)) n.remove();
      el.prepend(document.createElement('br'));
    }
  }
  /** Spaces a browser would not show (two together, at a line's ends): as ones it does, as when they are typed. */
  function showSpaces(i) {
    const p = project(rich);
    const l = p.lines[i];
    if (!l || l.el.tagName === 'PRE') return;
    for (let k = l.start; k < l.end; k++) {
      const { node, off } = p.at[k];
      if (p.chars[k] === ' ' && node.data[off] !== '\u00a0' && (k === l.start || k === l.end - 1 || p.chars[k - 1] === ' ')) node.replaceData(off, 1, '\u00a0');
    }
  }
  /** Nothing was typed into the emptied bold: it goes. */
  function closeHole() {
    const el = hole?.isConnected && !hole.parentNode.textContent.replace(/\u200b/g, '') ? hole.parentNode : null;
    hole = null;
    if (!el) return;
    const up = el.parentNode;
    el.remove();
    if (isBlock(up) && up !== rich && !up.childNodes.length) up.append(document.createElement('br'));
  }
  function removeLine(i) {
    const p = project(rich);
    const { el, start, end } = p.lines[i];
    const same = (j) => p.lines[j]?.el === el;
    if (same(i - 1) || same(i + 1)) {
      // one of a block's lines: with the line break after it, or before it
      const r = document.createRange();
      const [a, b] = same(i + 1) ? [start, p.lines[i + 1].start] : [p.lines[i - 1].end, end];
      r.setStart(p.at[a].node, p.at[a].off);
      r.setEnd(p.at[b].node, p.at[b].off);
      return r.deleteContents();
    }
    if (/^(TD|TH)$/.test(el.tagName)) return setLine(i, ''); // a table keeps its cells
    if (el === rich) return rich.replaceChildren();
    // a list item's own list stays, one level up
    if (el.tagName === 'LI') for (const sub of el.querySelectorAll(':scope > ul, :scope > ol')) el.before(...sub.children);
    let up = el.parentNode;
    el.remove();
    while (up !== rich && !up.textContent.trim() && !up.querySelector('li, td, th, p, pre, hr, br, img')) {
      const x = up;
      up = up.parentNode;
      x.remove();
    }
  }
  /** A new line before line i (or last), of the kind of line `by` (beside it): an item in a list, a line in code. */
  function insertLine(i, text, by) {
    const p = project(rich);
    const { el } = p.lines[by];
    const after = by < i;
    if (el.tagName === 'PRE') {
      const c = p.at[after ? p.lines[by].end : p.lines[by].start];
      const t = document.createTextNode(after ? `\n${text}` : `${text}\n`);
      const r = document.createRange();
      r.setStart(c.node, c.off);
      r.insertNode(t);
      return;
    }
    const item = el.tagName === 'LI';
    const n = document.createElement(item ? 'li' : 'p');
    const again = kept.get(text);
    if (again) n.append(...again.map((x) => x.cloneNode(true)));
    else n.append(text ? document.createTextNode(text) : document.createElement('br'));
    if (el === rich) return void (after ? rich.append(n) : rich.prepend(n));
    const beside = el.closest('table') ?? el;
    const sub = item && after ? el.querySelector(':scope > ul, :scope > ol') : null;
    if (sub) sub.prepend(n);
    else if (after) beside.after(n);
    else beside.before(n);
  }

  /** What the engine's text has become, into the field. origin: the cursor's line before. */
  function apply(before, origin) {
    const a = textOf(before);
    const b = f.chars.join('').split('\n');
    // what may come back with p: the lines as they are formatted now
    before.lines.forEach((l, i) => {
      if (!a[i] || l.el === rich || l.el.tagName === 'PRE') return;
      const own = [...l.el.childNodes].filter((n) => !isBlock(n));
      if (own.map((n) => n.textContent).join('').replace(/​/g, '').replace(/ /g, ' ') === a[i]) kept.set(a[i], own.map((n) => n.cloneNode(true)));
    });
    let { at, del, ins } = lineChange(a, b);
    // a line like its neighbour (two empty ones): the new one beside the cursor's line
    if (!del && ins.length) while (at > origin + 1 && a[at - 1] === ins.at(-1)) (ins = [a[at - 1], ...ins.slice(0, -1)]), at--;
    const both = Math.min(del, ins.length);
    for (let k = 0; k < both; k++) setLine(at + k, ins[k]);
    for (let k = del - 1; k >= both; k--) removeLine(at + k);
    for (let k = both; k < ins.length; k++) {
      const n = project(rich).lines.length;
      const i = at + k;
      // before the cursor's line (O, P) when that is where it goes; else after the line above
      insertLine(i, ins[k], (k === both && !both && origin === at && i < n) || i === 0 ? i : i - 1);
    }
    if (f.vim.mode !== 'insert') closeHole();
    if (!rich.childNodes.length) rich.append(emptyP());
    changed();
  }

  // ---- showing it ----
  function draw() {
    const p = project(rich);
    if (p.chars.join('') !== f.chars.join('')) f.chars = [...p.chars]; // (the field's own upkeep: a line after a code block)
    f.pos = Math.max(0, Math.min(f.pos, p.chars.length));
    const v = f.vim;
    const s = getSelection();
    let r;
    if (v.mode === 'insert') {
      // at the end of a word: in it (bold goes on), not before what follows
      const prev = f.pos > 0 && p.chars[f.pos - 1] !== '\n' ? range(p, f.pos - 1, f.pos) : null;
      r = range(p, f.pos);
      if (prev) r.setStart(prev.endContainer, prev.endOffset), r.collapse(true);
      if (hole?.isConnected) r.setStart(hole, hole.data.length), r.collapse(true);
    } else if (v.mode === 'normal') r = range(p, f.pos, f.pos < p.chars.length && p.chars[f.pos] !== '\n' ? f.pos + 1 : f.pos);
    else {
      let a = Math.min(v.anchor, f.pos);
      let b = Math.max(v.anchor, f.pos) + 1;
      if (v.mode === 'vline') {
        while (a > 0 && p.chars[a - 1] !== '\n') a--;
        while (b < p.chars.length && p.chars[b - 1] !== '\n') b++;
      }
      r = range(p, a, Math.min(b, p.chars.length));
    }
    s.removeAllRanges();
    s.addRange(r);
    rich.classList.toggle('vi-normal', v.mode === 'normal');
    rich.classList.toggle('vi-visual', v.mode === 'visual' || v.mode === 'vline');
    // the cursor in view, in a field that scrolls
    const c = range(p, f.pos, f.pos < p.chars.length && p.chars[f.pos] !== '\n' ? f.pos + 1 : f.pos).getBoundingClientRect();
    const box = rich.getBoundingClientRect();
    if (c.height && c.bottom > box.bottom) rich.scrollTop += c.bottom - box.bottom + 4;
    else if (c.height && c.top < box.top) rich.scrollTop -= box.top - c.top + 4;
    showMode();
  }
  function showMode() {
    if (!active() || document.activeElement !== rich) return void badge?.remove();
    const text = f ? fieldMode(f) : 'INSERT';
    badge ??= Object.assign(document.createElement('div'), { id: 'vi-mode' }); // (atf-web's own look)
    badge.textContent = `-- ${text} --`;
    badge.dataset.mode = text.split(' ')[0].toLowerCase();
    if (!badge.isConnected) document.body.append(badge);
    const r = rich.getBoundingClientRect();
    badge.style.left = `${Math.max(0, r.right - badge.offsetWidth - 4)}px`;
    badge.style.top = `${Math.max(0, r.bottom - badge.offsetHeight - 2)}px`;
  }
  function toInsert() {
    if (f) (f.vim.mode = 'insert'), (f.vim.buf = []);
    rich.classList.remove('vi-normal', 'vi-visual');
    began = null;
    hole = null;
    showMode();
  }
  function restore(from, to) {
    const s = from.pop();
    if (!s) return;
    to.push(snap());
    rich.replaceChildren(...s.nodes);
    changed();
    const p = project(rich);
    f.chars = [...p.chars];
    f.pos = Math.min(s.pos, p.chars.length);
    if (f.pos > 0 && (f.pos === p.chars.length || p.chars[f.pos] === '\n') && p.chars[f.pos - 1] !== '\n') f.pos--;
  }

  // ---- keys ----
  /** The key as a terminal sends it (the engine's language); null: not for vi (as atf-web's vi.js). */
  function keyOf(e) {
    if (e.metaKey || e.isComposing) return null;
    const named = { Escape: '\x1b', Enter: '\r', Backspace: '\x7f', Delete: '\x1b[3~', ArrowLeft: '\x1b[D', ArrowRight: '\x1b[C', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', Home: '\x1b[H', End: '\x1b[F' }[e.key];
    if (named) return e.ctrlKey || e.altKey ? null : named;
    if (e.ctrlKey && !e.altKey && /^[a-z]$/i.test(e.key)) return String.fromCharCode(e.key.toLowerCase().charCodeAt(0) - 96);
    if (e.ctrlKey) return null;
    return [...e.key].length === 1 ? e.key : null;
  }
  const taken = (e) => (e.preventDefault(), e.stopImmediatePropagation());

  rich.addEventListener(
    'keydown',
    (e) => {
      if (!active() || !e.isTrusted) return; // (not the ⏎ sent below)
      const k = keyOf(e);
      if (!inNormal()) {
        if (k !== '\x1b') return; // insert mode: the browser's
        taken(e);
        const p0 = hole && caretPos(project(rich));
        closeHole();
        const p = project(rich);
        f ??= textField('', { multiline: true, vi: true });
        // what was typed, for `.`: the engine did not see it
        const typed = p.chars.length - f.chars.length;
        const pos = p0 ?? caretPos(p);
        if (f.vim.rec && typed > 0 && pos >= typed) f.vim.rec.push(...p.chars.slice(pos - typed, pos));
        f.chars = [...p.chars];
        f.pos = pos;
        if (began) pushUndo(began);
        began = null;
        keyField(f, '\x1b');
        return draw();
      }
      if (k === null) return; // ⌘ keys, Tab: the browser's and the field's
      const before = project(rich);
      if (before.chars.join('') !== f.chars.join('')) f.chars = [...before.chars]; // (the toolbar, a paste)
      if (f.vim.mode === 'normal' && (k === 'u' || k === '\x12') && f.vim.buf.every((x) => /^\d$/.test(x))) {
        taken(e);
        for (let n = Math.min(Number(f.vim.buf.join('')) || 1, 200); n > 0; n--) k === 'u' ? restore(undo, redo) : restore(redo, undo);
        f.vim.buf = [];
        return draw();
      }
      const text = f.chars.join('');
      const origin = Math.max(0, before.lines.findIndex((l) => f.pos <= l.end));
      const was = snap();
      const res = keyField(f, k);
      if (res === 'cancel') return toInsert(); // the field's own esc follows
      taken(e);
      if (res === 'submit') return void rich.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, ctrlKey: true }));
      if (f.chars.join('') !== text) apply(before, origin);
      if (f.vim.mode === 'insert') began = was; // with what is typed until esc: one step
      else pushUndo(was);
      draw();
    },
    true,
  );
  // typing in normal mode would replace the character under the cursor: not vi's
  rich.addEventListener('beforeinput', (e) => active() && inNormal() && e.inputType !== 'insertFromPaste' && !/^(format|history)/.test(e.inputType) && e.preventDefault());
  rich.addEventListener('beforeinput', () => active() && !inNormal() && !began && (began = snap(caretPos(project(rich)))), true);
  rich.addEventListener('mouseup', () =>
    setTimeout(() => {
      if (!active() || !inNormal() || !getSelection().rangeCount || !getSelection().isCollapsed) return;
      f.vim.mode = 'normal';
      f.vim.buf = [];
      const p = project(rich);
      f.chars = [...p.chars];
      f.pos = caretPos(p);
      if (f.pos > 0 && (f.pos === p.chars.length || p.chars[f.pos] === '\n') && p.chars[f.pos - 1] !== '\n') f.pos--;
      draw();
    }),
  );
  rich.addEventListener('focus', showMode);
  rich.addEventListener('blur', () => {
    badge?.remove();
    setTimeout(() => rich.isConnected && document.activeElement !== rich && f && toInsert());
  });
  return { redraw: () => active() && inNormal() && document.activeElement === rich && draw() };
}

/**
 * atf-web's vi mode: {on(), engine}, or null where this atf-web has none. on() is asked at
 * each key: switched in the settings dialog, it counts at once.
 */
export async function atfVi() {
  try {
    const [vi, engine] = await Promise.all([import('/vi.js'), import('/textfield.mjs')]);
    return typeof vi.viOn === 'function' && typeof engine.keyField === 'function' ? { on: vi.viOn, engine } : null;
  } catch {
    return null;
  }
}
