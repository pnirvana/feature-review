// A Markdown field: formatted as it will read (what you see is what is kept), or its
// Markdown source; either way, its value is Markdown. No library: the browser's editing
// (contenteditable, execCommand), atf's renderer (Markdown → HTML, sanitized) one way and
// toMarkdown (below) the other. Typing Markdown in the formatted view formats it: `# `,
// `- `, `1. `, `> ` and ``` at a line's start, **bold**, *italic* and `code` as you close them.

import { viRich, atfVi } from './virich.mjs';

/** Markdown of the formatted DOM `root` (what the field shows): the text a comment keeps. */
export function toMarkdown(root) {
  return blocks(root).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** A block's text with its line breaks (<br>, and the lines a browser makes divs of), as code keeps it. */
export function textOf(node) {
  let s = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) s += c.data;
    else if (c.nodeName === 'BR') s += '\n';
    else if (c.nodeType === 1) {
      const block = /^(DIV|P|LI|H[1-6]|PRE|BLOCKQUOTE|UL|OL|TR)$/.test(c.tagName);
      if (block && s && !s.endsWith('\n')) s += '\n';
      s += textOf(c);
      if (block && !s.endsWith('\n')) s += '\n';
    }
  }
  return s.replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
}

/**
 * Pasted text that is code, not prose: several lines, most ending as code does or
 * indented, and none of Markdown's block marks (that is Markdown: formatted instead).
 */
export function looksLikeCode(t) {
  const ls = t.split('\n').filter((l) => l.trim());
  if (ls.length < 2 || /^\s{0,3}(```|~~~|#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/m.test(t)) return false;
  return ls.filter((l) => /[;{}()[\],=]\s*$|^(\s{2,}|\t)\S|^\s*(\/\/|#!|@\w)/.test(l)).length / ls.length >= 0.5;
}

const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'DETAILS']);
const isBlock = (n) => n.nodeType === 1 && BLOCK.has(n.tagName);
const clean = (s) => s.replace(/​/g, '').replace(/ /g, ' ');

/** The blocks under a node, as Markdown, one string each. */
function blocks(node) {
  const out = [];
  let lastList = null;
  let alt = false;
  let run = [];
  const flush = () => {
    const t = trimBlock(run.map(inline1).join(''));
    if (t) out.push(t);
    run = [];
  };
  for (const n of node.childNodes) {
    if (!isBlock(n)) {
      // a <br> between inline runs, directly in a block that holds blocks: a paragraph break
      if (n.nodeName === 'BR' && !run.length) continue;
      run.push(n);
      continue;
    }
    flush();
    const t = n.tagName;
    if (t !== 'UL' && t !== 'OL') lastList = null;
    if (t === 'P') out.push(...paragraph(n));
    else if (t === 'DIV' || t === 'DETAILS') out.push(...blocks(n));
    else if (/^H[1-6]$/.test(t)) {
      const s = inline(n).replace(/\\\n/g, ' ').trim();
      if (s) out.push(`${'#'.repeat(+t[1])} ${s}`);
    } else if (t === 'UL' || t === 'OL') {
      // a list right after one of its kind: the other marker, or Markdown makes them one
      alt = lastList === t ? !alt : false;
      out.push(list(n, alt));
    }
    else if (t === 'LI') out.push(list({ tagName: 'UL', children: [n], getAttribute: () => null }));
    else if (t === 'BLOCKQUOTE') {
      const s = blocks(n).join('\n\n');
      if (s) out.push(s.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'));
    } else if (t === 'PRE') out.push(fence(n));
    else if (t === 'HR') out.push('---');
    else if (t === 'TABLE') out.push(table(n));
    if (t === 'UL' || t === 'OL') lastList = t;
  }
  flush();
  return out;
}

/** A block's text without the spaces and line breaks (a <br>: `\\` at a line's end) at its ends. */
const trimBlock = (s) => s.replace(/^(?:\\\n|\s)+/, '').replace(/(?:\\\n|\s)+$/, '');
const paragraph = (p) => (p.querySelector(':scope > ul, :scope > ol, :scope > pre, :scope > blockquote') ? blocks(p) : [trimBlock(inline(p))].filter(Boolean));

function list(n, alt = false) {
  const ordered = n.tagName === 'OL';
  let k = Number(n.getAttribute('start')) || 1;
  const items = [];
  for (const li of n.children) {
    if (li.tagName !== 'LI') continue;
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');
    const task = box ? (box.checked || box.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
    const marker = ordered ? `${k++}${alt ? ')' : '.'} ` : alt ? '* ' : '- ';
    const loose = [...li.children].some((c) => c.tagName === 'P');
    const body = blocks(li).join(loose ? '\n\n' : '\n') || '';
    const pad = ' '.repeat(marker.length);
    items.push(marker + task + body.split('\n').map((l, i) => (i && l ? pad + l : l)).join('\n'));
  }
  return items.join('\n');
}

function fence(pre) {
  const code = pre.querySelector('code') ?? pre;
  const lang = (/language-([\w+#.-]+)/.exec(code.className || '') ?? /language-([\w+#.-]+)/.exec(pre.className || '') ?? [])[1] ?? pre.dataset?.lang ?? '';
  const text = clean(code.innerText ?? code.textContent).replace(/\n+$/, '');
  const ticks = Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1));
  const f = '`'.repeat(ticks);
  return `${f}${lang}\n${text}\n${f}`;
}

function table(t) {
  const rows = [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => inline(c).replace(/\\\n/g, ' ').replace(/\|/g, '\\|').trim()));
  if (!rows.length) return '';
  const w = Math.max(...rows.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`;
  return [line(rows[0]), `|${' --- |'.repeat(w)}`, ...rows.slice(1).map(line)].join('\n');
}

const inline = (n) => [...n.childNodes].map(inline1).join('');

/** Markdown's characters in text, escaped where they would mean something. */
const escText = (s) =>
  clean(s)
    .replace(/\\/g, '\\\\')
    .replace(/([*`[\]~])/g, '\\$1')
    .replace(/(^|[^\w])_|_(?=[^\w]|$)/g, (m) => m.replace('_', '\\_'));

/** Emphasis around text: the markers inside its spaces (`** x**` is not bold). */
const wrap = (s, m) => {
  const [, a, b, z] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  return b ? `${a}${m}${b}${m}${z}` : s;
};

function codeSpan(s) {
  s = clean(s);
  if (!s) return '';
  const ticks = '`'.repeat(Math.max(1, ...[...s.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  const pad = s.startsWith('`') || s.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${s}${pad}${ticks}`;
}

function inline1(n) {
  if (n.nodeType === 3) return escText(n.data.replace(/\n/g, ' '));
  if (n.nodeType !== 1) return '';
  const t = n.tagName;
  if (t === 'BR') return '\\\n';
  if (t === 'CODE') return codeSpan(n.textContent);
  if (t === 'INPUT') return '';
  const s = inline(n);
  if (t === 'STRONG' || t === 'B') return wrap(s, '**');
  if (t === 'EM' || t === 'I') return wrap(s, '*');
  if (t === 'DEL' || t === 'S' || t === 'STRIKE') return wrap(s, '~~');
  if (t === 'A') {
    const href = n.getAttribute('href');
    return href ? `[${s || href}](${href.replace(/[()\s]/g, encodeURIComponent)})` : s;
  }
  return s; // a span, a block where only text goes (a table cell's paragraph)
}

// ---------- the field ----------

/** The languages offered for a code block (any other can be typed: atf highlights what highlight.js knows). */
const LANGS = ['java', 'kotlin', 'groovy', 'scala', 'python', 'javascript', 'typescript', 'json', 'yaml', 'xml', 'html', 'css', 'sql', 'bash', 'shell', 'dockerfile', 'properties', 'ini', 'toml', 'go', 'rust', 'c', 'cpp', 'csharp', 'ruby', 'php', 'diff', 'markdown', 'protobuf', 'graphql', 'plaintext'];

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = MAC ? '⌘' : 'Ctrl+';
const isMod = (e) => (MAC ? e.metaKey : e.ctrlKey);
const MODE_KEY = 'fr-web:editorMode';
const storedMode = () => {
  try {
    return localStorage.getItem(MODE_KEY) === 'source' ? 'source' : 'formatted';
  } catch {
    return 'formatted';
  }
};
const storeMode = (m) => {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {}
};

let viLoaded = null; // atf-web's vi mode and engine, loaded once

/**
 * A Markdown field. render(text) → a DOM node of rendered Markdown (atf.render.markdown);
 * el is the client's element maker. → {box, value(), focus(), onKey(fn)}: box holds a
 * toolbar, the formatted view and the source; value() is Markdown in either.
 */
export function markdownField({ el, render, text = '', placeholder = '' }) {
  let mode = storedMode();
  const rich = el('div', { class: 'fr-md-rich md', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', spellcheck: 'true', 'data-placeholder': placeholder });
  const src = el('textarea', { class: 'fr-ta fr-md-src', rows: 4, placeholder, spellcheck: 'true' });
  const setRich = (md) => {
    rich.replaceChildren(...(md.trim() ? [...render(md).childNodes] : []));
    for (const a of rich.querySelectorAll('a')) a.removeAttribute('target');
    for (const pre of rich.querySelectorAll('pre')) {
      const lang = /language-([\w+#.-]+)/.exec(pre.querySelector('code')?.className ?? '')?.[1];
      if (lang) pre.dataset.lang = lang;
      const code = pre.querySelector(':scope > code');
      if (code) pre.replaceChildren(...code.childNodes, '\n'); // its spans straight in the block, as typed ones are
    }
    roomAfter();
    empty();
  };
  const empty = () => rich.classList.toggle('fr-md-empty', !rich.textContent.replace(/​/g, '').trim() && !rich.querySelector('hr, li, pre, table'));
  const value = () => (mode === 'source' ? src.value : toMarkdown(rich));

  // ---- commands (the toolbar and its keys) ----
  const cmd = (name, arg = null) => (rich.focus(), document.execCommand(name, false, arg), empty(), sync());
  const blockOf = (node) => {
    for (let n = node; n && n !== rich; n = n.parentNode) if (n.nodeType === 1 && /^(P|DIV|H[1-6]|LI|PRE|BLOCKQUOTE)$/.test(n.tagName)) return n;
    return null;
  };
  const caretBlock = () => blockOf(getSelection().anchorNode);
  const place = (node, off) => {
    const r = document.createRange();
    r.setStart(node, Math.min(off, node.nodeType === 3 ? node.data.length : node.childNodes.length));
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  };
  /** fn moves nodes (which loses the caret): the caret back where it was, when its node still is. */
  const keepCaret = (fn) => {
    const { anchorNode: an, anchorOffset: ao } = getSelection();
    const r = fn();
    if (an?.isConnected && rich.contains(an)) place(an, ao);
    return r;
  };
  /** A block text cannot follow by typing (code, a quote, a table, a rule) last: a line after it to type on. */
  const ROOMLESS = /^(PRE|BLOCKQUOTE|TABLE|HR|UL|OL)$/;
  function roomAfter() {
    const last = rich.lastElementChild;
    if (last && /^(PRE|TABLE|HR)$/.test(last.tagName)) {
      const p = document.createElement('p');
      p.append(document.createElement('br'));
      rich.append(p); // (an empty line: not in the Markdown)
    }
  }
  /** An empty line before or after a block (↑ on its first line, ↓ on its last), the caret on it. */
  function lineBeside(b, after) {
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    after ? b.after(p) : b.before(p);
    place(p, 0);
    sync();
  }
  /** ↑ ↓ out of a code block or a table where no text is above or below it. */
  function arrowOut(e) {
    const s = getSelection();
    if (!s.isCollapsed) return;
    const up = e.key === 'ArrowUp';
    const b = at()?.closest('pre, table');
    if (!b || !rich.contains(b)) return;
    const sib = up ? b.previousElementSibling : b.nextElementSibling;
    if (sib && !ROOMLESS.test(sib.tagName)) return; // text there: the browser goes to it
    if (b.tagName === 'PRE') {
      const all = clean(b.textContent).replace(/\n+$/, '');
      const pos = before(b).text.length;
      if (up ? all.slice(0, pos).includes('\n') : all.slice(pos).includes('\n')) return; // not the first, last line
    } else {
      const row = at().closest('tr');
      const rows = b.querySelectorAll('tr');
      if (row !== (up ? rows[0] : rows[rows.length - 1])) return;
    }
    e.preventDefault();
    lineBeside(b, !up);
  }
  /** Text typed straight into the field (no block yet): in a paragraph, the caret kept. */
  function ensureBlocks() {
    if ([...rich.childNodes].every(isBlock)) return;
    keepCaret(ensureBlocks1);
  }
  function ensureBlocks1() {
    let run = [];
    const wrap = () => {
      if (run.some((n) => n.nodeType === 1 || n.data.trim() || n.data.includes('​') || n.data)) {
        const p = document.createElement('p');
        run[0].before(p);
        p.append(...run);
      }
      run = [];
    };
    for (const n of [...rich.childNodes]) {
      if (isBlock(n)) wrap();
      else if (n.nodeName !== 'BR' || run.length) run.push(n);
    }
    wrap();
  }
  /**
   * The caret's block as another kind (P, H1-6, BLOCKQUOTE, PRE, UL, OL), its content kept
   * and the caret where it was: by hand, as the browser's formatBlock nests a list in a
   * paragraph. A list item is left to the browser.
   */
  /** The caret's block; in an empty field (or between blocks) a new paragraph there first. */
  function blockHere() {
    ensureBlocks();
    let b = caretBlock();
    if (b) return b;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    const s = getSelection();
    const r = s.rangeCount && rich.contains(s.anchorNode) ? s.getRangeAt(0) : null;
    if (r && s.anchorNode === rich) r.insertNode(p);
    else rich.append(p);
    place(p, 0);
    return p;
  }
  /** A code block of everything selected (several paragraphs: one line or more each). */
  function preOfSelection() {
    const s = getSelection();
    if (s.isCollapsed || !s.rangeCount) return false;
    const r = s.getRangeAt(0);
    const blocks = [...rich.children].filter((c) => r.intersectsNode(c));
    if (blocks.length < 2) return false;
    const pre = document.createElement('pre');
    pre.textContent = `${blocks.map((b) => textOf(b).replace(/\n+$/, '')).join('\n')}\n`;
    blocks[0].replaceWith(pre);
    for (const b of blocks.slice(1)) b.remove();
    caretAt(pre, pre.textContent.length - 1);
    return true;
  }
  function retag(tag) {
    const b = blockHere();
    if (!b) return;
    if (b.tagName === 'LI') {
      if (tag === 'UL' || tag === 'OL') return cmd(tag === 'UL' ? 'insertUnorderedList' : 'insertOrderedList');
      // out of the list first (the browser's own toggle), then as asked
      cmd(b.parentNode.tagName === 'OL' ? 'insertOrderedList' : 'insertUnorderedList');
      const out = caretBlock();
      if (!out || out.tagName === 'LI') return;
      if (out.tagName === 'DIV')
        keepCaret(() => {
          const p = document.createElement('p');
          out.replaceWith(p);
          p.append(...out.childNodes);
        });
      return tag === 'P' ? empty() : retag(tag);
    }
    const sel = getSelection();
    const [an, ao] = [sel.anchorNode, sel.anchorOffset];
    const offset = before(b).text.length;
    let n;
    let caretIn;
    if (tag === 'PRE') {
      n = document.createElement('pre');
      n.textContent = `${textOf(b).replace(/\n+$/, '')}\n`; // its lines kept (a <br> in it: a new line)
      b.replaceWith(n);
      return place(n.firstChild, offset), empty();
    }
    if (b.tagName === 'PRE') {
      n = document.createElement('p');
      const t = clean(b.textContent).replace(/\n+$/, '');
      if (t) n.textContent = t;
      else n.append(document.createElement('br'));
      b.replaceWith(n);
      return place(n.firstChild?.nodeType === 3 ? n.firstChild : n, Math.min(offset, t.length)), empty();
    }
    const target = b;
    if (tag === 'UL' || tag === 'OL') {
      n = document.createElement(tag);
      caretIn = document.createElement('li');
      caretIn.append(...target.childNodes);
      n.append(caretIn);
    } else if (tag === 'BLOCKQUOTE' && /^H[1-6]$/.test(target.tagName)) {
      // a heading quoted stays a heading
      n = document.createElement('blockquote');
      target.replaceWith(n);
      n.append(target);
      return place(an, ao), empty();
    } else if (tag === 'BLOCKQUOTE') {
      n = document.createElement('blockquote');
      caretIn = document.createElement('p');
      caretIn.append(...target.childNodes);
      n.append(caretIn);
    } else {
      n = caretIn = document.createElement(tag);
      caretIn.append(...target.childNodes);
    }
    if (!caretIn.childNodes.length || !caretIn.textContent) caretIn.replaceChildren(document.createElement('br'));
    target.replaceWith(n);
    if (an === target || !caretIn.contains(an)) place(caretIn, an === target ? ao : 0);
    else place(an, ao);
    empty();
  }
  const heading = (k) => {
    const b = caretBlock();
    retag(!k || b?.tagName === `H${k}` ? 'P' : `H${k}`); // 0: text again
  };
  const quote = () => {
    const q = caretBlock()?.closest('blockquote');
    if (q && rich.contains(q)) {
      // out of the quote again (moving the nodes loses the caret: put it back)
      keepCaret(() => q.replaceWith(...q.childNodes));
      return empty();
    }
    retag('BLOCKQUOTE');
  };
  const codeBlock = () => {
    if (caretBlock()?.tagName !== 'PRE' && preOfSelection()) return roomAfter(), empty(), sync();
    retag(caretBlock()?.tagName === 'PRE' ? 'P' : 'PRE');
    roomAfter();
  };
  const listOf = (tag) => {
    const s = getSelection();
    const b = caretBlock();
    if (b?.tagName === 'LI' || !s.isCollapsed) return cmd(tag === 'UL' ? 'insertUnorderedList' : 'insertOrderedList');
    retag(tag);
  };
  const inlineCode = () => {
    const s = getSelection();
    if (!s.rangeCount || !rich.contains(s.anchorNode) || caretBlock()?.tagName === 'PRE') return; // code already
    const r = s.getRangeAt(0);
    const inCode = (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('code');
    if (inCode && rich.contains(inCode) && !inCode.closest('pre')) {
      const t = document.createTextNode(inCode.textContent.replace(/\u200b/g, ''));
      inCode.replaceWith(t); // off again
      return place(t, t.data.length), empty();
    }
    const code = document.createElement('code');
    code.textContent = r.toString() || '​';
    r.deleteContents();
    r.insertNode(code);
    caretAfter(code, !r.toString());
    empty();
  };
  const link = () => {
    const s = getSelection();
    const a = s.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement).closest('a');
    const href = prompt('Link to (a URL, or #finding:… for a part of the review):', a?.getAttribute('href') ?? '');
    rich.focus();
    if (href == null) return;
    if (!href.trim()) return cmd('unlink');
    if (s.isCollapsed && !a) return cmd('insertHTML', `<a href="${href.replace(/"/g, '&quot;')}">${href.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`)}</a>`);
    cmd('createLink', href.trim());
  };
  /** The caret just after an inserted node (typing goes on outside it). */
  function caretAfter(node, inside = false) {
    const s = getSelection();
    const r = document.createRange();
    if (inside) r.selectNodeContents(node), r.collapse(false);
    else {
      const t = document.createTextNode('​');
      node.after(t);
      r.setStart(t, 1);
      r.collapse(true);
    }
    s.removeAllRanges();
    s.addRange(r);
  }

  // [label, what, key, do it, class, is it on at the caret]
  const at = () => {
    const n = getSelection().anchorNode;
    return n && rich.contains(n) ? (n.nodeType === 1 ? n : n.parentElement) : null;
  };
  const within = (sel) => {
    const e = at()?.closest(sel);
    return Boolean(e && rich.contains(e));
  };
  const state = (c) => {
    try {
      return document.queryCommandState(c); // with no selection: what typing will be (B clicked, then typed)
    } catch {
      return false;
    }
  };
  const inPre = () => within('pre');
  const toolSpecs = [
    ['B', 'bold', `${MOD}B`, () => cmd('bold'), 'fr-md-b', () => !inPre() && state('bold') && !within('h1, h2, h3, h4, h5, h6')],
    ['I', 'italic', `${MOD}I`, () => cmd('italic'), 'fr-md-i', () => !inPre() && state('italic')],
    ['S', 'strikethrough', `${MOD}⇧X`, () => cmd('strikeThrough'), 'fr-md-s', () => !inPre() && state('strikeThrough')],
    ['</>', 'code', `${MOD}E`, inlineCode, '', () => !inPre() && within('code')],
    ['Link', 'a link', `${MOD}K`, link, '', () => within('a')],
    ['H', 'a heading (again: a smaller one, then text)', `${MOD}⌥1–3`, () => {
      const t = caretBlock()?.tagName;
      heading(t === 'H2' ? 3 : t === 'H3' ? 0 : 2);
    }, '', () => within('h1, h2, h3, h4, h5, h6')],
    ['•', 'a list', `${MOD}⇧8`, () => listOf('UL'), '', () => at()?.closest('li')?.parentElement?.tagName === 'UL'],
    ['1.', 'a numbered list', `${MOD}⇧7`, () => listOf('OL'), '', () => at()?.closest('li')?.parentElement?.tagName === 'OL'],
    ['❝', 'a quote', `${MOD}⇧9`, quote, '', () => within('blockquote')],
    ['{ }', 'a code block', `${MOD}⇧E`, codeBlock, '', inPre],
  ];
  const tools = toolSpecs.map(([label, what, key, fn, cls]) => el('button', { type: 'button', class: `fr-md-tool ${cls ?? ''}`, title: `${what} (${key})`, 'aria-pressed': 'false', tabindex: '-1', onmousedown: (e) => e.preventDefault(), onclick: () => (fn(), sync()) }, label));
  /** The toolbar as the caret's place is: what is on lit; the caret's code block marked. */
  let shown = false;
  function sync() {
    // gone from the page (after it was on it): no more listening
    if (!box?.isConnected) return shown && document.removeEventListener('selectionchange', sync);
    shown = true;
    const here = mode !== 'source' && at();
    toolSpecs.forEach(([, , , , , on], i) => {
      const v = Boolean(here && on());
      tools[i].classList.toggle('fr-md-on', v);
      tools[i].setAttribute('aria-pressed', String(v));
    });
    if (document.activeElement === langInput) return; // choosing the language: the block stays the one chosen for
    const pre = here && at().closest('pre');
    for (const p of rich.querySelectorAll('pre.fr-md-here')) if (p !== pre) p.classList.remove('fr-md-here');
    if (pre && rich.contains(pre)) pre.classList.add('fr-md-here');
    langPre = pre && rich.contains(pre) ? pre : null;
    langBox.hidden = !langPre;
    if (langPre) langInput.value = langPre.dataset.lang ?? '';
  }
  document.addEventListener('selectionchange', sync);

  // ---- a code block's language (shown while the caret is in one; its label opens it too) ----
  let langPre = null;
  const listId = `fr-md-langs-${Math.random().toString(36).slice(2, 8)}`;
  const langInput = el('input', { class: 'fr-md-lang-input', list: listId, placeholder: 'none', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'the code block’s language' });
  const langBox = el('label', { class: 'fr-md-lang', hidden: true, title: 'the code block’s language: highlights it (⏎ sets it, esc back to the code)' }, 'language', langInput, el('datalist', { id: listId }, LANGS.map((l) => el('option', { value: l }))));
  /** The language typed, on the block: highlighted with it (none: plain), the caret back in the code. */
  function setLang(back = true) {
    const pre = langPre;
    if (!pre?.isConnected) return;
    const l = langInput.value.trim().toLowerCase().replace(/[^\w+#.-]/g, '');
    if (l) pre.dataset.lang = l;
    else {
      delete pre.dataset.lang;
      pre.textContent = clean(pre.textContent); // its colours gone
    }
    highlight(pre);
    if (back) {
      rich.focus({ preventScroll: true });
      caretAt(pre, Math.max(0, clean(pre.textContent).replace(/\n+$/, '').length));
    }
  }
  langInput.addEventListener('change', () => setLang(false));
  langInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') e.preventDefault(), setLang();
    else if (e.key === 'Escape') {
      e.preventDefault();
      langInput.value = langPre?.dataset.lang ?? '';
      if (langPre) rich.focus({ preventScroll: true }), caretAt(langPre, 0);
    }
  });
  langInput.addEventListener('blur', () => setTimeout(sync, 0));
  // the label in a code block's corner: the language field
  rich.addEventListener('mousedown', (e) => {
    const pre = e.target.closest?.('pre');
    if (!pre || !rich.contains(pre)) return;
    const r = pre.getBoundingClientRect();
    if (e.clientY - r.top > 18 || r.right - e.clientX > 140) return;
    e.preventDefault();
    langPre = pre;
    langBox.hidden = false;
    langInput.value = pre.dataset.lang ?? '';
    langInput.focus();
    langInput.select();
  });
  const toolbar = el('div', { class: 'fr-md-tools' }, ...tools, langBox);
  const toggle = el('button', { type: 'button', class: 'fr-md-mode', tabindex: '-1', onmousedown: (e) => e.preventDefault(), onclick: () => setMode(mode === 'source' ? 'formatted' : 'source', true) });
  const bar = el('div', { class: 'fr-md-bar' }, toolbar, el('span', { class: 'fr-grow' }), toggle);
  const box = el('div', { class: 'fr-md' }, bar, rich, src);

  function setMode(m, focus = false) {
    if (m === mode && rich.isConnected) return;
    const text = value();
    mode = m;
    storeMode(m);
    if (m === 'source') src.value = text;
    else setRich(text);
    apply(focus);
  }
  /** The source as tall as its text, up to half the window (then it scrolls). */
  const fit = () => {
    if (src.hidden) return;
    src.style.height = 'auto';
    src.style.height = `${Math.min(src.scrollHeight + 2, Math.round(innerHeight * 0.5))}px`;
  };
  src.addEventListener('input', fit);
  function apply(focus) {
    rich.hidden = mode === 'source';
    src.hidden = mode !== 'source';
    toolbar.classList.toggle('fr-md-off', mode === 'source');
    toggle.replaceChildren(mode === 'source' ? 'Formatted' : 'Markdown', el('kbd', { class: 'fr-key' }, `${MOD}/`));
    toggle.title = mode === 'source' ? 'show it formatted, as it will read' : 'edit the Markdown source';
    requestAnimationFrame(fit);
    if (box) sync();
    if (focus) setTimeout(() => focusEnd(), 0);
  }
  function focusEnd() {
    if (mode === 'source') return src.focus();
    rich.focus();
    const r = document.createRange();
    r.selectNodeContents(rich);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }

  // ---- Markdown as you type, in the formatted view ----
  /** The text of the caret's block before the caret. */
  const before = (b) => {
    const s = getSelection();
    const r = document.createRange();
    r.selectNodeContents(b);
    r.setEnd(s.anchorNode, s.anchorOffset);
    return { text: clean(r.toString()), range: r };
  };
  function blockShortcut(e) {
    const s = getSelection();
    if (!s.isCollapsed) return false;
    ensureBlocks();
    const b = caretBlock();
    if (!b || b.tagName === 'PRE' || b.tagName === 'LI') return false;
    const { text, range } = before(b);
    const kinds = [
      [/^(#{1,6})$/, (m) => `H${m[1].length}`],
      [/^[-*+]$/, () => 'UL'],
      [/^1[.)]$/, () => 'OL'],
      [/^>$/, () => 'BLOCKQUOTE'],
    ];
    for (const [re, tag] of kinds) {
      const m = re.exec(text);
      if (!m) continue;
      e.preventDefault();
      range.deleteContents();
      place(b, 0);
      retag(tag(m));
      return true;
    }
    return false;
  }
  /** Enter: in code a new line (on an empty last line: out of it); ``` a code block; an empty line ends a quote. */
  function enterKey(e) {
    ensureBlocks();
    const b = caretBlock();
    if (!b) return false;
    if (b.tagName === 'PRE') {
      e.preventDefault();
      flatten(b);
      const s = getSelection();
      if (!s.isCollapsed) s.getRangeAt(0).deleteContents();
      const all = clean(b.textContent);
      const pos = before(b).text.length;
      const head = all.slice(0, pos);
      const tail = all.slice(pos);
      if ((head === '' || head.endsWith('\n')) && !tail.replace(/\n/g, '') && head.replace(/\n/g, '')) {
        b.textContent = `${head.replace(/\n+$/, '')}\n`;
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        b.after(p);
        place(p, 0);
        highlight(b);
      } else {
        let t = `${head}\n${tail}`;
        if (!t.endsWith('\n')) t += '\n';
        if (pos + 1 === t.length) t += '\n'; // the line typed on needs a line after it to show
        b.textContent = t;
        place(b.firstChild, pos + 1);
        highlight(b);
      }
      return true;
    }
    const { text } = before(b);
    const m = /^```\s*([\w+#.-]*)$/.exec(text);
    if (m && clean(b.textContent) === text && b.tagName !== 'LI') {
      e.preventDefault();
      b.textContent = '';
      place(b, 0);
      retag('PRE');
      const pre = caretBlock();
      if (pre?.tagName === 'PRE') {
        pre.textContent = '\n';
        if (m[1]) pre.dataset.lang = m[1];
        place(pre.firstChild, 0);
        roomAfter();
      }
      return true;
    }
    const q = b.parentNode;
    if (b.tagName === 'P' && q?.tagName === 'BLOCKQUOTE' && !clean(b.textContent).trim() && b === q.lastElementChild) {
      e.preventDefault();
      q.after(b);
      if (!q.childNodes.length) q.remove();
      place(b, 0);
      return true;
    }
    return false;
  }
  /** **bold**, *italic*, `code`, ~~struck~~ when their closing mark is typed. */
  function inlineShortcut() {
    const s = getSelection();
    const t = s.anchorNode;
    if (!s.isCollapsed || t?.nodeType !== 3 || t.parentElement.closest('code, pre')) return;
    const upto = t.data.slice(0, s.anchorOffset);
    const kinds = [
      [/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'strong'],
      [/__([^_\s](?:[^_]*[^_\s])?)__$/, 'strong'],
      [/(?:^|[^*])\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'em'],
      [/(?:^|[^\w_])_([^_\s](?:[^_]*[^_\s])?)_$/, 'em'],
      [/~~([^~\s](?:[^~]*[^~\s])?)~~$/, 'del'],
      [/`([^`]+)`$/, 'code'],
      [/\[([^\]]+)\]\(([^()\s]+)\)$/, 'a'],
    ];
    for (const [re, tag] of kinds) {
      const m = re.exec(upto);
      if (!m) continue;
      const whole = m[0].slice(m[0].indexOf(m[0].match(/[*_~`[]/)[0]));
      const start = s.anchorOffset - whole.length;
      const r = document.createRange();
      r.setStart(t, start);
      r.setEnd(t, s.anchorOffset);
      r.deleteContents();
      const n = document.createElement(tag);
      n.textContent = m[1];
      if (tag === 'a') n.setAttribute('href', m[2]);
      r.insertNode(n);
      caretAfter(n);
      return;
    }
  }
  /** Pasted text is Markdown: formatted as it reads. */
  rich.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text/plain');
    if (t == null) return;
    e.preventDefault();
    const pre = caretBlock()?.tagName === 'PRE' ? caretBlock() : null;
    if (pre) {
      // into code: the text as it is, its lines kept (the browser's own insert makes <br>s of them)
      const r = getSelection().getRangeAt(0);
      r.deleteContents();
      const tn = document.createTextNode(t.replace(/\r\n?/g, '\n'));
      r.insertNode(tn);
      place(tn, tn.data.length);
      return highlight(pre);
    }
    if (looksLikeCode(t)) {
      // code pasted into text: a code block of it, its lines as they were
      const b = blockHere();
      const code = document.createElement('pre');
      code.textContent = `${t.replace(/\r\n?/g, '\n').replace(/\n+$/, '')}\n`;
      if (!textOf(b).trim()) b.replaceWith(code);
      else b.after(code);
      caretAt(code, code.textContent.length - 1);
      roomAfter();
      return empty(), sync();
    }
    const inCode = getSelection().anchorNode?.parentElement?.closest('code');
    if (inCode || !/[*_`#>\[\]\n~|-]/.test(t)) return document.execCommand('insertText', false, t);
    const node = render(t);
    const only = node.children.length === 1 && node.firstElementChild.tagName === 'P' ? node.firstElementChild : node;
    for (const a of only.querySelectorAll('a')) a.removeAttribute('target');
    document.execCommand('insertHTML', false, only.innerHTML);
    empty();
  });
  // ---- code highlighted as it is written ----
  /** A code block as text only: a <br> or a line the browser made a div of, a line break (the caret kept). */
  function flatten(pre) {
    if (!pre.querySelector('br, div, p')) return;
    keepCaret(() => {
      for (const br of pre.querySelectorAll('br')) br.replaceWith('\n');
      for (const d of pre.querySelectorAll('div, p')) {
        if (d.previousSibling && !/\n$/.test(d.previousSibling.textContent)) d.before('\n');
        d.replaceWith(...d.childNodes);
      }
    });
  }
  /** The caret's offset in the text of `node` (null: not in it). */
  const caretIn = (node) => {
    const s = getSelection();
    return s.rangeCount && node.contains(s.anchorNode) ? before(node).text.length : null;
  };
  /** The caret at an offset in the text of `node`. */
  function caretAt(node, off) {
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let t; (t = walk.nextNode()); last = t) {
      if (off <= t.data.length) return place(t, off);
      off -= t.data.length;
    }
    if (last) place(last, last.data.length);
  }
  /**
   * A code block with a language, highlighted: atf's renderer does it (the block as a
   * Markdown fence; its highlighted, sanitized spans taken), the caret kept where it was.
   */
  function highlight(pre) {
    flatten(pre);
    const lang = pre.dataset.lang;
    if (!lang || !pre.isConnected) return;
    const all = clean(pre.textContent);
    const text = all.replace(/\n+$/, '');
    const off = caretIn(pre);
    // the empty lines at the end the caret is on or above stay (Enter at the end, then highlighting)
    const keep = off != null ? Math.max(0, Math.min(off, all.length) - text.length) : 0;
    const ticks = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    const code = render(`${ticks}${lang}\n${text}\n${ticks}`).querySelector('pre code');
    if (!code || !code.querySelector('span')) return; // a language atf does not highlight
    const last = code.lastChild;
    if (last?.nodeType === 3) last.data = last.data.replace(/\n+$/, '');
    pre.replaceChildren(...code.childNodes, `${'\n'.repeat(keep)}\n`); // (a line after the last: the last one shows)
    if (off != null) caretAt(pre, off);
  }
  let hlTimer = 0;
  /** Highlighting again a moment after typing stops (not on every key: a long block, a composed character). */
  const highlightSoon = (pre) => {
    clearTimeout(hlTimer);
    hlTimer = setTimeout(() => (highlight(pre), viKeys?.redraw()), 250);
  };
  rich.addEventListener('keyup', () => sync()); // ⌘B and the like change what typing will be, not the selection
  rich.addEventListener('input', (e) => {
    queueMicrotask(sync);
    ensureBlocks();
    roomAfter();
    if (e.inputType === 'insertText' && /[*_`~)]/.test(e.data ?? '')) inlineShortcut();
    const pre = at()?.closest('pre');
    if (pre && rich.contains(pre) && !e.isComposing) highlightSoon(pre);
    empty();
  });
  rich.addEventListener('click', (e) => {
    if (e.target.closest('a')) e.preventDefault(); // a link here is text being written, not a way out
  });

  // ---- keys ----
  box.addEventListener('keydown', (e) => {
    if (isMod(e) && !e.altKey && e.key === '/') return e.preventDefault(), setMode(mode === 'source' ? 'formatted' : 'source', true);
    if (mode === 'source' || !rich.contains(e.target)) return;
    const k = e.key.toLowerCase();
    if (isMod(e) && !e.shiftKey && !e.altKey && k === 'e') return e.preventDefault(), inlineCode();
    if (isMod(e) && !e.shiftKey && !e.altKey && k === 'k') return e.preventDefault(), link();
    if (isMod(e) && e.shiftKey && k === 'x') return e.preventDefault(), cmd('strikeThrough');
    if (isMod(e) && e.shiftKey && (e.code === 'Digit8' || e.code === 'Digit7' || e.code === 'Digit9')) return e.preventDefault(), e.code === 'Digit8' ? listOf('UL') : e.code === 'Digit7' ? listOf('OL') : quote();
    if (isMod(e) && e.altKey && /^Digit[0-3]$/.test(e.code)) return e.preventDefault(), heading(+e.code.slice(5) || 0);
    // (not ⌥⌘C: Chrome's inspector)
    if (isMod(e) && e.shiftKey && !e.altKey && e.code === 'KeyE') return e.preventDefault(), codeBlock();
    if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) return void blockShortcut(e);
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return void enterKey(e);
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return void arrowOut(e);
    if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey && caretBlock()?.tagName === 'LI') return e.preventDefault(), cmd(e.shiftKey ? 'outdent' : 'indent');
  });

  // vi keys in the formatted view, when atf-web's vi mode is on (the source has them from atf-web)
  let viKeys = null;
  viLoaded ??= atfVi();
  viLoaded.then((vi) => {
    if (!vi) return;
    viKeys = viRich({ rich, vi, changed: () => {
      ensureBlocks();
      roomAfter();
      empty();
      const pre = at()?.closest('pre');
      if (pre && rich.contains(pre)) highlightSoon(pre);
    } });
    if (document.activeElement === rich) rich.dispatchEvent(new Event('focus'));
  });

  document.execCommand('defaultParagraphSeparator', false, 'p');
  if (mode === 'source') src.value = text;
  else setRich(text);
  apply(false);
  return { box, value, focus: focusEnd, setMode, get mode() { return mode; } };
}
