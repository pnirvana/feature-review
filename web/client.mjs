// The feature-review workspace of atf-web (docs/web.md): a plan's review as an explorer
// (the groups, findings, design, names, … as a list) beside the selected item's detail,
// or the whole review as one document. The data is fr's own (web/server.mjs →
// src/model.mjs); the same files as the terminal viewer, so the two agree.
import { el, hunkTable, codeTable } from './diff.mjs';
import { withoutWhitespace, nearChanges, hiddenText } from './whitespace.mjs';
import { linesOf, lineText, lineElement, norm, methodLine } from './lines.mjs';
import { markdownField } from './mdedit.mjs';
import { lastText } from './lasttext.mjs';
import { withFigureSettings } from './figures.mjs';

const NAME = 'feature-review';
const css = () => {
  if (!document.getElementById('ws-fr-css')) document.head.append(Object.assign(document.createElement('link'), { id: 'ws-fr-css', rel: 'stylesheet', href: `/ws/${NAME}/fr.css` }));
};
const store = {
  get: (k, d) => {
    try {
      const v = localStorage.getItem(`fr-web:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(`fr-web:${k}`, JSON.stringify(v));
    } catch {}
  },
};

const SEVERITY = { high: 0, medium: 1, low: 2 };
const RISK = { high: 'fr-b-high', medium: 'fr-b-medium', low: 'fr-b-low', broken: 'fr-b-high', unclear: 'fr-b-medium', ok: 'fr-b-low', no: 'fr-b-high', yes: 'fr-b-low' };
const human = (k) => String(k ?? '').replace(/[-_]/g, ' ');
/** How sure the agent is of a finding, when not the usual (likely): src/annotations.mjs confidenceTag. */
/** Which of the two passes found a finding (the prep agent's merge of the independent hunt, SKILL.md step 8). */
const HUNT = { added: 'found by the hunt', both: 'found twice' };
const HUNT_TIP = { added: 'only the independent hunt found it; the prep agent checked it and added it', both: 'the prep agent and the independent hunt both found it, each on its own' };
const confidenceTag = (f) => (f?.confidence === 'confirmed' || f?.confidence === 'unsure' ? f.confidence : '');
const badge = (text, cls = '') => el('span', { class: `fr-badge ${cls}` }, String(text).toUpperCase().replace(/[-_]/g, ' '));
const plainMd = (s) =>
  String(s ?? '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
/** The entries to check besides the findings: their list, their name, whether one is flagged, its text (src/state.mjs ITEMS, toCheck, itemText). */
const ITEM = {
  finding: { list: 'findings', name: 'finding', open: () => true, text: (x) => x.note },
  ghost: { list: 'ghosts', name: 'caller', open: (x) => x.status !== 'ok', text: (x) => x.why },
  contract: { list: 'contracts', name: 'contract', open: (x) => x.compatible !== 'yes', text: (x) => x.name },
  test: { list: 'tests', name: 'test', open: (x) => Array.isArray(x.flags) && x.flags.length > 0, text: (x) => x.name },
  name: { list: 'names', name: 'name', open: (x) => Boolean(x.flag) && x.flag !== 'ok', text: (x) => x.name },
  analysis: { name: 'analysis' },
};
const DISMISS = { wontfix: 'won’t fix', irrelevant: 'not relevant' };
// how a thread stands against GitLab (src/threads.mjs syncStateOf): shown when the review syncs; posted says nothing
const whenText = (t) => {
  const d = t ? new Date(t) : null;
  return d && !isNaN(d) ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};
const SYNC_BADGE = { unposted: 'not on GitLab yet', changed: 'changed since posted', pending: 'to send to GitLab' };
const likeText = (d) => `like one you dismissed · ${DISMISS[d.how] ?? d.how}${d.reason ? `: ${d.reason}` : ''}`;
const firstLine = (s, n = 90) => {
  const t = plainMd(s);
  const cut = t.search(/(?<=[.!?])\s/);
  const one = cut > 0 && cut < n ? t.slice(0, cut) : t;
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const list = (a, k) => (Array.isArray(a?.[k]) ? a[k] : []);
// the kinds of file, in the order the Files list shows them
const FILE_KINDS = [
  { id: 'code', title: 'Code' },
  { id: 'test', title: 'Tests' },
  { id: 'resource', title: 'Resources' },
  { id: 'other', title: 'Other' },
];
const CODE_EXT = /\.(java|kt|kts|groovy|scala|py|js|mjs|cjs|ts|tsx|jsx|go|rs|rb|cs|c|cc|cpp|h|hpp|swift|php|sh|bash|ps1|lua|clj|ex|exs|erl|hs|ml|sql)$/i;
const RESOURCE_EXT = /\.(ya?ml|json|xml|properties|toml|ini|conf|cfg|env|tf|tfvars|hcl|proto|avsc|graphql|gql|csv|j2|tpl|gotmpl)$/i;
/** code | test | resource | other, from the path alone. */
function fileKind(file) {
  const p = `/${file}`;
  const name = p.split('/').pop();
  if (/\/(src\/test|src\/it|src\/integrationTest|tests?|__tests__|spec|specs)\//i.test(p) || /(Test|Tests|IT|Spec|Specs)\.[A-Za-z]+$/.test(name) || /(^test_.*\.py|_test\.(go|py)|\.(test|spec)\.[cm]?[jt]sx?)$/.test(name)) return 'test';
  if (/\/src\/main\/resources\//.test(p) || /\/(helm|charts|k8s|kubernetes|deploy|ansible|config|conf)\//i.test(p) || /^(Dockerfile|Jenkinsfile|Makefile)/.test(name) || RESOURCE_EXT.test(name)) return 'resource';
  if (CODE_EXT.test(name)) return 'code';
  return 'other';
}
const HUNK_ID = /(?<![\w/.:-])([A-Za-z0-9][\w.-]*):H(\d+)(?![\w-])/g;

export default function mount(host, atf) {
  css();
  // ---------- state ----------
  let plans = []; // open plans: {key, id, title, root, project, reviews: [the server's (GET reviews)]}
  let choices = []; // what the picker offers: {id, key, root, title, dir, r} (dir null: the plan has no review)
  let plansKnown = false; // which plans have a review: not known until the first answer (till then: looking)
  let cur = null; // the review shown: {id, key, root, title, review: its folder (null: none), how}
  let data = null; // {model} | {none, dir} | {error}
  let stamp = null;
  let loading = false;
  let sel = 'overview';
  let whole = false;
  const compared = new Map(); // hunk key → that hunk compared with an earlier round (d): {n, lines…} | {n, none} | {n, error}
  // on a resolution's page a hunk is compared with the round the resolution looks back at,
  // unless the reader picks another there (chosen: hunk key → round, null: the base)
  const sinceRound = new Map(); // 'n hunk key' (or lines of a file) → the comparison, or its promise
  const chosen = new Map();
  let sinceOn = false; // only what changed since the last round ended open (D), the rest folded
  let layout = store.get('layout', 'unified');
  const lastSel = store.get('sel', {});
  // where each review was left (by its project): the entry, the whole review or not, the
  // scroll and the cursor; and the plan last shown. Back after a reload of the page.
  const pos = store.get('pos', {});
  let restoring = true; // until a review's position is back: the scrolls meanwhile are ours
  let saveTimer = 0;
  function savePos() {
    if (restoring || !cur || !data?.model) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      pos[cur.id] = { sel, whole, top: Math.round(detail.scrollTop), y: cursorY == null ? null : Math.round(cursorY) };
      store.set('pos', pos);
      store.set('plan', cur.key);
      store.set('review', cur.id);
    }, 250);
  }

  // ---------- frame ----------
  // the review picker: the open plans as a tree, each with its reviews (a popup of ours)
  const pickerLabel = el('span', { class: 'fr-picker-label' });
  const pickerBox = el(
    'button',
    {
      class: 'fr-picker',
      type: 'button',
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      onclick: () => (rpop ? closePicker() : openPicker()),
      onkeydown: (e) => (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openPicker()),
    },
    pickerLabel,
    el('span', { class: 'fr-caret', 'aria-hidden': 'true' }, '▼'),
  );
  const KIND = { project: 'plan', task: 'task', artifact: 'recorded', folder: 'folder', added: 'added' };
  const KIND_TIP = {
    project: 'the plan’s project folder',
    task: 'the directory of one of the plan’s tasks',
    artifact: 'recorded by one of the plan’s tasks (atf artifact)',
    folder: 'a folder of the project no task claims',
    added: 'added by you',
  };
  /** The plan shown, and which of its reviews (when it has several, or the review is not its folder's). */
  function syncPicker() {
    const c = choices.find((x) => x.id === cur?.id);
    const several = (plans.find((p) => p.key === c?.key)?.reviews.length ?? 0) > 1;
    pickerLabel.replaceChildren(
      ...(c
        ? [el('span', { class: 'fr-picker-plan' }, c.title), ...(c.r && (several || c.r.where) ? [el('span', { class: 'fr-picker-sep', 'aria-hidden': 'true' }, '›'), el('span', { class: 'fr-picker-rev' }, whereText(c.r))] : [])]
        : [plansKnown ? (plans.length ? 'choose a review' : 'no open plan') : 'looking for reviews…']),
    );
    pickerBox.title = c?.dir ? `${c.title}\n${c.dir}${c.r?.how === 'added' ? `\n\n${ADDED_TIP}` : ''}\n\nThe review shown: click for the plans and their reviews` : 'The plans and their reviews';
  }
  let rpop = null; // the picker's popup while open: {box, tab, body, rows: [{el, run}], i, filter?, fs?}
  let pickTab = store.get('pickTab', 'plans'); // its tab: 'plans' | 'folder' (kept)
  function openPicker(tab = pickTab) {
    if (rpop) return showTab(tab);
    const tabs = el('div', { class: 'fr-rp-tabs', role: 'tablist' });
    const body = el('div', { class: 'fr-rp-body' });
    const box = el('div', { class: 'fr-rp', role: 'dialog', 'aria-label': 'Choose a review' }, tabs, body);
    rpop = { box, tabs, body, tab: null, rows: [], i: 0 };
    box.addEventListener('keydown', pickerKey);
    const b = pickerBox.getBoundingClientRect();
    const r = root.getBoundingClientRect();
    box.style.left = `${Math.max(8, b.left - r.left)}px`;
    box.style.top = `${b.bottom - r.top + 4}px`;
    box.style.width = `${Math.min(680, r.width - Math.max(8, b.left - r.left) - 12)}px`;
    // as tall as the page has room for under the bar (the terminal panel may take the rest)
    box.style.height = `${Math.max(220, Math.min(540, r.bottom - b.bottom - 12))}px`;
    root.append(box);
    pickerBox.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', outsidePicker, true);
    showTab(tab);
  }
  /** One of the popup's two tabs: the plans and their reviews, or another folder (a folder tree of the home folder). */
  function showTab(tab) {
    if (!rpop) return;
    rpop.tab = pickTab = tab === 'folder' ? 'folder' : 'plans';
    store.set('pickTab', pickTab);
    const btn = (t, label, tip) => el('button', { class: 'fr-rp-tab', type: 'button', role: 'tab', 'aria-selected': String(rpop.tab === t), title: tip, onclick: () => showTab(t) }, label);
    rpop.tabs.replaceChildren(
      btn('plans', 'Plans', 'the open plans and their reviews'),
      btn('folder', 'Another folder', 'a review elsewhere in your home folder, or one no task recorded: added to the plan’s list'),
      el('span', { class: 'fr-rp-keys' }, '↑↓ ⏎ · ⌥←→ tabs · esc'),
    );
    rpop.rows = [];
    rpop.i = 0;
    if (rpop.tab === 'plans') {
      const filter = el('input', { class: 'fr-rp-filter', type: 'search', placeholder: 'Filter: plan, folder, task', 'data-vi': 'off', spellcheck: 'false', 'aria-label': 'Filter the reviews' });
      const list = el('div', { class: 'fr-rp-list', role: 'listbox', 'aria-label': 'The plans and their reviews' });
      rpop.filter = filter;
      rpop.list = list;
      filter.addEventListener('input', () => fillPicker());
      rpop.body.replaceChildren(el('div', { class: 'fr-rp-head' }, filter), list);
      fillPicker();
      filter.focus();
      inView(rpop.rows[rpop.i]?.el);
    } else folderTab();
  }
  function closePicker(refocus = false) {
    if (!rpop) return;
    rpop.box.remove();
    rpop = null;
    pickerBox.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', outsidePicker, true);
    if (refocus) pickerBox.focus();
  }
  const outsidePicker = (e) => rpop && !rpop.box.contains(e.target) && !pickerBox.contains(e.target) && closePicker();
  function pickerKey(e) {
    if (!rpop) return;
    const find = rpop.fs?.find;
    // the folder tab's find: esc clears it first
    if (e.key === 'Escape' && e.target === find && find.value) return (e.preventDefault(), e.stopPropagation(), (find.value = ''), (rpop.fs.q = ''), drawTree(), rpop.fs.tree.focus());
    if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), closePicker(true));
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return (e.preventDefault(), showTab(e.key === 'ArrowLeft' ? 'plans' : 'folder'));
    if (e.target.closest?.('.fr-rp-typed')) return; // (typing a path: its own keys)
    if (e.target === find && ['ArrowLeft', 'ArrowRight', 'Backspace', 'Home', 'End'].includes(e.key)) return; // (its own text)
    // typing in the tree: into the find, as atf-web's Files does
    if (find && e.target === rpop.fs.tree && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) return (e.preventDefault(), find.focus(), (find.value += e.key), find.dispatchEvent(new Event('input')));
    const n = rpop.rows.length;
    const move = (d) => (e.preventDefault(), n && ((rpop.i = (rpop.i + d + n) % n), hilite(true)));
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'Enter') (e.preventDefault(), rpop.rows[rpop.i]?.run());
    else if (rpop.tab === 'folder' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) (e.preventDefault(), rpop.rows[rpop.i]?.[e.key === 'ArrowRight' ? 'open' : 'close']?.());
    else if (rpop.tab === 'folder' && e.key === 'Backspace') (e.preventDefault(), rpop.fs && rpop.fs.dir !== rpop.fs.home && browse(parentOf(rpop.fs.dir)));
  }
  function hilite(scroll = false) {
    rpop.rows.forEach((r, i) => r.el.classList.toggle('fr-rp-active', i === rpop.i));
    if (scroll) inView(rpop.rows[rpop.i]?.el);
  }
  /** A row of the popup scrolled into its list's view: only the list scrolls (scrollIntoView moved the page too). */
  function inView(row) {
    const list = row?.closest('.fr-rp-list, .fr-rp-tree');
    if (!list) return;
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + row.offsetHeight - list.clientHeight;
  }
  /** The tree: each plan (its project folder dimmed), its reviews under it; the filter's words all in a row. */
  function fillPicker() {
    if (rpop?.tab !== 'plans') return;
    const words = rpop.filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (t) => words.every((w) => t.toLowerCase().includes(w));
    rpop.rows = [];
    const out = [];
    for (const p of plans) {
      const head = `${p.title} ${p.project?.dir ?? ''}`;
      const mine = choices.filter((c) => c.key === p.key && match(`${head} ${c.r ? `${whereText(c.r)} ${aboutText(c.r)} ${KIND[c.r.how]} ${c.dir}` : ''}`));
      if (!mine.length) continue;
      const n = p.reviews.length;
      out.push(
        el(
          'div',
          { class: 'fr-rp-plan', title: p.project?.dir ?? '' },
          el('span', { class: 'fr-rp-plan-title' }, p.title),
          el('span', { class: 'fr-rp-plan-dir' }, tail(p.project?.dir ?? '')),
          n ? el('span', { class: 'fr-rp-count' }, `${n} review${n === 1 ? '' : 's'}`) : null,
        ),
      );
      const group = el('div', { class: 'fr-rp-group', role: 'group', 'aria-label': p.title });
      for (const c of mine) {
        if (!c.dir) {
          group.append(el('div', { class: 'fr-rp-none' }, 'no review yet: ', el('code', {}, 'fr hunks <dir>'), ', or the prep agent'));
          continue;
        }
        const on = c.id === cur?.id;
        const row = el(
          'div',
          { class: `fr-rp-row${on ? ' fr-on' : ''}`, role: 'option', 'aria-selected': String(on), title: `${c.dir}\n${KIND_TIP[c.r.how]}${c.r.how === 'added' ? `\n\n${ADDED_TIP}` : ''}` },
          el('span', { class: `fr-rp-kind fr-rp-k-${c.r.how}` }, KIND[c.r.how]),
          el('span', { class: 'fr-rp-main' }, el('span', { class: `fr-rp-where${c.r.where === '' ? ' fr-rp-plain' : ''}` }, whereText(c.r)), aboutText(c.r) ? el('span', { class: 'fr-rp-about' }, aboutText(c.r)) : null),
          el('span', { class: 'fr-rp-date' }, day(c.r.at)),
          c.r.how === 'added' ? el('button', { class: 'fr-rp-x', type: 'button', title: 'Remove from the list (the folder stays as it is)', 'aria-label': 'Remove from the list', onclick: (e) => (e.stopPropagation(), unadd(c)) }, '×') : null,
        );
        addRow(row, () => pickReview(c));
        group.append(row);
      }
      out.push(group);
    }
    if (!out.length) out.push(el('div', { class: 'fr-rp-empty' }, words.length ? 'nothing matches' : 'no open plan'));
    const other = el(
      'div',
      { class: 'fr-rp-row fr-rp-add', role: 'option', title: 'The Another folder tab (⌥→)' },
      el('span', { class: 'fr-rp-kind fr-rp-k-plus' }, '+'),
      el('span', { class: 'fr-rp-main' }, el('span', { class: 'fr-rp-where' }, 'Another folder…'), el('span', { class: 'fr-rp-about' }, 'a review elsewhere, or one no task recorded')),
    );
    addRow(other, () => showTab('folder'));
    rpop.list.replaceChildren(...out, plans.length ? el('div', { class: 'fr-rp-foot' }, other) : null);
    const at = rpop.rows.findIndex((r) => r.el.classList.contains('fr-on'));
    rpop.i = words.length || at < 0 ? 0 : at;
    hilite();
  }
  /** A row the keys reach: Enter runs it; (folder tab) → / ← unfold and fold it. */
  function addRow(row, run, more = {}) {
    const i = rpop.rows.length;
    row.addEventListener('click', run);
    row.addEventListener('mousemove', () => rpop && rpop.i !== i && ((rpop.i = i), hilite()));
    rpop.rows.push({ el: row, run, ...more });
  }
  function pickReview(c) {
    closePicker(true);
    if (c.id !== cur?.id) choose(c.id);
  }

  // ---------- the picker's other tab: a folder tree of the home folder, as atf-web's Files browses ----------
  const parentOf = (d) => d.replace(/\/[^/]+\/?$/, '') || '/';
  /** The folder tab: where it was left (else the plan shown's project's parent, else home). */
  function folderTab() {
    const plan = plans.find((p) => p.key === cur?.key) ?? plans[0] ?? null;
    const start = store.get('pickFolder', null) ?? (plan?.project?.dir ? parentOf(plan.project.dir) : '~');
    rpop.fs = { dir: null, home: null, open: new Set(), kids: new Map(), hidden: Boolean(store.get('pickHidden', false)), plan };
    const crumb = el('div', { class: 'fr-rp-crumb' });
    const tree = el('div', { class: 'fr-rp-tree', role: 'tree', tabindex: '0', 'aria-label': 'Folders' });
    const dotBtn = el('button', { class: 'fr-rp-dot', type: 'button', 'aria-pressed': String(rpop.fs.hidden), title: 'show hidden folders (names starting with a dot)', onclick: () => ((rpop.fs.hidden = !rpop.fs.hidden), store.set('pickHidden', rpop.fs.hidden), dotBtn.setAttribute('aria-pressed', String(rpop.fs.hidden)), drawTree(), tree.focus()) }, '.hidden');
    const foot = el('div', { class: 'fr-rp-ffoot' });
    // find a folder below the one shown (its name, letters in order; "a/b": across the path), as Files finds
    const find = el('input', { class: 'fr-rp-filter fr-rp-find', type: 'search', placeholder: 'find a folder below…  (↓↑ ⏎ · a/b: across the path)', 'data-vi': 'off', spellcheck: 'false', 'aria-label': 'Find a folder' });
    find.addEventListener('input', () => ((rpop.fs.q = find.value), drawTree()));
    Object.assign(rpop.fs, { crumb, tree, foot, find, q: '' });
    rpop.body.replaceChildren(el('div', { class: 'fr-rp-head fr-rp-fhead' }, el('div', { class: 'fr-rp-crumbrow' }, crumb, dotBtn), find), tree, foot);
    browse(start).then(() => tree.focus());
  }
  /** Shows a folder (its subfolders as a tree): it must be in the home folder. */
  async function browse(dir) {
    const fs = rpop?.fs;
    if (!fs) return;
    let r;
    try {
      r = await atf.fetch(`folders?path=${encodeURIComponent(dir)}`);
    } catch (e) {
      if (fs.dir) return atf.toast(`${dir}: ${e.message}`, true);
      try {
        r = await atf.fetch('folders?path=~'); // (where it was left is gone: home)
      } catch (e2) {
        fs.tree.replaceChildren(el('div', { class: 'fr-rp-empty' }, e2.message));
        return;
      }
    }
    if (rpop?.fs !== fs) return;
    Object.assign(fs, { dir: r.dir, home: r.home, here: r, open: new Set(), kids: new Map([[r.dir, r]]), q: '' });
    fs.find.value = '';
    store.set('pickFolder', r.dir);
    drawCrumb();
    drawTree();
  }
  /** The path: each part a way up (from ~); ✎ to type one (⏎ goes, esc back). */
  function drawCrumb() {
    const fs = rpop.fs;
    const rel = fs.dir === fs.home ? [] : fs.dir.slice(fs.home.length + 1).split('/');
    const typeIt = () => {
      const f = el('input', { class: 'fr-rp-filter fr-rp-typed', value: fs.dir.replace(fs.home, '~'), spellcheck: 'false', 'data-vi': 'off', 'aria-label': 'A folder' });
      f.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') (e.preventDefault(), browse(f.value));
        else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), drawCrumb(), fs.tree.focus());
      });
      fs.crumb.replaceChildren(f);
      f.focus();
      f.select();
    };
    fs.crumb.replaceChildren(
      rel.length ? el('a', { title: fs.home, onclick: () => browse(fs.home) }, '~') : el('b', {}, '~'),
      ...rel.flatMap((x, i) => [el('span', { class: 'fr-rp-sep' }, '/'), i === rel.length - 1 ? el('b', {}, x) : el('a', { title: `${fs.home}/${rel.slice(0, i + 1).join('/')}`, onclick: () => browse(`${fs.home}/${rel.slice(0, i + 1).join('/')}`) }, x)]),
      el('button', { class: 'fr-rp-edit', type: 'button', title: 'type a folder (⏎ goes, esc back)', onclick: typeIt }, '✎'),
    );
  }
  /** The tree under the folder shown: folders unfold in place; one with a review is marked, and opens. */
  function drawTree() {
    const fs = rpop.fs;
    if (fs.q.trim()) return drawFound();
    const keep = rpop.rows[rpop.i]?.path ?? null;
    rpop.rows = [];
    const out = [];
    if (fs.here?.review != null) out.push(folderRow(fs.dir, fs.dir.split('/').pop(), fs.here.review, 0, 0, true));
    const walk = (dir, depth) => {
      const ls = fs.kids.get(dir);
      if (!ls) return;
      for (const e of ls.entries) {
        if (!fs.hidden && e.name.startsWith('.')) continue;
        const p = `${dir}/${e.name}`;
        out.push(folderRow(p, e.name, e.review, e.inside, depth));
        if (fs.open.has(p)) walk(p, depth + 1);
      }
      if (ls.more) out.push(el('div', { class: 'fr-rp-none', style: `padding-left:${28 + depth * 16}px` }, 'more folders than shown: type the path (✎)'));
    };
    walk(fs.dir, 0);
    if (!out.length) out.push(el('div', { class: 'fr-rp-empty' }, 'no folders here'));
    fs.tree.replaceChildren(...out);
    const at = rpop.rows.findIndex((r) => r.path === keep);
    rpop.i = at >= 0 ? at : 0;
    hilite(true);
    drawFoot();
  }
  function folderRow(p, name, review, inside, depth, self = false) {
    const fs = rpop.fs;
    const isReview = review != null;
    const open = fs.open.has(p);
    const row = el(
      'div',
      { class: `fr-rp-frow${isReview ? ' fr-rp-isrev' : ''}`, role: 'treeitem', 'aria-expanded': isReview || self ? null : String(open), style: `padding-left:${8 + depth * 16}px`, title: p },
      el('span', { class: 'fr-rp-tw', 'aria-hidden': 'true' }, isReview || self ? '' : open ? '▾' : '▸'),
      // (the symbol font atf-web's terminals and Files use: a folder, open or closed)
      el('span', { class: `fr-rp-ic${isReview ? ' fr-rp-ic-rev' : ''}`, 'aria-hidden': 'true' }, open ? '\ue5fe' : '\ue5ff'),
      el('span', { class: 'fr-rp-nm' }, self ? `${name}  (this folder)` : name),
      isReview ? el('span', { class: 'fr-rp-kind fr-rp-k-review' }, 'review') : inside ? el('span', { class: 'fr-rp-inside' }, `${inside} review${inside === 1 ? '' : 's'} inside`) : null,
      isReview ? el('span', { class: 'fr-rp-date' }, day(review)) : null,
      isReview ? el('button', { class: 'btn fr-rp-open', type: 'button', onclick: (e) => (e.stopPropagation(), addFolder(p)) }, 'Open') : null,
    );
    const toggle = async (on = !fs.open.has(p)) => {
      if (isReview || self) return;
      if (on && !fs.kids.has(p))
        try {
          fs.kids.set(p, await atf.fetch(`folders?path=${encodeURIComponent(p)}`));
        } catch (e) {
          return atf.toast(e.message, true);
        }
      if (on) fs.open.add(p);
      else for (const x of [...fs.open]) if (x === p || x.startsWith(`${p}/`)) fs.open.delete(x);
      drawTree();
    };
    const run = isReview ? () => addFolder(p) : () => toggle();
    addRow(row, run, {
      path: p,
      open: () => (isReview ? null : fs.open.has(p) ? browse(p) : toggle(true)),
      close: () => (fs.open.has(p) ? toggle(false) : depth > 0 ? ((rpop.i = Math.max(0, rpop.rows.findIndex((r) => r.path === parentOf(p)))), hilite(true)) : fs.dir !== fs.home && browse(parentOf(fs.dir))),
    });
    row.addEventListener('dblclick', () => !isReview && !self && browse(p));
    row.addEventListener('mousemove', drawFoot);
    return row;
  }
  /**
   * The find: every folder below the one shown (GET folders-all, once per folder), the best
   * matches as a tree of their own (their folders above them, unfolded), the matched letters
   * marked; a review marked as in the tree.
   */
  async function drawFound() {
    const fs = rpop.fs;
    const q = fs.q.trim().replace(/\/+$/, '');
    const key = `${fs.dir}\0${fs.hidden}`;
    if (fs.allKey !== key) {
      fs.tree.replaceChildren(el('div', { class: 'fr-rp-empty' }, 'finding…'));
      rpop.rows = [];
      let all;
      try {
        all = await atf.fetch(`folders-all?path=${encodeURIComponent(fs.dir)}${fs.hidden ? '&hidden=1' : ''}`);
      } catch (e) {
        fs.tree.replaceChildren(el('div', { class: 'fr-rp-empty' }, e.message));
        return;
      }
      if (rpop?.fs !== fs) return;
      Object.assign(fs, { all, allKey: key, revs: new Set(all.reviews) });
      if (fs.q.trim().replace(/\/+$/, '') !== q) return drawTree();
    }
    if (fs.q.trim().replace(/\/+$/, '') !== q) return;
    const nodes = new Map(); // relative path → {path, name, hit, hl: matched letters of its name}
    // (a review first on a near tie: they are what is looked for here)
    const rank = (x) => x.m.score + (fs.revs.has(x.p) ? 3 : 0);
    const found = fs.all.folders.map((p) => ({ p, m: fuzzy(p, q) })).filter((x) => x.m).sort((a, b) => rank(b) - rank(a)).slice(0, 300);
    for (const { p, m } of found) {
      const parts = p.split('/');
      let off = 0;
      parts.forEach((name, i) => {
        const at = parts.slice(0, i + 1).join('/');
        if (!nodes.has(at)) nodes.set(at, { path: at, name, hl: new Set() });
        if (i === parts.length - 1) nodes.get(at).hit = true;
        for (const j of m.pos) if (j >= off && j < off + name.length) nodes.get(at).hl.add(j - off);
        off += name.length + 1;
      });
    }
    rpop.rows = [];
    const out = [];
    const walk = (dir, depth) => {
      for (const n of [...nodes.values()].filter((x) => (x.path.includes('/') ? x.path.slice(0, x.path.lastIndexOf('/')) : '') === dir).sort((a, b) => a.name.localeCompare(b.name))) {
        out.push(foundRow(n, depth));
        walk(n.path, depth + 1);
      }
    };
    walk('', 0);
    if (!out.length) out.push(el('div', { class: 'fr-rp-empty' }, `no folder below matches${fs.all.more ? ' (more folders than were searched: go nearer, or type the path)' : ''}`));
    else if (fs.all.more) out.push(el('div', { class: 'fr-rp-none' }, 'more folders than were searched: go nearer (a folder above), or type the path (✎)'));
    fs.tree.replaceChildren(...out);
    // the cursor on the best match (the tree is in name order)
    const best = found[0] ? `${fs.dir}/${found[0].p}` : null;
    rpop.i = Math.max(0, rpop.rows.findIndex((r) => r.path === best));
    hilite(true);
    drawFoot();
  }
  /** A folder the find found (or one above it): a review opens, a folder is gone into. */
  function foundRow(n, depth) {
    const fs = rpop.fs;
    const abs = `${fs.dir}/${n.path}`;
    const isReview = fs.revs.has(n.path);
    const name = [...n.name].map((ch, i) => (n.hl.has(i) ? el('mark', { class: 'fr-rp-hl' }, ch) : ch));
    const row = el(
      'div',
      { class: `fr-rp-frow${isReview ? ' fr-rp-isrev' : ''}${n.hit ? '' : ' fr-rp-above'}`, role: 'treeitem', style: `padding-left:${8 + depth * 16}px`, title: abs },
      el('span', { class: 'fr-rp-tw', 'aria-hidden': 'true' }),
      el('span', { class: `fr-rp-ic${isReview ? ' fr-rp-ic-rev' : ''}`, 'aria-hidden': 'true' }, isReview ? '\ue5ff' : '\ue5fe'),
      el('span', { class: 'fr-rp-nm' }, name),
      isReview ? el('span', { class: 'fr-rp-kind fr-rp-k-review' }, 'review') : null,
      isReview ? el('button', { class: 'btn fr-rp-open', type: 'button', onclick: (e) => (e.stopPropagation(), addFolder(abs)) }, 'Open') : null,
    );
    addRow(row, isReview ? () => addFolder(abs) : () => browse(abs), { path: abs, hit: n.hit });
    row.addEventListener('mousemove', drawFoot);
    return row;
  }
  /**
   * A fuzzy match of q in a path (as atf-web's Files): its letters in order, in the last
   * folder's name (a q with "/": across the path) → {score, pos}, or null.
   */
  function fuzzy(p, q) {
    const l = p.toLowerCase();
    const chars = [...q.toLowerCase()].filter((c) => c !== ' ');
    if (!chars.length) return null;
    const name = l.lastIndexOf('/') + 1;
    let i = q.includes('/') ? 0 : name;
    const pos = [];
    for (const ch of chars) {
      const j = l.indexOf(ch, i);
      if (j < 0) return null;
      pos.push(j);
      i = j + 1;
    }
    let sc = 0;
    pos.forEach((j, k) => (sc += (k && j === pos[k - 1] + 1 ? 3 : 1) + (j >= name ? 2 : 0) + (j === 0 || '/._-'.includes(l[j - 1]) ? 2 : 0)));
    return { score: sc - l.length / 200, pos };
  }
  /** Below the tree: what Enter does with the row at the cursor, and which plan a review is added to. */
  function drawFoot() {
    const fs = rpop?.fs;
    if (!fs) return;
    const r = rpop.rows[rpop.i];
    const plan = fs.plan;
    const isReview = r?.el.classList.contains('fr-rp-isrev');
    fs.foot.replaceChildren(
      el('span', { class: 'fr-rp-hint' }, fs.q.trim() ? (isReview ? '⏎ opens it · esc: the tree again' : '⏎ goes into it · esc: the tree again') : isReview ? '⏎ opens it · ← up · type: find' : '⏎ → unfold · → again: go in · ← fold, up · type: find'),
      el('span', { class: 'fr-grow' }),
      plan ? el('span', { class: 'fr-rp-hint' }, 'added to ', el('b', {}, plan.title)) : el('span', { class: 'fr-rp-hint' }, 'no open plan to add it to'),
    );
  }
  /** A folder with a review, added to the plan's list (the plan shown's, else the first) and opened. */
  async function addFolder(dir) {
    const p = rpop?.fs?.plan ?? plans.find((x) => x.key === cur?.key) ?? plans[0] ?? null;
    if (!p) return atf.toast('no open plan to add a review to', true);
    try {
      const r = await atf.fetch('review-add', { root: p.root, dir });
      closePicker(true);
      remember(p.key, r.review.dir);
      await refreshPlans();
      await choose(choiceId(p.key, r.review.dir));
      atf.toast(`added to ${p.title}’s reviews`);
    } catch (e) {
      atf.toast(e.message, true);
    }
  }
  /** A folder's last two parts (the whole: its tooltip). */
  const tail = (d) => {
    const parts = d.split('/').filter(Boolean);
    return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : d;
  };
  const ADDED_TIP = 'Added by you: the plan’s coordinator does not know this review. To make it the plan’s, a task records it: atf artifact <task> <dir>/.feature-review/annotations.json';
  const choiceId = (key, dir) => `${key}\u0000${dir ?? ''}`;
  const day = (t) => (t ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
  /** Where a review is, as the picker shows it: in the project, its path there; outside it, its last two folders (the whole: the tooltip). */
  function whereText(r) {
    const parts = r.where.split('/');
    return r.where === '' ? 'the plan’s folder' : (r.where.startsWith('/') || r.where.startsWith('~/')) && parts.length > 3 ? `${parts[0] || ''}/…/${parts.slice(-2).join('/')}` : r.where;
  }
  /** What a review is about: its task (and, in a team's plan, who holds it). */
  const aboutText = (r) => (r.task ? `${r.task.id} ${r.task.title}${r.task.holder ? ` · ${String(r.task.holder).split('@')[0]}` : ''}` : '');
  /** A folder added by hand, taken off the list (c: its choice). */
  async function unadd(c) {
    if (c?.r?.how !== 'added') return;
    try {
      await atf.fetch('review-remove', { root: c.root, dir: c.dir });
      const by = store.get('reviewOf', {});
      if (by[c.key] === c.dir) delete by[c.key];
      store.set('reviewOf', by);
      if (cur?.id === c.id) (store.set('review', null), (cur = null));
      await refreshPlans();
      if (rpop) fillPicker();
      atf.toast('taken off the list (the folder is as it was)');
    } catch (e) {
      atf.toast(e.message, true);
    }
  }
  /** The review last shown of a plan (by its key): shown again when the plan is. */
  function remember(key, dir) {
    const by = store.get('reviewOf', {});
    by[key] = dir;
    store.set('reviewOf', by);
  }
  const qs = () => `root=${encodeURIComponent(cur.root)}${cur.review ? `&review=${encodeURIComponent(cur.review)}` : ''}`;
  const title = el('span', { class: 'fr-title' });
  const status = el('span', { class: 'fr-status meta' });
  const roundChip = el('span', { class: 'fr-round', hidden: true });
  /** Which round of review this is: 1 until fr round ends one; the last one ended, in its tooltip. */
  function syncRound(m) {
    const rs = m?.state.rounds ?? [];
    const last = rs.at(-1);
    roundChip.hidden = !m;
    roundChip.textContent = `Round ${rs.length + 1}`;
    roundChip.title = last ? `round ${last.n} ended ${whenText(last.at)}${last.note ? `: ${last.note}` : ''}; ${last.changed.length} hunk${last.changed.length === 1 ? '' : 's'} changed since` : 'the first round: none ended yet (fr round <dir> ends one)';
  }
  // two-way switches: the side that is on is highlighted
  const seg = (title, options) => {
    const btns = options.map(([label, tip, on, set]) => Object.assign(el('button', { class: 'fr-seg-btn', title: tip, onclick: () => !on() && set() }, label), { on }));
    const box = el('span', { class: 'fr-seg', role: 'group', title }, btns);
    box.sync = () => btns.forEach((b) => (b.classList.toggle('fr-on', b.on()), b.setAttribute('aria-pressed', String(b.on()))));
    return box;
  };
  const btnWhole = seg('What the detail shows (w)', [
    ['Selected', 'Only the entry selected in the list (w)', () => !whole, () => toggleWhole()],
    ['Whole review', 'Every group in reading order, as one document (w)', () => whole, () => toggleWhole()],
  ]);
  const btnLayout = seg('How diffs are shown (s)', [
    ['Inline', 'Removed and added lines one under the other (s)', () => layout !== 'split', () => toggleLayout()],
    ['Side by side', 'The base on the left, the change on the right (s)', () => layout === 'split', () => toggleLayout()],
  ]);
  const btnNext = el('button', { class: 'btn', title: 'The next hunk not reviewed, in reading order (u)', onclick: () => nextUnreviewed() }, 'Next not reviewed');
  const btnReload = el('button', { class: 'btn', title: 'Read the change and the annotations again (r)', onclick: () => load(true) }, 'Reload');
  const btnSearch = el('button', { class: 'btn', title: 'Search the whole review: the code, the notes, the findings, the comments, the answers (S)', onclick: () => openSearch() }, 'Search');
  // since the last round of review ended (src/rounds.mjs): there once a round was ended
  const btnSince = el('button', { class: 'btn fr-since-btn', hidden: true, onclick: () => toggleSince() });
  const lastRound = () => M()?.state.rounds?.at(-1) ?? null;
  const sinceChanged = () => (sinceOn && lastRound() ? new Set(lastRound().changed) : null);
  function syncSince() {
    const r = lastRound();
    if (!r) sinceOn = false;
    btnSince.hidden = !r;
    if (!r) return;
    btnSince.classList.toggle('fr-on', sinceOn);
    btnSince.textContent = sinceOn ? `Since round ${r.n}: ${r.changed.length} changed` : `Since round ${r.n}`;
    btnSince.title = sinceOn ? `Only the hunks changed since round ${r.n} ended open, the rest folded; again: everything (D)` : `Round ${r.n + 1}: show what changed since round ${r.n} ended, the rest folded (D)`;
  }
  function toggleSince() {
    if (!lastRound()) return atf.toast('no round ended yet: fr round <dir> ends one');
    sinceOn = !sinceOn;
    syncSince();
    redrawKeep();
    atf.toast(sinceOn ? `since round ${lastRound().n}: ${lastRound().changed.length} hunk(s) changed, the rest folded` : 'everything again');
  }
  const layersSlot = el('span', { class: 'fr-layers-slot' }); // Layers (below, with the layers)
  // back and forward: where the reader was before a jump (an entry picked, a link, ⏎ in the peek, u)
  const btnBack = el('button', { class: 'btn fr-nav', title: 'Back: where you were before the last jump (ctrl-o, the mouse’s back button)', disabled: true, onclick: () => navBack() }, '←');
  const btnFwd = el('button', { class: 'btn fr-nav', title: 'Forward (ctrl-i, the mouse’s forward button)', disabled: true, onclick: () => navForward() }, '→');
  const bar = el('div', { class: 'fr-bar' }, el('span', { class: 'fr-navs' }, btnBack, btnFwd), pickerBox, title, roundChip, status, el('span', { class: 'fr-grow' }), btnSearch, btnSince, btnNext, layersSlot, btnLayout, btnWhole, btnReload);
  const explorer = el('nav', { class: 'fr-explorer', tabindex: '0' });
  const detail = el('main', { class: 'fr-detail', tabindex: '0' });
  const help = el('div', { class: 'fr-help', hidden: true });
  // over the explorer: an index of its sections (a click: there) and a filter (/)
  const secIndex = el('div', { class: 'fr-sec-index', role: 'navigation', 'aria-label': 'Sections' });
  const filterInput = el('input', { class: 'fr-filter', type: 'search', 'data-vi': 'off', placeholder: 'Filter the list  /', 'aria-label': 'Filter the list', spellcheck: 'false' });
  const side = el('div', { class: 'fr-side' }, secIndex, el('div', { class: 'fr-filter-row' }, filterInput), explorer);
  // (the page's and the review's search, /: a row of its own under the bar)
  const findRow = el('div', { class: 'fr-find-row', hidden: true });
  const root = el('div', { class: 'fr-root' }, bar, findRow, el('div', { class: 'fr-panes' }, side, detail), help);
  host.append(root);

  atf.context(() => (cur ? { plan: cur.key } : {}));
  atf.command({ label: 'Review: whole review ⇄ selected item', key: 'w', run: () => toggleWhole(), words: 'feature review document' });
  atf.command({ label: 'Review: inline ⇄ side by side', run: () => toggleLayout(), words: 'feature review diff split unified' });
  atf.command({ label: 'Review: whitespace changes, hide ⇄ show', run: () => toggleSpace(), words: 'feature review diff line endings crlf lf' });
  atf.command({ label: 'Review: reload', run: () => load(true), words: 'feature review refresh' });

  // ---------- plans ----------
  async function refreshPlans() {
    let reviews = {};
    try {
      reviews = await atf.fetch('reviews');
    } catch (e) {
      status.textContent = e.message;
    }
    // a plan's reviews: those of its project for all its plans, and those its own tasks claim
    plans = atf.plans().map((p) => ({ key: p.key, id: p.id, title: p.title, root: p.root, project: p.project, reviews: (Array.isArray(reviews[p.root]) ? reviews[p.root] : []).filter((r) => !r.plans || r.plans.includes(p.id)) }));
    choices = plans.flatMap((p) => (p.reviews.length ? p.reviews : [null]).map((r) => ({ id: choiceId(p.key, r?.dir), key: p.key, root: p.root, title: p.title, dir: r?.dir ?? null, r })));
    plansKnown = true;
    const focus = atf.focus();
    const inFocus = new Set((focus ? plans.filter((p) => p.id === focus || p.key === focus) : plans).map((p) => p.key));
    const avail = choices.filter((c) => inFocus.has(c.key));
    const by = store.get('reviewOf', {});
    // a plan's: the one last shown, the project folder's, the one prepared last
    const ofPlan = (key) => {
      const mine = avail.filter((c) => c.key === key);
      return mine.find((c) => c.dir && c.dir === by[key]) ?? mine.find((c) => c.r?.where === '') ?? [...mine].sort((a, b) => (b.r?.at ?? 0) - (a.r?.at ?? 0))[0] ?? null;
    };
    const lastPlan = store.get('plan', null);
    const pick = (cur && avail.find((c) => c.id === cur.id && c.dir)) ?? avail.find((c) => c.id === store.get('review', null) && c.dir) ?? (lastPlan && ofPlan(lastPlan)?.dir ? ofPlan(lastPlan) : null) ?? avail.find((c) => c.dir && c === ofPlan(c.key)) ?? avail[0] ?? null;
    syncPicker();
    if (rpop) fillPicker();
    if ((pick?.id ?? null) !== (cur?.id ?? null)) await choose(pick?.id ?? null);
    else if (!cur) draw();
  }

  async function choose(key) {
    const c = choices.find((x) => x.id === key) ?? null;
    cur = c ? { id: c.id, key: c.key, root: c.root, title: c.title, review: c.dir, how: c.r?.how ?? null } : null;
    syncPicker();
    data = null;
    stamp = null;
    hist.back.length = hist.fwd.length = 0;
    syncNav();
    // (before reviews per task: kept by the plan's project, for its folder's review)
    const was = cur ? (pos[cur.id] ?? (cur.how === 'project' ? pos[cur.root] : null)) : null;
    sel = was?.sel || (cur && (lastSel[cur.id] ?? (cur.how === 'project' ? lastSel[cur.root] : null))) || 'overview';
    whole = Boolean(was?.whole);
    btnWhole.sync();
    restoring = true;
    detail.scrollTop = 0;
    await load();
    // where it was left: the scroll, then the cursor
    if (was && data?.model && sel === was.sel) {
      detail.scrollTop = was.top ?? 0;
      if (was.y != null) (cursorY = was.y), showCursor();
    }
    restoring = false;
    if (cur) {
      store.set('plan', cur.key);
      store.set('review', cur.id);
      if (cur.review) remember(cur.key, cur.review);
    }
  }

  async function load(fresh = false) {
    if (!cur || loading) return draw();
    loading = true;
    status.textContent = 'reading the change…';
    try {
      const [r, s] = await Promise.all([atf.fetch(`review?${qs()}`), atf.fetch(`stamp?${qs()}`)]);
      // not under a click: a redraw while a mouse button is held replaces what it was
      // pressed on, and the click is lost (the poll's reloads come at any time)
      if (atf.pressing?.()) await new Promise((done) => atf.afterPress(done));
      data = r;
      compared.clear(); // (the code moved on: compared again on request)
      sinceRound.clear();
      stamp = s.stamp;
      status.textContent = '';
    } catch (e) {
      data = { error: e.message };
      status.textContent = '';
    } finally {
      loading = false;
    }
    // (a comment deleted on its page: the page stays, on the first one left)
    if (data?.model && !itemExists(sel)) sel = (sel.startsWith('comment:') && commentsInOrder()[0] ? `comment:${commentsInOrder()[0].id}` : null) ?? 'overview';
    const keep = detail.scrollTop; // now: the reader may have scrolled (or dragged the scrollbar) meanwhile
    draw();
    if (fresh) atf.toast('review read again');
    detail.scrollTop = keep;
  }

  // the agent writes the annotations, the terminal viewer the state: follow them
  // (not while this page writes, nor when it wrote meanwhile: the change may be its own, and
  // reading the whole review again for it is slow; the next poll tells)
  let posts = 0; // started
  let posting = 0; // not answered yet
  const poll = setInterval(async () => {
    const before = posts;
    if (posting || !cur || loading || !stamp || document.visibilityState !== 'visible' || !host.offsetParent) return;
    try {
      const s = await atf.fetch(`stamp?${qs()}`);
      if (s.stamp !== stamp && posts === before) await load();
    } catch {}
  }, 3000);
  atf.on('change', () => refreshPlans());

  // ---------- the model, looked up ----------
  const M = () => data?.model;
  const A = () => M()?.ann ?? {};
  const fileOfUnit = () => {
    const out = new Map();
    for (const f of M()?.files ?? []) {
      if (f.hunks.length) for (const h of f.hunks) out.set(h.key, { f, h });
      else out.set(f.key, { f, h: null });
    }
    return out;
  };
  let unitMap = new Map();
  let marks = new Set();
  const marked = (u) => marks.has(u);
  const repoNames = () => new Set((M()?.repos ?? []).map((r) => r.name));

  const where = (res, raw) => {
    if (!res?.ok) return raw?.hunk ?? `${raw?.repo ?? raw?.path ?? '?'}/${raw?.file ?? '?'}:${raw?.lines ?? '?'}`;
    const lines = res.from === res.to ? `${res.from}` : `${res.from}-${res.to}`;
    return `${res.external ? '' : `${res.repo}/`}${res.file}:${res.side === 'old' ? '-' : ''}${lines}`;
  };
  const resOf = (ref) => ref?.$res ?? null;
  /** A cited place: its text; in the change, a click peeks at its whole file there. */
  function whereEl(res, raw = null, cls = 'fr-where', short = false) {
    const t = where(res, raw);
    const text = short ? t.split('/').pop() : t;
    if (!res?.ok || res.external) return el('span', { class: cls }, text);
    return el('span', { class: `${cls} fr-peekable`, title: 'peek: the whole file, the change in place', onclick: (e) => (e.stopPropagation(), peek(res.repo, res.file, res.side, { side: res.side, from: res.from, to: res.to }, res.units ?? [])) }, text);
  }

  // ---------- the peek: what something points at, over the lower part of the detail ----------
  // As fr's (p): a list of places, one shown; a place is code (a file of the change, whole,
  // the change in place, the lines marked) or another part of the review (as the page shows
  // it). n N or a digit: another; ⏎: go there; o: the editor; esc: close.
  const peekPane = el('section', { class: 'fr-peek', hidden: true, tabindex: '0' });
  root.querySelector('.fr-panes').append(peekPane);
  let peeked = null; // {targets, i, set (the server's list, for its code), back (focus to return to)}
  /** A place of code made here: a cited place, a hunk. */
  const codeTarget = (repo, file, side, from, to, units = [], name = null) => ({ how: 'cited', repo, file, side: side === 'old' ? 'old' : 'new', from, to, units, named: name, label: { where: `${repo}/${file}${from != null ? `:${side === 'old' ? '-' : ''}${from === to ? from : `${from}-${to}`}` : ''}`, what: units.length ? 'in the change · ⏎ goes there' : '' } });
  /** Another part of the review: an entry of the list. */
  const entryTarget = (id, name) => ({ how: 'section', named: name, section: { entry: id }, label: { where: name || id, what: 'in the review · ⏎ goes there' } });
  function peek(repo, file, side = 'new', focus = null, units = []) {
    openPeek([codeTarget(repo, file, side, focus?.from ?? null, focus?.to ?? null, units)]);
  }
  function openPeek(targets, i = 0, set = null) {
    if (!cur || !targets?.length) return;
    peeked = { targets, i: Math.max(0, Math.min(targets.length - 1, i)), set, back: document.activeElement };
    showPeek();
  }
  async function showPeek() {
    const p = peeked;
    if (!p) return;
    const t = p.targets[p.i];
    // the places, numbered, the one shown marked (a line names more than one: the digit picks)
    const list =
      p.targets.length > 1
        ? el(
            'div',
            { class: 'fr-peek-list' },
            p.targets.map((x, n) => el('button', { class: `fr-peek-choice ${n === p.i ? 'fr-on' : ''}`, title: `${x.label?.where ?? ''}${x.label?.what ? ` · ${x.label.what}` : ''}`, onclick: () => ((p.i = n), showPeek()) }, el('kbd', {}, String(n + 1)), ` ${x.named || x.label?.where || '?'}`)),
          )
        : null;
    const head = (...more) =>
      el(
        'div',
        { class: 'fr-peek-head' },
        el('span', { class: 'fr-path' }, t.label?.where ?? ''),
        t.label?.what ? el('span', { class: 'meta' }, t.label.what.replace(' · ⏎ goes there', '')) : null,
        el('span', { class: 'fr-grow' }),
        ...more,
        canGo(t) ? el('button', { class: 'btn', title: 'go there in the review (⏎)', onclick: () => goTarget(t) }, 'Go there ', el('kbd', { class: 'fr-key' }, '⏎')) : null,
        el('button', { class: 'btn', title: 'close (esc)', onclick: () => closePeek() }, '×'),
      );
    const show = (body, ...more) => {
      if (peeked !== p) return;
      peekPane.replaceChildren(el('div', { class: 'fr-peek-top' }, head(...more), list), body);
      peekPane.hidden = false;
      peekPane.focus({ preventScroll: true });
      return body;
    };
    if (t.error) return show(el('div', { class: 'fr-peek-body' }, el('p', { class: 'meta err' }, `does not resolve: ${t.error}`)));
    if (t.how === 'section') {
      const id = t.section?.entry;
      return show(el('div', { class: 'fr-peek-body fr-peek-entry' }, id && itemExists(id) ? itemBody(id) : el('p', { class: 'meta' }, 'not in this review')));
    }
    let r;
    try {
      r = p.set ? await atf.fetch(`peek-target?${qs()}&id=${p.set}&n=${p.i}`) : await atf.fetch(`peek?${qs()}&repo=${encodeURIComponent(t.repo)}&file=${encodeURIComponent(t.file)}&side=${t.side}`);
    } catch (e) {
      return show(el('div', { class: 'fr-peek-body' }, el('p', { class: 'meta err' }, e.message)));
    }
    const lines = r.lines.map((l) => (l.n != null ? [' ', l.s, l.n, l.n] : [l.t, l.s, l.old, l.new]));
    const focus = t.from != null ? { side: t.side, from: t.from, to: t.to ?? t.from } : null;
    const table = hunkTable(atf, { repo: t.repo, file: t.file }, { lines: noSpace ? withoutWhitespace(lines, t.file).lines : lines }, { layout: 'unified', focus });
    const body = show(el('div', { class: 'fr-peek-body' }, table), t.external ? null : el('button', { class: 'btn', title: 'open it in your editor (o)', onclick: () => editAt(t.repo, t.file, t.from ?? 1, t.side) }, 'Edit ', el('kbd', { class: 'fr-key' }, 'o')));
    if (!body) return;
    // the lines asked for, a third down the pane
    const at = focus && [...table.querySelectorAll('tr')].find((tr) => Number(tr.dataset[t.side === 'old' ? 'old' : 'new']) === focus.from);
    body.scrollTop = at ? Math.max(0, at.offsetTop - body.clientHeight / 3) : 0;
  }
  const canGo = (t) => (t.how === 'section' ? Boolean(t.section?.entry && itemExists(t.section.entry)) : Boolean(t.units?.length && unitMap.has(t.units[0])));
  /** ⏎ in the peek: there in the review (an entry; code of the change: its line). */
  function goTarget(t) {
    if (!canGo(t)) return atf.toast(t.how === 'section' ? 'not in this review' : 'not in the change: o opens it in your editor');
    closePeek(false);
    if (t.how === 'section') return select(t.section.entry);
    const u = t.units[0];
    const gi = M().groups.findIndex((g) => g.units.includes(u));
    const { f } = unitMap.get(u);
    select(gi >= 0 ? `group:${gi}` : `file:${f.repo}/${f.file}`, { focusUnit: u, focusLine: t.from != null ? { side: t.side, line: t.from } : null });
    detail.focus({ preventScroll: true });
  }
  function closePeek(back = true) {
    const was = peeked?.back;
    peekPane.hidden = true;
    peeked = null;
    if (back) (was?.isConnected ? was : detail).focus({ preventScroll: true });
  }
  peekPane.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, [contenteditable]')) return;
    if (navKey(e)) return e.preventDefault(), e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey || !peeked) return;
    const body = peekPane.querySelector('.fr-peek-body');
    const p = peeked;
    const t = p.targets[p.i];
    const to = (n) => n >= 0 && n < p.targets.length && n !== p.i && ((p.i = n), showPeek());
    const k = {
      Escape: () => closePeek(),
      p: () => closePeek(),
      j: () => body?.scrollBy(0, 40),
      k: () => body?.scrollBy(0, -40),
      n: () => to((p.i + 1) % p.targets.length),
      N: () => to((p.i - 1 + p.targets.length) % p.targets.length),
      Enter: () => goTarget(t),
      o: () => t.how !== 'section' && !t.external && editAt(t.repo, t.file, t.from ?? 1, t.side),
    }[e.key] ?? (/^[1-9]$/.test(e.key) ? () => to(Number(e.key) - 1) : null);
    if (k) e.preventDefault(), e.stopPropagation(), k();
  });
  /** A link (#finding:id, a hunk id): in the peek; ⌘-click: there at once. */
  function linkTarget(kind, key, name) {
    const r = resolveLink(kind, key);
    if (!r) return null;
    if (r.unit) {
      const { f, h } = unitMap.get(r.unit) ?? {};
      if (!f) return null;
      const old = f.status === 'D';
      const start = h ? (old ? h.oldStart : h.newStart) : null;
      return codeTarget(f.repo, old ? (f.old ?? f.file) : f.file, old ? 'old' : 'new', start, start, [r.unit], name);
    }
    return entryTarget(r.id, name);
  }
  /** p at the cursor: what its line points at, as fr's p lists it (a line of code: its whole file there). */
  async function peekAtCursor() {
    const l = cursorLine();
    if (!l) return false;
    const node = lineElement(l);
    if (l.row && node.closest('.fr-hunk')) {
      const u = unitMap.get(node.closest('.fr-hunk').dataset.unit);
      const num = [...l.row.querySelectorAll(':scope > td.fr-num[data-line]')];
      const td = num.find((x) => x.dataset.side === 'new') ?? num[0];
      if (u && td) return openPeek([codeTarget(u.f.repo, td.dataset.side === 'old' ? (u.f.old ?? u.f.file) : u.f.file, td.dataset.side, Number(td.dataset.line), Number(td.dataset.line), u.h ? [u.h.key] : [])]), true;
    }
    const src = peekSource(node);
    const row = lineText(detail, l);
    let r;
    try {
      r = await atf.fetch('peek-targets', { root: cur.root, review: cur.review, src, row });
    } catch (e) {
      atf.toast(e.message, true);
      return true;
    }
    if (!r.targets.length) atf.toast('nothing to peek at on this line');
    else openPeek(r.targets, 0, r.id);
    return true;
  }
  /** The annotation item a line belongs to: its note, else its entry (as the server's peek-targets takes it). */
  function peekSource(node) {
    const LIST = { finding: 'findings', ghost: 'ghosts', test: 'tests', flag: 'tests', design: 'design', name: 'names', contract: 'contracts', explain: 'explanations', explanation: 'explanations' };
    const of = (key) => {
      const m = /^([a-z]+):(\d+)/.exec(key ?? '');
      if (key === 'overview' || key === 'rollout') return key;
      if (!m) return null;
      if (m[1] === 'group') {
        const g = M().groups[+m[2]];
        return g && g.i >= 0 ? { list: 'groups', i: g.i } : null;
      }
      return LIST[m[1]] ? { list: LIST[m[1]], i: +m[2] } : null;
    };
    const note = node.closest('[data-note]')?.dataset.note;
    const entry = node.closest('[data-entry]')?.dataset.entry ?? node.closest('[data-anchor]')?.dataset.anchor ?? (pageOf(sel) || whole ? null : sel);
    return of(note) ?? of(entry);
  }

  /** A file of the change in your editor (atf-web's terminal panel), at a line. The base side: the file as it is now. */
  function editAt(repo, file, line = 1, side = 'new') {
    const m = M();
    const proj = plans.find((x) => x.key === cur?.key)?.project?.dir;
    const r = m?.repos.find((x) => x.name === repo);
    if (!proj || !r) return atf.toast('cannot tell where this file is in the project', true);
    const base = m.root === proj ? '' : m.root.startsWith(`${proj}/`) ? `${m.root.slice(proj.length + 1)}/` : null;
    if (base == null) return atf.toast('the review is outside the plan’s project folder', true);
    if (side === 'old') atf.toast('opened as the file is now (the line was removed)');
    atf.edit(cur.root, `${base}${r.path === '.' ? '' : `${r.path}/`}${file}`, Math.max(1, line || 1));
  }
  /** Where a hunk starts, on the side it has (a deleted file: the base). */
  const hunkStart = (h) => {
    const first = h.lines.find(([t]) => t !== ' ') ?? h.lines[0];
    return first?.[3] != null ? { side: 'new', n: first[3] } : { side: 'old', n: first?.[2] ?? 1 };
  };

  // ---------- the explorer ----------
  function sections() {
    const m = M();
    if (!m) return []; // (between two reviews, or while one is read: nothing to list yet)
    const a = A();
    const out = [];
    const progress = (units) => ({ units, done: units.filter(marked).length });
    out.push({ id: 's:overview', title: 'Overview', items: [{ id: 'overview', label: a.intent ? 'Intent and how it works' : 'The change' }] });
    // how each issue of the round before was resolved, as the agent says: what waits for the reviewer's verdict first
    const rs = resolutionsInOrder();
    if (rs.length) out.push({ id: 's:resolved', title: `Resolved since round ${Math.max(...rs.map((x) => x.round))}`, items: rs.map((x) => ({ id: `resolution:${x.key}`, label: resolutionLabel(x), tip: `${RESOLUTION_STATE[x.state] ?? x.state}: ${firstLine(x.how, 300)}`, attn: x.verdict ? 'low' : 'medium', rating: badge(RESOLUTION_STATE[x.state] ?? x.state, RESOLUTION_CLASS[x.state]), badges: [badge(x.kind), x.verdict ? badge(x.verdict.verdict, x.verdict.verdict === 'confirmed' ? 'fr-b-low' : 'fr-b-high') : badge('to confirm', 'fr-b-medium')], waits: !x.verdict, ...progress(resolutionUnits(x)) })).concat(restUnits().length ? [{ id: 'resolved-rest', label: `Other changes since round ${lastRound().n}`, tip: `the hunks changed since round ${lastRound().n} that no resolution cites`, attn: null, ...progress(restUnits()) }] : []) });
    // the design delta: the map before the slices
    out.push({ id: 's:design', title: 'Design', items: list(a, 'design').map((d, i) => ({ id: `design:${i}`, label: d?.type ?? '?', attn: list(d, 'signals').length ? 'medium' : 'low', badges: [d?.change && badge(d.change), ...list(d, 'signals').slice(0, 1).map((s) => badge(s?.kind, 'fr-b-medium'))] })) });
    const groups = m.groups.map((g, gi) => {
      const ag = list(a, 'groups')[g.i] ?? {};
      return { id: `group:${gi}`, label: `${gi + 1}. ${ag.title ?? g.gid}`, attn: ag.risk === 'high' ? 'high' : ag.risk === 'medium' || ag.requested === 'no' ? 'medium' : ag.risk === 'low' ? 'low' : null, rating: ag.risk && badge(ag.risk, RISK[ag.risk]), badges: [ag.requested === 'no' && badge('not requested', 'fr-b-medium')], ...progress(g.units) };
    });
    if (m.ungrouped.length) groups.push({ id: 'ungrouped', label: m.groups.length ? 'Not explained' : 'All changes', attn: m.groups.length ? 'medium' : null, ...progress(m.ungrouped) });
    out.push({ id: 's:groups', title: 'Changes', items: groups, count: true });
    // what may be wrong, of every kind, in one list: the most attention first. The entries
    // the agent looked at and found fine (a test with no flag, a name that fits, a
    // compatible contract, a caller still fine) are under "Nothing flagged".
    const RANK = { high: 0, medium: 1, low: 2 };
    const KIND_ORDER = ['finding', 'analysis', 'contract', 'caller', 'test', 'name'];
    const kindTag = (k, what) => badge(what ? `${k}: ${human(what)}` : k, 'fr-b-kind');
    const flagged = [];
    const fine = [];
    list(a, 'findings').forEach((f, i) => {
      if (f?.$dismissed) return; // under Dismissed
      flagged.push({ kind: 'finding', i, id: `finding:${i}`, label: firstLine(f?.note) || human(f?.kind), attn: f?.$like || f?.severity === 'low' ? 'low' : f?.severity === 'high' ? 'high' : 'medium', rating: f?.severity && badge(f.severity, RISK[f.severity]), badges: [kindTag('finding', f?.kind), confidenceTag(f) && badge(confidenceTag(f), f.confidence === 'unsure' ? 'fr-b-medium' : 'fr-b-info'), HUNT[f?.hunt] && badge(HUNT[f.hunt], 'fr-b-info'), f?.$like && badge('like one dismissed', 'fr-b-info'), f?.$proposed && badge('dismissal proposed', 'fr-b-info')], ...(f?.$like ? { tip: likeText(f.$like) } : f?.$proposed ? { tip: `${f.$proposed.by} proposes to dismiss it: ${DISMISS[f.$proposed.how] ?? f.$proposed.how}, ${f.$proposed.reason} (R accepts it)` } : {}), ...progress(resOf(f?.ref)?.units ?? []) });
    });
    list(a, 'contracts').forEach((c, i) => {
      if (c?.$dismissed) return;
      const x = { kind: 'contract', i, id: `contract:${i}`, label: c?.name ?? '?', attn: { no: 'high', unclear: 'medium', yes: 'low' }[c?.compatible] ?? 'medium', rating: c?.compatible && badge(c.compatible === 'yes' ? 'compatible' : c.compatible === 'no' ? 'incompatible' : 'compatible?', RISK[c.compatible]), badges: [kindTag('contract')] };
      (c?.compatible === 'yes' ? fine : flagged).push(x);
    });
    list(a, 'ghosts').forEach((g, i) => {
      if (g?.$dismissed) return;
      const x = { kind: 'caller', i, id: `ghost:${i}`, label: where(resOf(g?.ref), g?.ref).split('/').pop(), tip: where(resOf(g?.ref), g?.ref), attn: { broken: 'high', unclear: 'medium', ok: 'low' }[g?.status] ?? 'medium', rating: badge({ broken: 'breaks', unclear: 'unclear', ok: 'still fine' }[g?.status] ?? 'unclear', RISK[g?.status] ?? 'fr-b-medium'), badges: [kindTag('caller')] };
      (g?.status === 'ok' ? fine : flagged).push(x);
    });
    list(a, 'tests').forEach((t, i) => {
      if (t?.$dismissed) return;
      const flags = list(t, 'flags');
      const x = { kind: 'test', i, id: `test:${i}`, label: t?.name ?? where(resOf(t?.ref), t?.ref), attn: flags.length ? 'medium' : 'low', badges: flags.length ? flags.map((f) => kindTag('test', f?.kind)) : [kindTag('test')] };
      (flags.length ? flagged : fine).push(x);
    });
    list(a, 'names').forEach((n, i) => {
      if (n?.$dismissed) return;
      const bad = n?.flag && n.flag !== 'ok';
      const x = { kind: 'name', i, id: `name:${i}`, label: n?.name ?? '?', attn: bad ? 'medium' : 'low', badges: [kindTag('name', bad ? n.flag : null)] };
      (bad ? flagged : fine).push(x);
    });
    // the analysers' errors on changed lines no finding of the agent covers (src/analysis.mjs)
    analysisToCheck().forEach((x, i) => {
      const where = `${x.f.file.split('/').pop()}:${x.s.at.line}`;
      flagged.push({ kind: 'analysis', i, id: `analysis:${x.key}`, label: `${x.message} (${where})`, tip: `${x.tool} ${x.rule}: ${x.message}\n${x.f.repo}/${x.f.file}:${x.s.at.line}\nan analyser's error on a changed line; no finding of the agent is on it`, attn: 'medium', badges: [kindTag('analysis', x.tool)], ...progress([x.h.key]) });
    });
    const byAttention = (x, y) => (RANK[x.attn] ?? 3) - (RANK[y.attn] ?? 3) || KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || x.i - y.i;
    out.push({ id: 's:tocheck', title: 'To check', items: flagged.sort(byAttention) });
    const nothingFlagged = fine.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || x.i - y.i);
    if (a.rollout && typeof a.rollout === 'object') out.push({ id: 's:rollout', title: 'Rollout', items: [{ id: 'rollout', label: Array.isArray(a.rollout.order) ? a.rollout.order.join(' → ') : 'Rollout' }] });
    const waiting = new Set(m.state.waiting);
    const qs = [
      ...m.state.questions.filter((q) => waiting.has(q.id) && !isFollowUp(q)).map((q) => ({ id: `asked:${q.id}`, label: firstLine(q.question), tip: `${q.question}\n\nasked ${askedWhere(q)}`, badges: [badge('waiting', 'fr-b-medium'), changeOfQuestion(q) ? badge(changeOfQuestion(q).short) : null] })),
      ...list(a, 'explanations')
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => !isFollowUp(m.state.questions.find((q) => e?.asked && q.id === String(e.asked))))
        .map(({ e, i }) => {
          const q = m.state.questions.find((x) => e?.asked && x.id === String(e.asked));
          const ch = q ? changeOfQuestion(q) : changeOfUnit(e?.ref?.$res?.units?.[0]);
          return { id: `explanation:${i}`, label: firstLine(e?.question) || 'answer', tip: `${e?.question ?? ''}${q ? `\n\nasked ${askedWhere(q)}` : ''}`, badges: [ch ? badge(ch.short) : null] };
        }),
    ];
    out.push({ id: 's:questions', title: 'Questions', items: qs });
    // the reviewer's comments and the merge requests' threads, in reading order (the merge
    // requests' own first, then by the hunk, then the line); what needs the reviewer marked
    // grouped: what needs the reviewer, the rest still open, the resolved (folded in the list)
    const commentItem = (c) => {
      const ch = changeOfComment(c);
      const sub = c.file == null ? `${c.repo ?? ''} · merge request` : `${c.file.split('/').pop()}${c.loc?.line != null ? `:${c.loc.line}` : c.line != null ? `:${c.line}` : ''}`;
      return { id: `comment:${c.id}`, label: `${c.$mine ? '' : `${c.author.name}: `}${firstLine(c.text)}`, sub, attn: c.$needs ? 'medium' : null, tip: `${c.text}\n\n${c.file == null ? `${c.repo}: the merge request` : `${c.repo}/${c.file}`}${ch ? `\n${ch.label}` : ''}`, badges: [ch ? badge(ch.short) : null, c.$needs ? badge(c.$needs, 'fr-b-medium') : null, c.status === 'resolved' ? badge('resolved', 'fr-b-low') : null, (c.replies ?? []).length ? badge(`${c.replies.length} repl${c.replies.length === 1 ? 'y' : 'ies'}`) : null, SYNC_BADGE[c.$sync] ? badge(SYNC_BADGE[c.$sync], 'fr-b-info') : null, c.loc?.outdated ? badge('outdated', 'fr-b-medium') : null] };
    };
    const cs = commentsInOrder();
    const groupsOfComments = [
      ['Needs you', cs.filter((c) => c.$needs), null],
      ['Open', cs.filter((c) => !c.$needs && c.status !== 'resolved'), null],
      ['Resolved', cs.filter((c) => !c.$needs && c.status === 'resolved'), 'comments:resolved'],
    ];
    out.push({ id: 's:comments', title: 'Comments', items: groupsOfComments.flatMap(([head, these, fold]) => (these.length ? [{ head, level: 2, fold, n: these.length }, ...these.map(commentItem)] : [])) });
    // by service, then by kind (code, tests, resources, other), by name within a kind
    const byRepo = new Map();
    for (const f of m.files) byRepo.set(f.repo, [...(byRepo.get(f.repo) ?? []), f]);
    const files = [];
    const unitsOfFile = (f) => (f.hunks.length ? f.hunks.map((h) => h.key) : [f.key]);
    const base = (f) => f.file.split('/').pop();
    for (const [repo, fs] of byRepo) {
      const all = fs.flatMap(unitsOfFile);
      if (!m.single) files.push({ head: repo, level: 1, done: all.filter(marked).length, n: all.length });
      for (const kind of FILE_KINDS) {
        const these = fs.filter((f) => fileKind(f.file) === kind.id).sort((x, y) => base(x).localeCompare(base(y)) || x.file.localeCompare(y.file));
        if (!these.length) continue;
        files.push({ head: kind.title, level: 2 });
        // a name twice in a kind: its folder tells them apart
        const twice = new Set(these.map(base).filter((b, i, a) => a.indexOf(b) !== i));
        for (const f of these)
          files.push({ id: `file:${f.repo}/${f.file}`, file: f.status, label: base(f), tip: `${f.repo}/${f.file}${{ A: ' (new)', D: ' (deleted)', R: ` (renamed from ${f.old})` }[f.status] ?? ''}`, sub: twice.has(base(f)) ? f.file.split('/').slice(-2, -1)[0] ?? '' : '', ...progress(unitsOfFile(f)) });
      }
    }
    out.push({ id: 's:files', title: 'Files', items: files, count: true });
    out.push({ id: 's:fine', title: 'Nothing flagged', items: nothingFlagged });
    // what the reviewer dismissed (won't fix, not relevant): out of the way, not gone
    const dis = m.state.dismissed ?? [];
    if (dis.length) out.push({ id: 's:dismissed', title: 'Dismissed', items: dis.map((d) => ({ id: `dismissed:${d.key}`, label: firstLine(d.finding?.note) || human(d.finding?.kind), tip: `${DISMISS[d.how] ?? d.how}${d.reason ? `: ${d.reason}` : ''}`, attn: 'low', badges: [badge(DISMISS[d.how] ?? d.how, 'fr-b-info'), d.what !== 'finding' ? kindTag(ITEM[d.what]?.name ?? d.what) : null, d.id == null ? badge(d.what === 'analysis' ? 'gone' : 'gone from the file') : null] })) });
    const c = m.check;
    const issues = c.errors.length + c.stale.length + (c.annError ? 1 : 0);
    if (issues || c.warnings.length) out.push({ id: 's:check', title: 'Check', items: [{ id: 'check', attn: issues ? 'high' : 'medium', label: issues ? `${c.errors.length} error${c.errors.length === 1 ? '' : 's'}${c.stale.length ? ', may be stale' : ''}` : `${c.warnings.length} warning${c.warnings.length === 1 ? '' : 's'}`, badges: [issues ? badge('fix', 'fr-b-high') : badge('warn', 'fr-b-medium')] }] });
    return out.filter((s) => s.items.length);
  }

  let visible = []; // the item ids in the explorer, in order (for j / k)
  // the filter: entries whose text has it (their label, what is beside it, their tooltip)
  let filterText = '';
  const unfolded = new Set(); // the groups in the list opened (Resolved, under Comments: folded at first)
  function filtered(secs) {
    const q = filterText.trim().toLowerCase();
    if (!q) return secs;
    const hit = (x) => [x.label, x.sub, x.tip, typeof x.label === 'string' ? '' : x.label?.textContent].filter(Boolean).join(' ').toLowerCase().includes(q);
    return secs
      .map((s) => {
        // the headings (a service, a kind) only over entries that match
        const items = [];
        const pending = [];
        for (const x of s.items) {
          if (x.head) {
            while (pending.length && (pending.at(-1).level ?? 2) >= (x.level ?? 2)) pending.pop();
            pending.push(x);
          } else if (x.id && (hit(x) || s.title.toLowerCase().includes(q))) {
            items.push(...pending.splice(0), x);
          }
        }
        return { ...s, items };
      })
      .filter((s) => s.items.some((x) => x.id));
  }
  const SHORT = { 's:overview': 'Overview', 's:design': 'Design', 's:groups': 'Changes', 's:tocheck': 'To check', 's:rollout': 'Rollout', 's:questions': 'Questions', 's:comments': 'Comments', 's:files': 'Files', 's:fine': 'Fine', 's:check': 'Check' };
  /** The index over the explorer: each section, its count, a dot for open high-attention entries; 1-9 in the list. */
  function drawIndex(secs) {
    secIndex.replaceChildren(
      ...secs.map((s, n) => {
        const items = s.items.filter((x) => x.id);
        const high = items.some((x) => x.attn === 'high' && !(x.units?.length && x.done === x.units.length));
        return el(
          'button',
          { class: 'fr-idx', dataset: { sec: s.id }, title: `${s.title}: ${items.length} ${items.length === 1 ? 'entry' : 'entries'}${n < 9 ? ` (${n + 1} in the list)` : ''}`, onclick: () => goSection(s.id, true) },
          high ? el('span', { class: 'fr-idx-dot', 'aria-hidden': 'true' }) : null,
          SHORT[s.id] ?? s.title,
          /^s:(overview|rollout|check)$/.test(s.id) ? null : el('span', { class: 'fr-idx-n' }, String(items.length)),
        );
      }),
    );
    markIndex();
  }
  /** The section at the top of the explorer: marked in the index. */
  function markIndex() {
    const top = explorer.getBoundingClientRect().top + 4;
    let at = null;
    for (const sec of explorer.querySelectorAll('section[data-sec]')) if (sec.getBoundingClientRect().top <= top) at = sec.dataset.sec;
    at ??= explorer.querySelector('section[data-sec]')?.dataset.sec;
    for (const b of secIndex.querySelectorAll('.fr-idx')) b.classList.toggle('fr-on', b.dataset.sec === at);
  }
  explorer.addEventListener('scroll', () => requestAnimationFrame(markIndex), { passive: true });
  /** A section: its first entry selected, the section at the top of the list; from the index (a click): the keys to the review, as a section's title does. */
  function goSection(id, click = false) {
    const sec = filtered(sections()).find((x) => x.id === id);
    const first = sec?.items.find((x) => x.id)?.id;
    if (!first) return;
    if (click) openSection(id, first), toPane();
    else select(first, { record: false });
    const el2 = explorer.querySelector(`section[data-sec="${CSS.escape(id)}"]`);
    if (el2) explorer.scrollTop = el2.getBoundingClientRect().top - explorer.getBoundingClientRect().top + explorer.scrollTop;
    markIndex();
  }
  /** J K in the list: the next, the previous section. */
  function moveSection(d) {
    const secs = filtered(sections());
    const i = secs.findIndex((s) => s.items.some((x) => x.id === sel));
    const next = secs[Math.max(0, Math.min(secs.length - 1, (i < 0 ? 0 : i) + d))];
    if (next) goSection(next.id);
  }

  function drawExplorer() {
    const secs = filtered(sections());
    visible = [];
    explorer.replaceChildren(
      ...(filterText.trim() && !secs.length ? [el('p', { class: 'meta fr-pad' }, `nothing matches “${filterText.trim()}”`)] : []),
      ...secs.map((s) => {
        const items = s.items.filter((x) => x.id);
        const withUnits = items.filter((x) => x.units?.length);
        const done = withUnits.filter((x) => x.done === x.units.length).length;
        const open = (x) => !(x.units?.length && x.done === x.units.length);
        const nHigh = items.filter((x) => x.attn === 'high' && open(x)).length;
        const first = items[0]?.id;
        const head = el(
          'div',
          { class: 'fr-sec-head', title: first ? (/^s:(questions|comments|files)$/.test(s.id) ? `all of ${s.title.toLowerCase()} on one page` : `the first of ${s.title.toLowerCase()}`) : '', onclick: () => first && (openSection(s.id, first), toPane()) },
          el('span', { class: 'fr-sec-title' }, s.title),
          nHigh ? el('span', { class: 'fr-attn-n fr-attn-n-high', title: `${nHigh} not reviewed yet that need a careful read` }, `${nHigh} high`) : null,
          el('span', { class: 'fr-sec-count meta' }, withUnits.length && (s.count || withUnits.length === items.length) ? `${done}/${withUnits.length} ✓` : String(items.length)),
        );
        return el(
          'section',
          { class: 'fr-sec', dataset: { sec: s.id } },
          head,
          foldGroups(s.items).map((x) => {
            if (x.folded || x.fold) return el('div', { class: `fr-kind-head fr-fold-head${x.folded ? ' fr-folded' : ''}`, title: x.folded ? 'show them' : 'fold them', onclick: () => (unfolded.has(x.fold) ? unfolded.delete(x.fold) : unfolded.add(x.fold), drawExplorer()) }, `${x.folded ? '▸' : '▾'} ${x.head}`, el('span', { class: 'fr-fold-n' }, String(x.n)));
            if (x.head) return x.level === 1 ? el('div', { class: 'fr-repo-head' }, el('span', { class: 'fr-repo-name' }, x.head), el('span', { class: 'meta' }, `${x.done}/${x.n} ✓`)) : el('div', { class: 'fr-kind-head' }, x.head);
            visible.push(x.id);
            const state = x.units?.length ? (x.done === x.units.length ? 'fr-st-done' : x.done ? 'fr-st-part' : 'fr-st-todo') : '';
            return el(
              'div',
              { class: `fr-item ${x.file ? `fr-item-file fr-file-${x.file}` : ''} ${x.id === sel ? 'fr-sel' : ''} ${state} ${x.waits ? 'fr-waits' : ''} ${x.attn ? `fr-attn-${x.attn}` : ''}`, dataset: { id: x.id }, title: x.tip ?? x.label, onclick: () => (select(x.id), toPane()) },
              el('span', { class: 'fr-mark', ...(state ? { title: state === 'fr-st-done' ? 'reviewed: click for not reviewed' : 'click: all of it reviewed', onclick: (e) => (e.stopPropagation(), setMarked(x.units, state !== 'fr-st-done')) } : {}) }, state === 'fr-st-done' ? '✓' : state === 'fr-st-part' ? '◐' : state ? '○' : ''),
              el('span', { class: 'fr-label' }, x.label, x.sub ? el('span', { class: 'fr-item-sub meta' }, ` ${x.sub}`) : null),
              // a file: its status as one letter, as git says it (A new, D deleted, R renamed)
              x.file ? el('span', { class: 'fr-file-status' }, x.file === 'M' ? '' : x.file) : null,
              // the rating (risk, severity, status) on the left, the other labels on the right
              x.rating || x.badges?.some(Boolean) ? el('span', { class: 'fr-badges' }, el('span', { class: 'fr-rating' }, x.rating || null), el('span', { class: 'fr-tags' }, (x.badges ?? []).filter(Boolean))) : null,
            );
          }),
        );
      }),
    );
    drawIndex(secs);
    centerSelected();
  }
  /** A group whose head folds (fold: its key) shows only its head while folded; not while filtering, nor with the selected entry in it. */
  function foldGroups(items) {
    const out = [];
    for (let i = 0; i < items.length; i++) {
      const x = items[i];
      if (!x.head || !x.fold) { out.push(x); continue; }
      let j = i + 1;
      while (j < items.length && !items[j].head) j++;
      const inside = items.slice(i + 1, j);
      const folded = !unfolded.has(x.fold) && !filterText.trim() && !inside.some((y) => y.id === sel);
      out.push(folded ? { ...x, folded: true } : x, ...(folded ? [] : inside));
      i = j - 1;
    }
    return out;
  }
  /** The selected entry in the middle of the list (as near as the entries above it allow). */
  function centerSelected() {
    const x = explorer.querySelector('.fr-sel');
    if (!x) return;
    const r = x.getBoundingClientRect();
    const box = explorer.getBoundingClientRect();
    const want = explorer.scrollTop + (r.top - box.top) - (explorer.clientHeight - r.height) / 2;
    explorer.scrollTop = Math.max(0, want);
  }
  /**
   * A jump within the page (from a test's intent to its method, and back): there in the
   * middle of the pane, the cursor on its first line, the keys in the pane, and recorded
   * (back returns). Picking an entry, a link, ⏎ in the peek, u do the same through select.
   */
  function jumpTo(node) {
    if (!node?.isConnected) return;
    recordPlace();
    // (the cursor where the content has it: the smooth scroll does not change that)
    cursorTo(node);
    detail.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
    node.classList.add('fr-flash');
    setTimeout(() => node.classList.remove('fr-flash'), 1200);
  }
  /** Where the reader looks: the start of `node` at the middle of the review pane (or as near as the page above allows). */
  function toMiddle(node) {
    if (!node) return;
    const top = node.getBoundingClientRect().top - detail.getBoundingClientRect().top + detail.scrollTop;
    // (a little above the middle: a small scroll back does not hand the middle to the entry above)
    detail.scrollTop = Math.max(0, top - detail.clientHeight / 2 + Math.min(80, detail.clientHeight / 8));
  }
  /** A section's title clicked: its first entry; the questions and the files from their top. */
  function openSection(id, first) {
    select(first);
    if (/^s:(questions|comments|files)$/.test(id)) detail.scrollTop = 0;
  }
  // ---------- layers: what is shown, as fr's f, a and h ----------
  // f 1-7: a kind of notes and marks shown or hidden (agent, fr, coverage, comments, threads,
  // questions, analysis; 0 all); a: the notes in and around the code hidden, their marks in the gutter
  // stay; h: the notes of the cursor's hunk. Kept in this browser (not h).
  const LAYER_NAMES = [
    ['agent', 'Agent', 'the agent’s notes: findings, callers to check, test intents'],
    ['fr', 'fr', 'fr’s own checks: verified mechanical changes, tests paired with code, …'],
    ['coverage', 'Coverage', 'test coverage of the changed lines'],
    ['comments', 'Comments', 'your comments'],
    ['questions', 'Questions', 'questions and answers'],
    ['threads', 'Threads', 'the merge requests’ discussions others started'],
    ['analysis', 'Analysis', 'issues static analysers (SpotBugs, PMD, ruff, … as SARIF) found on the changed lines'],
  ];
  const shown = { agent: true, fr: true, coverage: true, comments: true, questions: true, threads: true, analysis: true, ...store.get('layers', {}) };
  let notesHidden = Boolean(store.get('notesHidden', false));
  const notesOff = new Set(); // hunks whose notes are hidden (h)
  // W: the changes of whitespace and line endings hidden (web/whitespace.mjs); kept in this browser
  let noSpace = Boolean(store.get('noSpace', false));
  const spaceShown = new Set(); // hunks that show them all the same
  const spaceOf = new WeakMap(); // hunk → withoutWhitespace() of it
  const calm = (f, h) => spaceOf.get(h) ?? (spaceOf.set(h, withoutWhitespace(h.lines, f.file)), spaceOf.get(h));
  function toggleSpace() {
    noSpace = !noSpace;
    store.set('noSpace', noSpace);
    spaceShown.clear();
    applyLayers();
    redrawAt();
    atf.toast(noSpace ? 'changes of whitespace and line endings hidden: W shows them' : 'changes of whitespace and line endings shown');
  }
  /** Draw the review again with lines gone or back: the hunk at the top of the pane stays there. */
  function redrawAt(unit = null) {
    const top = detail.getBoundingClientRect().top;
    const all = () => [...detail.querySelectorAll('.fr-hunk[data-unit]')];
    const was = unit ? all().find((x) => x.dataset.unit === unit) : all().find((x) => x.getBoundingClientRect().bottom > top);
    const u = was?.dataset.unit;
    const nth = was ? all().filter((x) => x.dataset.unit === u).indexOf(was) : 0;
    const y = was ? Math.max(0, was.getBoundingClientRect().top - top) : 0; // (scrolled into it: its head comes to the top)
    const keep = detail.scrollTop;
    drawDetail(false);
    const now = u && all().filter((x) => x.dataset.unit === u)[nth];
    detail.scrollTop = now ? detail.scrollTop + now.getBoundingClientRect().top - top - y : keep;
  }
  function applyLayers() {
    for (const [k] of LAYER_NAMES) root.classList.toggle(`fr-hide-${k}`, !shown[k]);
    root.classList.toggle('fr-hide-notes', notesHidden);
    const off = LAYER_NAMES.filter(([k]) => !shown[k]).length + (notesHidden ? 1 : 0) + (noSpace ? 1 : 0);
    btnLayers.classList.toggle('fr-on', off > 0);
    btnLayers.firstChild.textContent = off ? `Layers · ${off} hidden` : 'Layers';
    btnLayers.title = off ? `${off} hidden: show or hide kinds of notes, and whitespace changes (f 1-7, a, h, W)` : 'Show or hide kinds of notes, and whitespace changes (f 1-7, a, h, W)';
    store.set('layers', shown);
    store.set('notesHidden', notesHidden);
    if (!layersPop.hidden) drawLayersPop();
    linesKey = ''; // the lines changed: the cursor's list is read again
    showCursor();
  }
  function toggleLayer(k) {
    if (k === 'all') {
      const on = !LAYER_NAMES.every(([x]) => shown[x]);
      for (const [x] of LAYER_NAMES) shown[x] = on;
    } else shown[k] = !shown[k];
    applyLayers();
    const name = k === 'all' ? 'everything' : LAYER_NAMES.find(([x]) => x === k)[1];
    atf.toast(k === 'all' ? (shown.agent ? 'all layers shown' : 'all layers hidden') : `${name}: ${shown[k] ? 'shown' : 'hidden'}`);
  }
  function toggleNotes() {
    notesHidden = !notesHidden;
    applyLayers();
    atf.toast(notesHidden ? 'notes in the code hidden (their marks stay): a shows them' : 'notes in the code shown');
  }
  function toggleHunkNotes(h) {
    const u = h?.dataset.unit;
    if (!u) return;
    notesOff.has(u) ? notesOff.delete(u) : notesOff.add(u);
    h.classList.toggle('fr-notes-off', notesOff.has(u));
    const n = h.querySelectorAll('.fr-l-agent, .fr-l-fr, .fr-l-coverage:not(.fr-cov), .fr-l-analysis, .fr-l-questions').length;
    const t = h.querySelector('.fr-notes-toggle');
    if (t) t.textContent = notesOff.has(u) ? `notes (${n} hidden)` : 'notes';
    linesKey = '';
    showCursor();
  }
  const layersPop = el('div', { class: 'fr-pop fr-layers-pop', hidden: true });
  root.append(layersPop);
  function drawLayersPop() {
    const row = (on, label, key, tip, fn) => el('label', { class: 'fr-layer-row', title: tip }, el('input', { type: 'checkbox', checked: on, onchange: fn }), el('span', { class: 'fr-grow' }, label), el('kbd', { class: 'fr-key' }, key));
    layersPop.replaceChildren(
      el('div', { class: 'fr-pop-head meta' }, 'Show'),
      ...LAYER_NAMES.map(([k, label, tip], i) => row(shown[k], label, `f ${i + 1}`, tip, () => toggleLayer(k))),
      el('div', { class: 'fr-layer-sep' }),
      row(!notesHidden, 'Notes in the code', 'a', 'the notes in and around the code (findings, fr’s notes, test intents); their marks in the gutter stay', () => toggleNotes()),
      row(!noSpace, 'Whitespace changes', 'W', 'changes of whitespace and line endings only (CRLF, LF)', () => toggleSpace()),
      el('div', { class: 'meta fr-layer-tip' }, el('kbd', {}, 'h'), ' the notes of one hunk; ', el('kbd', {}, 'f 0'), ' all'),
    );
  }
  const btnLayers = el('button', { class: 'btn fr-layers-btn', title: 'Show or hide kinds of notes (f 1-7, a, h)', onclick: (e) => {
    e.stopPropagation();
    if (!layersPop.hidden) return (layersPop.hidden = true), btnLayers.setAttribute('aria-expanded', 'false');
    drawLayersPop();
    btnLayers.setAttribute('aria-expanded', 'true');
    const r = btnLayers.getBoundingClientRect();
    const o = root.getBoundingClientRect();
    layersPop.style.top = `${r.bottom - o.top + 6}px`;
    layersPop.style.left = `${Math.max(8, r.right - o.left - 260)}px`;
    layersPop.hidden = false;
  } }, el('span', {}, 'Layers'), el('span', { class: 'fr-caret', 'aria-hidden': 'true' }, '▼'));
  btnLayers.setAttribute('aria-haspopup', 'menu');
  btnLayers.setAttribute('aria-expanded', 'false');
  layersSlot.append(btnLayers);
  document.addEventListener('click', (e) => { if (!layersPop.hidden && !layersPop.contains(e.target) && !btnLayers.contains(e.target)) (layersPop.hidden = true), btnLayers.setAttribute('aria-expanded', 'false'); });
  // f, then a digit (as fr's f)
  let fPending = 0;
  function layerKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    if (fPending && performance.now() - fPending < 2000) {
      fPending = 0;
      const k = e.key === '0' ? 'all' : LAYER_NAMES[Number(e.key) - 1]?.[0];
      if (k) return toggleLayer(k), true;
      if (e.key === 'Escape') return true;
    }
    fPending = 0;
    if (e.key === 'f') return (fPending = performance.now()), atf.toast('show or hide: 1 agent · 2 fr · 3 coverage · 4 comments · 5 questions · 6 threads · 7 analysis · 0 all'), true;
    if (e.key === 'a') return toggleNotes(), true;
    if (e.key === 'W') return toggleSpace(), true;
    return false;
  }

  // ---------- searching (/ in the review, as fr's /) ----------
  // Two scopes, Tab between them: the hunk under the cursor (its code; the default), the
  // page shown (its code and its text). ↓ ↑ or ctrl-j ctrl-k the next, previous; ⏎ keeps
  // the place, esc goes back. Plain text, any case; /…/ a regular expression. (The whole
  // review: S, a search of its own, below.)
  const SCOPES = ['hunk', 'page'];
  const SCOPE_TEXT = { hunk: 'this hunk', page: 'this page' };
  const findInput = el('input', { class: 'fr-find-input', type: 'text', 'data-vi': 'off', placeholder: 'search this hunk', spellcheck: 'false', 'aria-label': 'Search' });
  const findWhere = el('button', { class: 'fr-mini fr-find-where', title: 'search this hunk or this page (Tab)', onmousedown: (e) => e.preventDefault(), onclick: () => cycleScope() });
  const findCount = el('span', { class: 'fr-find-count meta' });
  // (the buttons keep the focus in the field: leaving it ends the search)
  const findBtn = (label, title, fn) => el('button', { class: 'fr-mini', title, onmousedown: (e) => e.preventDefault(), onclick: fn }, label);
  const findBar = el(
    'div',
    { class: 'fr-find', hidden: true, role: 'search' },
    el('span', { class: 'fr-find-mode' }, 'searching'),
    findWhere,
    findInput,
    findCount,
    findBtn('↑', 'previous match (↑, shift-⏎, ctrl-k)', () => stepFind(-1)),
    findBtn('↓', 'next match (↓, ctrl-j)', () => stepFind(1)),
    el('span', { class: 'fr-find-keys meta' }, 'Tab hunk ⇄ page · ctrl-j ctrl-k · ⏎ keep · esc back · /…/ regex'),
    findBtn('×', 'back to where you were (esc)', () => closeFind(false)),
  );
  let find = null; // {scope, hunk, matches: [{row, range, at}], i, back: {y, top}}
  let lastFind = null; // the search last ended: {scope, hunk, term, row, at} (ctrl-j ctrl-k go on with it)
  const highlights = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight === 'function';
  /** What a search term finds in a text: [[start, end]]; /…/ a regular expression (any case). */
  function matcher(term) {
    const m = term.match(/^\/(.+)\/$/);
    let re;
    try {
      re = new RegExp(m ? m[1] : term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    } catch {
      return { error: 'not a regular expression' };
    }
    return {
      spans: (text) => {
        const out = [];
        re.lastIndex = 0;
        for (let x; (x = re.exec(text)); ) {
          if (!x[0].length) {
            re.lastIndex++;
            continue;
          }
          out.push([x.index, x.index + x[0].length]);
        }
        return out;
      },
    };
  }
  function openFind(h = cursorHunk(), scope = null) {
    scope ??= h ? 'hunk' : 'page';
    if (scope === 'hunk' && !h) scope = 'page';
    const keep = find ? findInput.value : '';
    if (find) clearFind();
    find = { scope, hunk: scope === 'hunk' ? h : null, matches: [], i: -1, back: find?.back ?? { y: cursorY, top: detail.scrollTop } };
    const u = h && unitMap.get(h.dataset.unit);
    findWhere.textContent = scope === 'hunk' ? `in ${u?.h?.id ?? u?.f?.file?.split('/').pop() ?? 'this hunk'} ▾` : `in ${SCOPE_TEXT[scope]} ▾`;
    findInput.placeholder = `search ${SCOPE_TEXT[scope]}`;
    findInput.value = keep;
    findCount.textContent = '';
    findBar.classList.remove('fr-find-none');
    if (scope === 'hunk') {
      // in the hunk's header (it stays at the top while the hunk scrolls): the term beside its code
      h.querySelector('.fr-hunk-head')?.append(findBar);
      h.classList.add('fr-searching');
    } else {
      findRow.append(findBar);
      findRow.hidden = false;
    }
    findBar.hidden = false;
    findInput.focus({ preventScroll: true });
    if (keep) runFind();
  }
  /** Tab in the search: the next scope (the hunk only when there is one under the cursor). */
  function cycleScope(d = 1) {
    if (!find) return;
    const h = find.hunk ?? cursorHunk();
    if (!h) return atf.toast('no hunk under the cursor: this page only');
    openFind(h, SCOPES[(SCOPES.indexOf(find.scope) + d + SCOPES.length) % SCOPES.length]);
  }
  /** The code of a hunk's lines (not their signs), as text nodes per cell. */
  function codeCells(h) {
    // (side by side, an unchanged line is on both sides: searched once, on the new side)
    // (the hunk's own lines: not the code a note under them quotes)
    const table = h.querySelector(':scope > .fr-table-wrap > table.fr-diff');
    const cells = [...(table?.querySelectorAll(':scope > tr:not(.fr-below) > td.fr-code') ?? [])].filter((td) => !(td.classList.contains('fr-ctx') && td.nextElementSibling?.nextElementSibling?.classList.contains('fr-code')));
    return cells.map((td) => {
      const nodes = [];
      const walk = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest('.fr-sign') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      for (let t; (t = walk.nextNode()); ) nodes.push(t);
      return { row: td.closest('tr'), nodes };
    });
  }
  /** Everything a page shows as text, per block (a line of code, a paragraph, a heading): not the buttons, line numbers or what is folded. */
  const SKIP = 'button, input, textarea, select, kbd, .fr-find, .fr-sign, .fr-num, .fr-cur-line, [hidden], [aria-hidden="true"]';
  const BLOCK = 'td.fr-code, p, li, h1, h2, h3, h4, h5, pre, .fr-callout-head, .fr-hunk-head, div';
  function textCells(root) {
    const cells = [];
    let cur = null;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => {
        const p = t.parentElement;
        if (!t.data.trim() || p.closest(SKIP)) return NodeFilter.FILTER_REJECT;
        const td = p.closest('td.fr-code');
        if (td?.classList.contains('fr-ctx') && td.nextElementSibling?.nextElementSibling?.classList.contains('fr-code')) return NodeFilter.FILTER_REJECT;
        return p.getClientRects().length ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; // (folded: not shown)
      },
    });
    for (let t; (t = walk.nextNode()); ) {
      const block = t.parentElement.closest(BLOCK) ?? root;
      if (cur?.block !== block) cells.push((cur = { block, row: block.closest('tr') ?? block, nodes: [] }));
      cur.nodes.push(t);
    }
    return cells;
  }
  /** The matches of a term in cells of text nodes, as ranges. */
  function matchesIn(cells, mt) {
    const out = [];
    for (const { row, nodes } of cells) {
      const text = nodes.map((t) => t.data).join('');
      // where each offset of the cell's text is: its node and the offset in it
      const at = (k) => {
        for (const t of nodes) {
          if (k <= t.data.length) return [t, k];
          k -= t.data.length;
        }
        return [nodes.at(-1), nodes.at(-1).data.length];
      };
      for (const [a, b] of mt.spans(text)) {
        const r = document.createRange();
        r.setStart(...at(a));
        r.setEnd(...at(b));
        out.push({ row, range: r, at: a });
      }
    }
    return out;
  }
  function runFind() {
    if (!find) return;
    const term = findInput.value;
    const mt = term ? matcher(term) : null;
    find.matches = [];
    findBar.title = mt?.error ?? '';
    if (mt && !mt.error) {
      const cells = find.scope === 'hunk' ? (find.hunk.isConnected ? codeCells(find.hunk) : []) : textCells(detail);
      find.matches = matchesIn(cells, mt);
    }
    // the first match: the search's pointer on it (the cursor stays until ⏎)
    showFind(find.matches.length ? 0 : -1, mt?.error);
  }
  const contentY = (node) => {
    const r = node.getBoundingClientRect();
    return r.top + r.height / 2 - detail.getBoundingClientRect().top + detail.scrollTop;
  };
  function showFind(i, error = null) {
    find.i = i;
    const n = find.matches.length;
    findCount.textContent = error ? 'bad pattern' : findInput.value ? (n ? `${i + 1} of ${n}` : 'no match') : '';
    findBar.classList.toggle('fr-find-none', Boolean(findInput.value) && !n);
    paint(find.matches, i);
    // the match in view; the cursor does not move (⏎ puts it there)
    if (i >= 0) {
      const row = find.matches[i].row;
      const y = contentY(row);
      const head = find.hunk?.querySelector('.fr-hunk-head')?.offsetHeight ?? 0;
      if (y < detail.scrollTop + head + 30 || y > detail.scrollTop + detail.clientHeight - 30) detail.scrollTop = Math.max(0, y - detail.clientHeight / 2);
    }
  }
  function paint(matches, i) {
    if (!highlights) return;
    CSS.highlights.set('fr-find', new Highlight(...matches.map((m) => m.range)));
    if (i >= 0 && matches[i]) CSS.highlights.set('fr-find-cur', new Highlight(matches[i].range));
    else CSS.highlights.delete('fr-find-cur');
  }
  function stepFind(d) {
    if (!find?.matches.length) return;
    showFind((find.i + d + find.matches.length) % find.matches.length);
    findInput.focus();
  }
  /** The bar away, the marks gone. */
  function clearFind() {
    findBar.hidden = true;
    findRow.hidden = true;
    for (const x of detail.querySelectorAll('.fr-searching')) x.classList.remove('fr-searching');
    if (highlights) CSS.highlights.delete('fr-find'), CSS.highlights.delete('fr-find-cur');
  }
  /** keep: true (⏎) the cursor on the match; false (esc) back to where it was; 'leave' (focus went elsewhere) as it is. */
  function closeFind(keep, refocus = true) {
    if (!find) return;
    const { back, scope } = find;
    const m = find.matches[find.i];
    lastFind = findInput.value ? { scope, hunk: find.hunk, term: findInput.value, row: m?.row ?? null, at: m?.at ?? null } : lastFind;
    find = null;
    clearFind();
    if (keep === false) {
      detail.scrollTop = back.top;
      cursorY = back.y;
      showCursor();
    } else if (keep === true && m?.row.isConnected) {
      // (after the bar has left the header: the lines below it moved up)
      linesKey = '';
      setLine(lineAt(contentY(m.row)), true);
    }
    if (refocus) detail.focus({ preventScroll: true });
  }
  findInput.addEventListener('input', runFind);
  // focus elsewhere (a click in the review, another pane): the search ends, the cursor where that put it
  findInput.addEventListener('blur', () => setTimeout(() => find && !findBar.contains(document.activeElement) && closeFind('leave', false), 0));
  findInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Tab') return e.preventDefault(), cycleScope(e.shiftKey ? -1 : 1);
    // ctrl-j ctrl-k: the next, the previous match (as ↓ ↑)
    if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'j' || e.key === 'k')) return e.preventDefault(), stepFind(e.key === 'j' ? 1 : -1);
    const k = { ArrowDown: () => stepFind(1), ArrowUp: () => stepFind(-1), Enter: () => (e.shiftKey ? stepFind(-1) : closeFind(true)), Escape: () => closeFind(false) }[e.key];
    if (k) e.preventDefault(), k();
  });
  /** ctrl-j ctrl-k in the review, after a search: that search again, one match on. */
  function againFind(d) {
    const last = lastFind;
    if (!last && srch.used && srch.results.length) return goResult((srch.i + d + srch.results.length) % srch.results.length);
    if (!last?.term || (last.scope === 'hunk' && !last.hunk?.isConnected)) return atf.toast('no search to go on with: / searches the hunk under the cursor (Tab: the page)');
    openFind(last.scope === 'hunk' ? last.hunk : cursorHunk(), last.scope);
    findInput.value = last.term;
    runFind();
    // from the match kept: the one after (before) it
    const i = find.matches.findIndex((m) => m.row === last.row && m.at === last.at);
    if (i >= 0) showFind((i + d + find.matches.length) % find.matches.length);
  }

  // ---------- searching the whole review (S): a search of its own, in a popup ----------
  // Everything the review holds, as text: the agent's prose (intent, design, groups,
  // findings, contracts, callers, tests, names, rollout), the answers, the comments; and
  // every hunk's code (folded ones, removed lines too) with the notes under its lines. The
  // results grouped by chapter (the list's sections, a change by its group), each with its
  // excerpt; ⏎ goes there, the term marked. Plain text, any case; /…/ a regular expression.
  const srch = { term: '', results: [], i: 0, mt: null, used: false };
  const srchInput = el('input', { class: 'fr-input fr-srch-input', type: 'search', 'data-vi': 'off', placeholder: 'Search the whole review: code, notes, findings, comments, answers', spellcheck: 'false', 'aria-label': 'Search the whole review' });
  const srchCount = el('span', { class: 'meta fr-srch-count' });
  const srchList = el('div', { class: 'fr-srch-list', role: 'listbox' });
  const srchPop = el(
    'div',
    { class: 'fr-srch', hidden: true },
    el('div', { class: 'fr-srch-box' }, el('div', { class: 'fr-srch-head' }, srchInput, srchCount), srchList, el('div', { class: 'meta fr-srch-keys' }, '↓ ↑ or ctrl-j ctrl-k choose · ⏎ go there · esc close · /…/ a regular expression · after: ctrl-j ctrl-k in the review, the next result')),
  );
  root.append(srchPop);
  srchPop.addEventListener('click', (e) => e.target === srchPop && closeSearch());
  const corpusOf = new WeakMap(); // model → its texts
  const SKIP_KEYS = /^(ref|refs|lines|side|at|id|units|hunks|file|repo|path|key|kind|severity|risk|level|status|compatible|requested|role|change|signals|flag|flags|precedent|found_by)$/;
  /** The strings of an annotation entry (its prose), with where in it: [[field, text]]. */
  function stringsOf(x, field = '') {
    if (typeof x === 'string') return x.trim() ? [[field, x]] : [];
    if (Array.isArray(x)) return x.flatMap((y) => stringsOf(y, field));
    if (x && typeof x === 'object') return Object.entries(x).flatMap(([k, v]) => (SKIP_KEYS.test(k) ? [] : stringsOf(v, k)));
    return [];
  }
  /** What the review holds as text: [{chapter, sub, id | unit…, code?, text, lines?}], once per model. */
  function corpus() {
    const m = M();
    if (corpusOf.has(m)) return corpusOf.get(m);
    const a = A();
    const out = [];
    const labelOf = (x) => (typeof x.label === 'string' ? x.label : (x.label?.textContent ?? ''));
    const sourceOf = (id) => {
      const [k, rest] = [id.split(':')[0], id.slice(id.indexOf(':') + 1)];
      const i = Number(rest);
      switch (k) {
        case 'overview': return { intent: a.intent, overview: a.overview };
        case 'group': return list(a, 'groups')[m.groups[i]?.i];
        case 'design': case 'finding': case 'contract': case 'ghost': case 'test': case 'name':
          return list(a, { design: 'design', finding: 'findings', contract: 'contracts', ghost: 'ghosts', test: 'tests', name: 'names' }[k])[i];
        case 'rollout': return a.rollout;
        case 'explanation': return list(a, 'explanations')[i];
        case 'asked': return m.state.questions.find((q) => q.id === rest)?.question;
        case 'resolution': return m.resolutions.find((x) => x.key === rest)?.how;
        case 'comment': { const c = m.state.comments.find((x) => x.id === rest); return c ? [c.text, ...(c.replies ?? []).map((r) => r.text)] : null; }
        default: return null;
      }
    };
    // the chapters in the list's order, a change (a group) a chapter of its own: its prose and its code together
    const rank = new Map();
    const chapterOf = (sec, x) => (sec.id === 's:groups' ? `Changes › ${x.id === 'ungrouped' ? (m.groups.length ? 'Not explained' : 'All changes') : labelOf(x)}` : sec.title);
    const seen = new Set();
    const chapters = sections().filter((sec) => !/^s:(files|check|fine)$/.test(sec.id));
    for (const sec of chapters)
      for (const x of sec.items) {
        if (!x.id) continue;
        const chapter = chapterOf(sec, x);
        if (!rank.has(chapter)) rank.set(chapter, rank.size);
        if (seen.has(x.id)) continue;
        seen.add(x.id);
        for (const [field, text] of stringsOf(sourceOf(x.id))) out.push({ chapter, sub: labelOf(x), field, id: x.id, text: plainMd(text) });
      }
    // the code, and the notes under its lines: in the chapter of the hunk's group
    const changeOf = (u) => {
      const gi = m.groups.findIndex((g) => g.units.includes(u));
      const ag = gi >= 0 ? list(a, 'groups')[m.groups[gi].i] : null;
      return gi >= 0 ? { chapter: `Changes › ${gi + 1}. ${ag?.title ?? m.groups[gi].gid}`, entry: `group:${gi}` } : null; // (as the list's label)
    };
    for (const f of m.files) {
      const fileEntry = `file:${f.repo}/${f.file}`;
      for (const h of f.hunks) {
        const ch = changeOf(h.key) ?? { chapter: m.groups.length ? 'Changes › Not explained' : 'Changes › All changes', entry: fileEntry };
        h.lines.forEach(([t, text, o, n], k) => {
          if (!text.trim()) return;
          out.push({ chapter: ch.chapter, sub: `${m.single ? f.file : `${f.repo}/${f.file}`}:${t === '-' ? `-${o}` : n}`, code: true, sign: t, entry: ch.entry, unit: h.key, side: t === '-' ? 'old' : 'new', line: t === '-' ? o : n, text, around: h.lines.slice(Math.max(0, k - 1), k + 2), at: Math.min(1, k) });
        });
        for (const c of m.callouts[h.key] ?? []) {
          const text = [c.label, c.text].filter(Boolean).join(': ');
          out.push({ chapter: ch.chapter, sub: `${c.label ?? 'note'} · ${f.file.split('/').pop()}:${c.side === 'old' ? '-' : ''}${c.to ?? c.from}`, entry: ch.entry, unit: h.key, side: c.side, line: c.to ?? c.from, text });
        }
      }
    }
    // in the chapters' order (one the list does not have: last), within one as found
    const r = (x) => rank.get(x.chapter) ?? rank.size;
    const sorted = out.map((x, k) => [x, k]).sort(([x, k], [y, l]) => r(x) - r(y) || k - l).map(([x]) => x);
    corpusOf.set(m, sorted);
    return sorted;
  }
  /** The text of a result around its first hit, the hit marked. */
  function excerpt(text, mt, width = 160) {
    const [a, b] = mt.spans(text)[0] ?? [0, 0];
    const from = Math.max(0, a - Math.floor(width / 3));
    const to = Math.min(text.length, Math.max(b, from + width));
    const piece = text.slice(from, to);
    const parts = [];
    let k = 0;
    for (const [x, y] of mt.spans(piece)) {
      parts.push(piece.slice(k, x), el('mark', {}, piece.slice(x, y)));
      k = y;
    }
    parts.push(piece.slice(k));
    return [from ? '…' : '', ...parts, to < text.length ? '…' : ''];
  }
  function runSearch() {
    const term = srchInput.value;
    srch.term = term;
    const mt = term.trim() ? matcher(term) : null;
    srch.mt = mt && !mt.error ? mt : null;
    srch.results = srch.mt ? corpus().filter((x) => srch.mt.spans(x.text).length).slice(0, 300) : [];
    srch.i = 0;
    drawSearch(mt?.error);
  }
  function drawSearch(error = null) {
    const n = srch.results.length;
    srchCount.textContent = error ? 'not a regular expression' : srch.term.trim() ? (n ? `${n === 300 ? '300+' : n} result${n === 1 ? '' : 's'}` : 'nothing found') : '';
    const rows = [];
    let chapter = null;
    srch.results.forEach((r, i) => {
      if (r.chapter !== chapter) {
        chapter = r.chapter;
        rows.push(el('div', { class: 'fr-srch-chapter' }, chapter, el('span', { class: 'meta' }, ` ${srch.results.filter((x) => x.chapter === chapter).length}`)));
      }
      const body = r.code
        ? el('div', { class: 'fr-srch-code' }, r.around.map(([t, text], k) => el('div', { class: `fr-srch-line fr-srch-${t === '+' ? 'add' : t === '-' ? 'del' : 'ctx'}${k === r.at ? ' fr-srch-hit' : ''}` }, el('span', { class: 'fr-srch-sign' }, t === ' ' ? ' ' : t), k === r.at ? excerpt(text, srch.mt, 200) : text)))
        : el('div', { class: 'fr-srch-text' }, excerpt(r.text, srch.mt));
      rows.push(el('div', { class: `fr-srch-item${i === srch.i ? ' fr-on' : ''}`, role: 'option', dataset: { i }, onmousedown: (e) => e.preventDefault(), onclick: () => goResult(i) }, el('div', { class: 'meta fr-srch-sub' }, r.sub, r.field && r.field !== 'text' ? ` · ${human(r.field)}` : ''), body));
    });
    srchList.replaceChildren(...rows);
    srchList.querySelector('.fr-on')?.scrollIntoView({ block: 'nearest' });
  }
  function moveSearch(d) {
    const n = srch.results.length;
    if (!n) return;
    srch.i = (srch.i + d + n) % n;
    for (const x of srchList.querySelectorAll('.fr-srch-item')) x.classList.toggle('fr-on', Number(x.dataset.i) === srch.i);
    srchList.querySelector('.fr-on')?.scrollIntoView({ block: 'nearest' });
  }
  function openSearch() {
    if (!M()) return;
    if (find) closeFind('leave', false);
    srchPop.hidden = false;
    srchInput.value = srch.term;
    // (the review read again since: the results from it)
    if (srch.term) {
      const i = srch.i;
      runSearch();
      srch.i = Math.min(i, Math.max(0, srch.results.length - 1));
      drawSearch();
    }
    srchInput.focus();
    srchInput.select();
  }
  function closeSearch(refocus = true) {
    srchPop.hidden = true;
    if (refocus) detail.focus({ preventScroll: true });
  }
  /** A result: there in the review (a hunk's line: the cursor on it, the hunk opened), the term marked. */
  function goResult(i) {
    const r = srch.results[i];
    if (!r) return;
    srch.i = i;
    srch.used = true;
    lastFind = null; // (ctrl-j ctrl-k now go on with this search)
    closeSearch(false);
    const line = r.line != null && r.side ? { side: r.side, line: r.line } : null;
    if (r.unit) select(r.entry, { focusUnit: r.unit, focusLine: line });
    else select(r.id);
    const where = (r.unit && detail.querySelector(`.fr-hunk[data-unit="${CSS.escape(r.unit)}"]`)) || detail.querySelector(`[data-anchor="${CSS.escape(r.id ?? '')}"]`) || detail;
    where.classList?.add('fr-open');
    const ms = matchesIn(textCells(where), srch.mt);
    const row = line && where.querySelector(`td.fr-num[data-side="${line.side}"][data-line="${line.line}"]`)?.closest('tr');
    const k = Math.max(0, row ? ms.findIndex((x) => x.row === row) : 0);
    paint(ms, ms.length ? k : -1);
    if (ms[k]) {
      linesKey = '';
      toMiddle(ms[k].row);
      setLine(lineAt(contentY(ms[k].row)), false);
    }
    atf.toast(`${i + 1} of ${srch.results.length}: ${r.chapter}${srch.results.length > 1 ? ' · ctrl-j ctrl-k the next, previous · S the list' : ''}`);
    detail.focus({ preventScroll: true });
  }
  srchInput.addEventListener('input', runSearch);
  srchInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'j' || e.key === 'k')) return e.preventDefault(), moveSearch(e.key === 'j' ? 1 : -1);
    const k = { ArrowDown: () => moveSearch(1), ArrowUp: () => moveSearch(-1), Enter: () => goResult(srch.i), Escape: () => closeSearch() }[e.key];
    if (k) e.preventDefault(), k();
  });

  // ---------- back and forward ----------
  // A jump (an entry picked, a link followed, ⏎ in the peek, u, the whole review switched)
  // records the place it leaves: the entry, the whole review or not, the scroll, the cursor.
  // Moving in the list (j k) and scrolling are not jumps. One list per review.
  const hist = { back: [], fwd: [] };
  const placeNow = () => ({ sel, whole, top: Math.round(detail.scrollTop), y: cursorY == null ? null : Math.round(cursorY) });
  const samePlace = (a, b) => a && b && a.sel === b.sel && a.whole === b.whole && Math.abs(a.top - b.top) < 40;
  function recordPlace() {
    if (!data?.model || restoring) return;
    const h = placeNow();
    if (!samePlace(hist.back.at(-1), h)) hist.back.push(h);
    if (hist.back.length > 100) hist.back.shift();
    hist.fwd.length = 0;
    syncNav();
  }
  function syncNav() {
    btnBack.disabled = !hist.back.length;
    btnFwd.disabled = !hist.fwd.length;
  }
  function goPlace(p) {
    closePeek(false);
    whole = Boolean(p.whole);
    btnWhole.sync();
    sel = itemExists(p.sel) ? p.sel : 'overview';
    if (cur) (lastSel[cur.id] = sel), store.set('sel', lastSel);
    spyQuiet = performance.now() + 500;
    drawExplorer();
    drawDetail(false);
    detail.scrollTop = p.top ?? 0;
    cursorY = p.y;
    showCursor();
    savePos();
    detail.focus({ preventScroll: true });
  }
  function navBack() {
    // (the place left now: the same as the last one recorded when nothing moved since)
    let p = hist.back.pop();
    if (p && samePlace(p, placeNow())) p = hist.back.pop() ?? p;
    if (!p) return atf.toast('nothing to go back to');
    hist.fwd.push(placeNow());
    goPlace(p);
    syncNav();
  }
  function navForward() {
    const p = hist.fwd.pop();
    if (!p) return atf.toast('nothing to go forward to');
    hist.back.push(placeNow());
    goPlace(p);
    syncNav();
  }
  // the mouse's back and forward buttons, over the review
  root.addEventListener('mouseup', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    e.stopPropagation();
    e.button === 3 ? navBack() : navForward();
  });
  // (a dismissed finding is under Dismissed, and still there for a link to it)
  const itemExists = (id) => sections().some((s) => s.items.some((x) => x.id === id)) || (/^finding:\d+$/.test(id) && Boolean(list(A(), 'findings')[+id.slice(8)]));

  function select(id, { focusUnit = null, focusLine = null, record = true } = {}) {
    if (record) recordPlace();
    if (whole && !/^(group:|ungrouped|overview)/.test(id)) whole = false;
    const before = shownPage();
    sel = id;
    if (cur) (lastSel[cur.id] = id), store.set('sel', lastSel);
    savePos();
    drawExplorer();
    const page = shownPage();
    spyQuiet = performance.now() + 500; // the scroll below is ours, not the reader's
    let at = null; // where the cursor goes: the entry's first line, or the hunk's
    if (page.startsWith('page:')) {
      // a page of several entries: drawn once, then scrolled to the one selected
      if (page !== before) drawDetail(false);
      at = detail.querySelector(`[data-anchor="${CSS.escape(id)}"]`);
      toMiddle(at);
    } else (drawDetail(), (at = detail.firstElementChild));
    if (focusUnit) {
      const find = () => detail.querySelector(`[data-unit="${CSS.escape(focusUnit)}"]`);
      const lineIn = (x) => x?.querySelector(`td.fr-num[data-side="${focusLine.side}"][data-line="${focusLine.line}"]`);
      // its line hidden with the whitespace changes: that hunk shows them
      if (noSpace && focusLine && find()?.querySelector('.fr-space-note') && !lineIn(find()) && !spaceShown.has(focusUnit)) spaceShown.add(focusUnit), drawDetail(false);
      const h = find();
      if (h) toMiddle(h), h.classList.add('fr-flash'), setTimeout(() => h.classList.remove('fr-flash'), 1200), (at = h);
      if (h?.matches('.fr-hunk')) curUnit = focusUnit;
      // a line of it (a comment's): the cursor on that line, in the middle
      const row = focusLine && lineIn(h)?.closest('tr');
      if (row) toMiddle(row), (at = row);
    }
    cursorTo(at);
  }

  // ---------- links between parts of the review ----------
  /** A link's target: {id} an entry of the list, {unit} a hunk (or a file without hunks), or null. */
  function resolveLink(kind, key) {
    const a = A();
    const m = M();
    const find = (k, field) => list(a, k).findIndex((x) => String(x?.[field] ?? '') === key);
    let i;
    switch (kind) {
      case 'finding':
        return (i = find('findings', 'id')) >= 0 ? { id: `finding:${i}` } : null;
      case 'group':
        return (i = m.groups.findIndex((g) => g.gid === key)) >= 0 ? { id: `group:${i}` } : null;
      case 'design':
        return (i = find('design', 'type')) >= 0 ? { id: `design:${i}` } : null;
      case 'name':
        return (i = find('names', 'name')) >= 0 ? { id: `name:${i}` } : null;
      case 'contract':
        return (i = find('contracts', 'name')) >= 0 ? { id: `contract:${i}` } : null;
      case 'hunk': {
        const u = [...unitMap.values()].find(({ f, h }) => (h ? h.id : f.id) === key);
        return u ? { unit: u.h ? u.h.key : u.f.key } : null;
      }
    }
    return null;
  }
  /** A link followed: there in the review. */
  function go(kind, key) {
    const r = resolveLink(kind, key);
    if (!r) return atf.toast(`#${kind}:${key}: not in this review`, true);
    if (r.id) return select(r.id);
    const { f } = unitMap.get(r.unit);
    const gi = M().groups.findIndex((g) => g.units.includes(r.unit));
    select(gi >= 0 ? `group:${gi}` : `file:${f.repo}/${f.file}`, { focusUnit: r.unit });
  }

  /** Markdown, sanitized by the cockpit; links to parts of the review and hunk ids work. */
  function md(text, cls = '') {
    const node = atf.render.markdown(withFigureSettings(text));
    if (cls) node.classList.add(cls);
    const repos = repoNames();
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (!walker.currentNode.parentElement.closest('a, pre')) texts.push(walker.currentNode);
    for (const t of texts) {
      const s = t.data;
      const parts = [];
      let last = 0;
      for (const m of s.matchAll(HUNK_ID)) {
        if (!repos.has(m[1])) continue;
        parts.push(s.slice(last, m.index), el('a', { href: `#hunk:${m[0]}`, class: 'fr-link' }, m[0]));
        last = m.index + m[0].length;
      }
      if (parts.length) t.replaceWith(...parts, s.slice(last));
    }
    for (const a of node.querySelectorAll('a[href^="#"]')) if (/^#[a-z]+:/.test(a.getAttribute('href'))) a.classList.add('fr-link');
    node.addEventListener(
      'click',
      (e) => {
        const a = e.target.closest('a[href^="#"]');
        const m = a && /^#([a-z]+):(.+)$/.exec(decodeURIComponent(a.getAttribute('href')));
        if (!m) return;
        e.preventDefault();
        e.stopPropagation();
        // a link: in the peek, where the reader is; ⌘-click (ctrl): there at once
        if (e.metaKey || e.ctrlKey) return go(m[1], m[2]);
        const t = linkTarget(m[1], m[2], a.textContent.trim());
        if (t) openPeek([t]);
        else atf.toast(`#${m[1]}:${m[2]}: not in this review`, true);
      },
      true,
    );
    return node;
  }

  // ---------- the code, with what is said about it ----------
  /** The layer a note belongs to, as fr's f shows or hides it: agent, fr, coverage, analysis, comments, questions. */
  const layerOf = (c) => (c.layer === 'questions' ? 'questions' : c.source === 'fr' ? (c.layer === 'coverage' || c.layer === 'analysis' ? c.layer : 'fr') : 'agent');
  const COVERAGE_KINDS = new Set(['covered', 'not-covered', 'partly-covered', 'branch-not-taken', 'coverage-stale']);
  const ANALYSIS_KINDS = new Set(['analysis', 'analysis-stale']);
  const signalLayerOf = (s) => (COVERAGE_KINDS.has(s.kind) ? 'coverage' : ANALYSIS_KINDS.has(s.kind) ? 'analysis' : 'fr');
  const calloutClass = (c) => `fr-callout fr-from-${c.layer === 'questions' ? 'questions' : c.source} fr-level-${c.level} fr-l-${layerOf(c)}`;
  /** A note in the code, and the questions asked on it (with their answers) under it. */
  const calloutView = (c) => (c.anchor?.kind === 'explanation' ? [dialogueView({ i: c.anchor.i })] : [noteKeyed(calloutBox(c), c.key), ...qaUnder(c.key)]);
  /** A note marked with its key: A on a line of it asks on the note (askAtCursor). */
  const noteKeyed = (box, key) => ((box.dataset.note = key), box);
  function calloutBox(c) {
    const open = c.anchor && el('a', { class: 'fr-link fr-open', href: '#', onclick: (e) => (e.preventDefault(), select(`${c.anchor.kind}:${c.anchor.i}`)) }, 'open');
    const finding = c.anchor?.kind === 'finding' && !/:also:/.test(c.key);
    const what = finding || c.anchor?.kind === 'ghost' || c.anchor?.kind === 'test' ? c.anchor.kind : null;
    // like a finding the reviewer dismissed: folded to its head until opened
    const like = c.like ? el('a', { class: 'fr-link fr-like-toggle', href: '#', onclick: (e) => (e.preventDefault(), box.classList.toggle('fr-folded')) }, likeText(c.like)) : null;
    const box = el(
      'div',
      { class: `${calloutClass(c)}${c.like ? ' fr-like fr-folded' : ''}` },
      el('div', { class: 'fr-callout-head' }, badge(c.label), like ? [' ', like] : null, c.found_by ? el('span', { class: 'meta' }, ` found by ${c.found_by}`) : null, el('span', { class: 'fr-grow' }), open, askLink((a) => askOnNote(a, c.key, { side: c.side, n: c.to })), what ? dismissButton(what, c.anchor.i) : null, fbButton(() => ({ about: c.about ?? `${c.source}:note`, line: { side: c.side, n: c.to } }))),
      el('div', { class: 'fr-callout-body' }, c.question ? el('div', { class: 'fr-question' }, el('span', { class: 'fr-q' }, 'Q'), ' ', c.question) : null, c.md ? md(c.text) : el('div', { class: 'fr-text' }, c.text), c.ref ? refBlock(c.ref) : null, finding ? resolutionBox(resolutionOfFinding(c.anchor.i)) : null, finding ? dismissBanner({ $proposed: list(A(), 'findings')[c.anchor.i]?.$proposed }) : null),
    );
    return box;
  }
  // ---------- resolutions: how each issue of the round before was resolved (src/resolutions.mjs) ----------
  const RESOLUTION_STATE = { resolved: 'resolved', partly: 'partly resolved', not: 'not resolved', obsolete: 'obsolete' };
  const RESOLUTION_CLASS = { resolved: 'fr-b-low', partly: 'fr-b-medium', not: 'fr-b-high', obsolete: 'fr-b-info' };
  const resolutionOfFinding = (i) => (M().resolutions ?? []).find((x) => x.kind === 'finding' && x.current && x.findingIndex === i) ?? null;
  const resolutionOfThread = (id) => (M().resolutions ?? []).find((x) => x.kind === 'thread' && x.id === id) ?? null;
  /** As the list has them: what waits for the reviewer's verdict first. */
  const resolutionsInOrder = () => [...(M().resolutions ?? [])].sort((x, y) => Boolean(x.verdict) - Boolean(y.verdict));
  /**
   * The reviewer's verdict on a resolution (null: taken back): shown at once, then written
   * (reading the whole review again for it takes seconds when it is large). Decided on its
   * page, the next one still to decide is selected: the one after it, else the first.
   */
  async function decideResolution(key, v, reason = '') {
    const waiting = resolutionsInOrder().filter((x) => !x.verdict || x.key === key);
    const x = (M().resolutions ?? []).find((y) => y.key === key);
    if (!x) return;
    const why = reason.trim();
    x.verdict = v ? { verdict: v, ...(why ? { reason: why } : {}) } : null;
    const at = waiting.indexOf(x);
    const next = v && !whole && sel === `resolution:${key}` ? (waiting[at + 1] ?? waiting[0]) : null;
    if (next && next !== x) select(`resolution:${next.key}`);
    else showResolution(x);
    detail.focus({ preventScroll: true }); // (the button that had it is gone)
    const r = await post('resolution-verdict', { key, verdict: v, reason }, { reload: false });
    if (!r) return load(); // what the file says
    // a thread of the reviewer's: resolved with it, or open again
    const c = r.comment && M()?.state.comments.find((y) => y.id === r.comment.id);
    if (c) Object.assign(c, r.comment), showResolution((M().resolutions ?? []).find((y) => y.key === key));
  }
  /** A resolution (and its thread) brought up to date where it shows, and the list. */
  function showResolution(x) {
    if (!x) return;
    const c = x.kind === 'thread' ? M().state.comments.find((y) => y.id === x.id) : null;
    if (c)
      for (const b of detail.querySelectorAll(`[data-comment="${CSS.escape(c.id)}"]`)) {
        const now = commentView(c);
        if (sel === `resolution:${x.key}` && !whole) now.classList.remove('fr-folded');
        b.replaceWith(now);
      }
    else for (const b of detail.querySelectorAll(`[data-resolution="${CSS.escape(x.key)}"]`)) b.replaceWith(resolutionBox(x, { head: Boolean(b.querySelector(':scope > .fr-callout-head')) }));
    drawExplorer();
  }
  /** The hunks a resolution cites that changed since the round it looks back at. */
  function resolutionUnits(x) {
    const changed = new Set((M().state.rounds ?? []).find((r) => r.n === x.round)?.changed ?? []);
    return [...new Set(list(A().resolutions?.[x.i], 'refs').flatMap((r) => resOf(r)?.units ?? []))].filter((u) => changed.has(u));
  }
  /** The hunks changed since the last round that no resolution cites. */
  function restUnits() {
    const cited = new Set((M().resolutions ?? []).flatMap(resolutionUnits));
    return (lastRound()?.changed ?? []).filter((u) => !cited.has(u));
  }
  /** The round the page's hunks are compared with (a resolution's page, the other changes), or null. */
  function pageRound() {
    if (whole) return null;
    if (sel === 'resolved-rest') return lastRound()?.n ?? null;
    const k = /^resolution:(.+)$/.exec(sel ?? '')?.[1];
    return k ? ((M()?.resolutions ?? []).find((x) => x.key === k)?.round ?? null) : null;
  }
  /** What a hunk is compared with now: the comparison, or null (the base). */
  function cmpOf(unit) {
    const n = pageRound();
    if (n == null) return compared.get(unit) ?? null;
    const at = chosen.has(unit) ? chosen.get(unit) : n;
    const c = at == null ? null : sinceRound.get(`${at} ${unit}`);
    return c && !c.then ? c : null;
  }
  /** Reads a comparison with round n once (q: the rest of the request). → it, or its promise. */
  function readSince(n, key, q) {
    const k = `${n} ${key}`;
    if (!sinceRound.has(k)) {
      const p = atf.fetch(`compare?${qs()}&n=${n}&${q}`).catch((e) => ({ n, error: e.message }));
      sinceRound.set(k, p);
      p.then((c) => sinceRound.get(k) === p && sinceRound.set(k, c));
    }
    return sinceRound.get(k);
  }
  /** Draws with a comparison: at once when it was read, else when it comes. */
  function whenRead(c, n, file, draw) {
    const slot = el('div', { class: 'fr-since-slot' });
    if (!c?.then) return slot.append(draw(c)), slot;
    slot.append(el('div', { class: 'meta fr-cmp-note' }, `${file}: comparing with round ${n}…`));
    c.then((got) => slot.isConnected && (slot.replaceChildren(draw(got)), showCursor()));
    return slot;
  }
  /** A hunk on a resolution's page: what changed in it since the round, to be marked reviewed there. */
  function sinceHunk(unit, n, opts = {}) {
    const u = unitMap.get(unit);
    const at = chosen.has(unit) ? chosen.get(unit) : n;
    return whenRead(u?.h && at != null ? readSince(at, unit, `unit=${unit}`) : null, at, u?.f.file ?? '', () => unitView(unit, opts));
  }
  /** Cited code in no hunk changed since the round: what changed in those lines since (a change undone has no hunk), else the code. */
  function sinceRef(r, n) {
    const res = resOf(r);
    const code = () => refBlock(res, r, { units: false });
    if (!res?.ok || res.external || res.side === 'old' || res.units?.length || res.from == null) return code();
    return whenRead(readSince(n, `${res.repo}/${res.file}:${res.from}-${res.to}`, new URLSearchParams({ repo: res.repo, file: res.file, from: res.from, to: res.to })), n, res.file, (c) =>
      c?.lines
        ? el('div', { class: 'fr-ref' }, el('div', { class: 'fr-hunk-head' }, whereEl(res, null, 'fr-path'), badge(`round ${n} → now`, 'fr-b-medium'), el('span', { class: 'meta' }, 'as the base has it now: no hunk to review')), el('div', { class: 'fr-table-wrap' }, hunkTable(atf, { file: res.file, repo: res.repo }, c, { layout })))
        : code(),
    );
  }
  function restView() {
    const n = lastRound()?.n;
    const units = restUnits();
    if (!units.length) return el('p', { class: 'meta' }, 'No other hunk changed since the round.');
    return el('div', { class: 'fr-doc' }, h2(`Other changes since round ${n}`), el('p', { class: 'meta' }, 'The hunks changed since the round that no resolution cites, each compared with the round.'), el('div', { class: 'fr-meta' }, el('span', { class: 'meta' }, progressText(units)), el('span', { class: 'fr-grow' }), markButton(units, 'All reviewed', 'V')), units.map((u) => sinceHunk(u, n)));
  }
  function resolutionLabel(x) {
    if (x.kind === 'finding') return firstLine(x.finding?.note) || human(x.finding?.kind ?? x.id);
    const c = M().state.comments.find((y) => y.id === x.id);
    return c ? `${c.$mine ? '' : `${c.author.name}: `}${firstLine(c.text)}` : `thread ${x.id}`;
  }
  /**
   * The agent's resolution, with the reviewer's verdict: confirm, reopen (why, for the next
   * round); taken back. On a thread they own, that resolves it, or opens it again.
   */
  function resolutionBox(x, { head = true } = {}) {
    if (!x) return null;
    const ra = A().resolutions?.[x.i] ?? {};
    const verdict = (v, reason = '') => decideResolution(x.key, v, reason);
    const bar = el('div', { class: 'fr-res-verdict' });
    const v = x.verdict;
    if (v) bar.append(el('b', { class: v.verdict === 'confirmed' ? 'fr-res-ok' : 'fr-res-no' }, v.verdict === 'confirmed' ? '✓ You confirmed it' : '✗ You reopened it'), v.reason ? ` · ${v.reason}` : '', el('span', { class: 'fr-grow' }), el('button', { class: 'btn', onclick: () => verdict(null) }, 'Take back'));
    else {
      const reopen = el('button', { class: 'btn', title: 'not resolved as it says: the next round looks again' }, 'Reopen…');
      reopen.onclick = () => {
        const why = whyField({ placeholder: 'Why not (optional, for the next round); Enter', onsend: () => verdict('reopened', why.text()), oncancel: () => why.replaceWith(reopen) });
        reopen.replaceWith(why);
        why.focus();
      };
      bar.append(el('span', { class: 'meta' }, x.kind === 'thread' ? 'Confirm resolves the thread, if it is yours' : 'The agent says so: is it?'), el('span', { class: 'fr-grow' }), el('button', { class: 'btn primary', onclick: () => verdict('confirmed') }, 'Confirm'), reopen);
    }
    return el(
      'div',
      { class: `fr-resolution${v ? ` fr-verdict-${v.verdict}` : ''}`, dataset: { resolution: x.key } },
      head ? el('div', { class: 'fr-callout-head' }, badge(RESOLUTION_STATE[x.state] ?? x.state, RESOLUTION_CLASS[x.state]), el('span', { class: 'meta' }, ` since round ${x.round}, the agent says`)) : null,
      md(x.how),
      // on its page, the changes are below; elsewhere: where they are, and the way there
      !whole && sel === `resolution:${x.key}`
        ? null
        : list(ra, 'refs').length
          ? el('div', { class: 'fr-res-refs meta' }, list(ra, 'refs').map((r) => [whereEl(resOf(r), r, 'fr-where', true), ' ']), el('a', { class: 'fr-link', href: '#', onclick: (e) => (e.preventDefault(), select(`resolution:${x.key}`)) }, 'see the change'))
          : null,
      bar,
    );
  }
  /** On a resolution's page: the hunks that changed for it since the round, to review there; the rest it cites. */
  function resolutionChanges(x) {
    const refs = list(A().resolutions?.[x.i], 'refs');
    const units = resolutionUnits(x);
    const others = refs.filter((r) => !(resOf(r)?.units ?? []).some((u) => units.includes(u)));
    // (the thread or finding is above already, with this resolution)
    const without = x.kind === 'thread' ? { comment: x.id } : x.current ? { note: `finding:${x.findingIndex}` } : {};
    return [
      units.length ? [el('h3', {}, `What changed since round ${x.round}`), units.length > 1 ? el('div', { class: 'fr-meta' }, el('span', { class: 'meta' }, progressText(units)), el('span', { class: 'fr-grow' }), markButton(units, 'All reviewed', 'V')) : null, units.map((u) => sinceHunk(u, x.round, { without }))] : null,
      others.length ? [el('h3', {}, units.length ? 'It also cites' : 'The code it cites'), others.map((r) => sinceRef(r, x.round))] : null,
    ];
  }
  /** A resolution's page: the earlier finding (as the round had it) or the thread, then the resolution. */
  function resolutionView(key) {
    const x = (M().resolutions ?? []).find((y) => y.key === key);
    if (!x) return el('p', { class: 'meta' }, 'No such resolution any more: the annotations changed.');
    const f = x.finding;
    const ref = f?.ref;
    const c = x.kind === 'thread' ? M().state.comments.find((y) => y.id === x.id) : null;
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge(RESOLUTION_STATE[x.state] ?? x.state, RESOLUTION_CLASS[x.state]), ' ', x.kind === 'finding' ? human(f?.kind ?? 'finding') : 'thread'),
      x.kind === 'finding'
        ? [
            el('div', { class: 'fr-meta' }, el('span', { class: 'meta' }, `the finding of round ${x.round}${ref?.repo ? `, at ${ref.repo}/${ref.file}${ref.lines ? `:${ref.side === 'old' ? '-' : ''}${ref.lines}` : ''}` : ''}`), x.current ? el('a', { class: 'fr-link fr-open', href: '#', onclick: (e) => (e.preventDefault(), select(`finding:${x.findingIndex}`)) }, 'still listed: open it') : null),
            f ? el('div', { class: 'fr-earlier' }, md(f.note)) : el('p', { class: 'meta' }, `fr does not have finding ${x.id}: no earlier round's annotations have it.`),
          ]
        : c
          ? (() => {
              const b = commentView(c); // (its resolution under it; opened, though resolved)
              b.classList.remove('fr-folded');
              return b;
            })()
          : el('p', { class: 'meta' }, `No thread ${x.id} in the review.`),
      x.kind === 'thread' ? null : el('h3', {}, 'How it was resolved'),
      x.kind === 'thread' ? null : resolutionBox(x, { head: false }),
      resolutionChanges(x),
    );
  }
  /**
   * A comment, or a thread (src/threads.mjs): who started it, its state, what it needs from
   * the reviewer, how it stands against GitLab; its text and replies; reply, resolve (the
   * owner: take over first), edit and delete what is the reviewer's. A resolved thread is
   * folded to its head, as GitLab does.
   */
  function commentView(c) {
    const box = el('div', { class: `fr-callout fr-from-comment fr-l-${c.$mine === false ? 'threads' : 'comments'}${c.status === 'resolved' ? ' fr-thread-resolved fr-folded' : ''}`, dataset: { comment: c.id } });
    const body = c.md ? md(c.text) : el('div', { class: 'fr-text' }, c.text); // the agent's and the field's: Markdown
    const twice = (label, run, title) => {
      let armed = false;
      const a = el('a', { class: 'fr-link fr-open', href: '#', title }, label);
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (!armed) return (armed = true), (a.textContent = `${label}? click again`), setTimeout(() => ((armed = false), (a.textContent = label)), 3000);
        run();
      });
      return a;
    };
    const link = (label, run, title = '') => el('a', { class: 'fr-link fr-open', href: '#', title, onclick: (e) => (e.preventDefault(), run(e)) }, label);
    const mine = c.$mine !== false;
    const edit = mine ? link('edit', () => body.replaceWith(editor(c.text, (t) => post('comment-edit', { id: c.id, text: t }), 'Save', { edit: c.id, instead: body }))) : null;
    const del = mine ? twice('delete', () => post('comment-delete', { id: c.id }), (c.links ?? []).some((l) => l.kind === 'gitlab') ? 'delete it (the coordinator deletes it on GitLab too, once you confirm)' : 'delete the comment (click twice)') : null;
    const resolved = c.status === 'resolved';
    const resolve = c.resolvable === false
      ? null
      : resolved
      ? link('reopen', () => post('thread-status', { id: c.id, status: 'open' }))
      : c.$owner
        ? twice(`take over and resolve`, async () => (await post('thread-take', { id: c.id }, { reload: false })) && post('thread-status', { id: c.id, status: 'resolved' }), `${c.$owner} owns this thread: you become responsible for it, and resolve it`)
        : link('resolve', () => post('thread-status', { id: c.id, status: 'resolved' }), c.status === 'addressed' ? 'verified: resolve it' : 'resolve it');
    const replies = el('div', { class: 'fr-replies' });
    const reply = link('reply', () => replies.append(editor('', (t) => post('reply', { id: c.id, text: t }), 'Reply', { placeholder: 'Your reply.' })));
    const who = c.$mine === false ? el('b', { class: 'fr-thread-who' }, ` ${c.author.name}`) : null;
    const head = el(
      'div',
      { class: 'fr-callout-head' },
      badge((c.replies ?? []).length || c.$mine === false ? 'thread' : 'comment'),
      who,
      c.by === 'agent' ? el('span', { class: 'meta' }, ' written by the agent') : null,
      c.status === 'addressed' ? badge(`addressed${c.resolvedBy?.name ? ` by ${c.resolvedBy.name}` : ''}: to verify`, 'fr-b-medium') : resolved ? badge('resolved', 'fr-b-low') : null,
      c.$needs && c.status !== 'addressed' ? badge(c.$needs, 'fr-b-medium') : null,
      c.resolvable === false ? null : c.$owner ? el('span', { class: 'meta' }, ` ${c.$owner} resolves it`) : c.$mine === false ? el('span', { class: 'meta' }, ' yours to resolve') : null,
      SYNC_BADGE[c.$sync] ? badge(SYNC_BADGE[c.$sync], 'fr-b-info') : null,
      gitlabUrl(c) ? el('a', { class: 'fr-link fr-open', href: gitlabUrl(c), target: '_blank', rel: 'noopener', title: 'open it on GitLab' }, 'GitLab ↗') : null,
      c.loc?.outdated ? el('span', { class: 'meta' }, ' outdated: its line is gone') : c.loc?.moved ? el('span', { class: 'meta' }, ' its line moved') : null,
      resolved ? link('show', () => box.classList.toggle('fr-folded')) : null,
      el('span', { class: 'fr-grow' }),
      reply,
      resolve,
      edit,
      del,
    );
    for (const r of c.replies ?? []) {
      const rb = r.md ? md(r.text) : el('div', { class: 'fr-text' }, r.text);
      replies.append(
        el(
          'div',
          { class: 'fr-reply', dataset: { reply: r.id } },
          el(
            'div',
            { class: 'fr-reply-head' },
            el('b', {}, r.$mine ? 'You' : r.author?.name ?? '?'),
            r.by === 'agent' ? el('span', { class: 'meta' }, ' written by the agent') : null,
            el('span', { class: 'meta' }, ` ${whenText(r.edited ?? r.at)}${r.edited ? ' (edited)' : ''}`),
            SYNC_BADGE[r.$sync] ? [' ', badge(SYNC_BADGE[r.$sync], 'fr-b-info')] : null,
            el('span', { class: 'fr-grow' }),
            r.$mine ? [link('edit', () => rb.replaceWith(editor(r.text, (t) => post('reply-edit', { id: c.id, reply: r.id, text: t }), 'Save', { edit: `${c.id}/${r.id}`, instead: rb }))), twice('delete', () => post('reply-delete', { id: c.id, reply: r.id }))] : null,
          ),
          rb,
        ),
      );
    }
    box.append(head, el('div', { class: 'fr-thread-body' }, body, replies, resolutionBox(resolutionOfThread(c.id))));
    return box;
  }
  /** Where a thread is on GitLab (the coordinator linked it), or null. */
  const gitlabUrl = (c) => (c.links ?? []).find((l) => l.kind === 'gitlab' && l.url)?.url ?? null;

  /** Asks about a note: the field under it; the question shows there, with its answer. */
  function askOnNote(a, key, line = null) {
    const note = a.closest('.fr-callout, .fr-note');
    const u = unitMap.get(a.closest('.fr-hunk')?.dataset.unit);
    const where = u ? { repo: u.f.repo, file: u.f.file, ...(u.h ? { hunk: u.h.key } : {}) } : {};
    askField(note, { callout: key, ...where }, { ...where, ...(line?.n != null ? { line } : {}), text: textOf(note), group: groupOfSel() });
  }
  /** A note shown under a hunk, and the questions asked on it. */
  const noteView = (n) => [noteKeyed(noteBox(n), `${n.kind}:${n.i}`), ...qaUnder(`${n.kind}:${n.i}`)];
  /** A note shown under a hunk (a finding, an unchanged caller or a test's intent not at a line). */
  function noteBox(n) {
    const a = A();
    if (n.kind === 'finding') {
      const f = list(a, 'findings')[n.i] ?? {};
      return el('div', { class: 'fr-note' }, el('div', { class: 'fr-callout-head' }, badge(f.kind || 'finding', f.$like ? 'fr-b-info' : 'fr-b-agent'), ' ', whereEl(n.res, f.ref), el('span', { class: 'fr-grow' }), openLink(`finding:${n.i}`), askLink((a) => askOnNote(a, `finding:${n.i}`)), dismissButton('finding', n.i), fbButton(() => ({ about: `agent:finding${f.kind ? `:${f.kind}` : ''}` }))), f.$like ? el('div', { class: 'fr-like-note meta' }, likeText(f.$like)) : null, md(f.note), codeOf(n.res));
    }
    if (n.kind === 'ghost') {
      const g = list(a, 'ghosts')[n.i] ?? {};
      return el('div', { class: 'fr-note' }, el('div', { class: 'fr-callout-head' }, badge({ broken: 'breaks a caller', unclear: 'caller to check', ok: 'caller still fine' }[g.status] ?? 'caller to check', RISK[g.status] ?? 'fr-b-medium'), ' ', whereEl(n.res, g.ref), el('span', { class: 'fr-grow' }), openLink(`ghost:${n.i}`), askLink((a) => askOnNote(a, `ghost:${n.i}`)), dismissButton('ghost', n.i), fbButton(() => ({ about: `agent:ghost${g.status ? `:${g.status}` : ''}` }))), md(g.why), codeOf(n.res));
    }
    const t = list(a, 'tests')[n.i] ?? {};
    return el(
      'div',
      { class: 'fr-note' },
      el('div', { class: 'fr-callout-head' }, badge('test intent'), ' ', el('b', {}, t.name ?? where(n.res, t.ref)), el('span', { class: 'fr-grow' }), openLink(`test:${n.i}`), askLink((a) => askOnNote(a, `test:${n.i}`)), fbButton(() => ({ about: 'agent:test' }))),
      t.behaviour ? el('div', { class: 'fr-asserts' }, el('span', { class: 'meta' }, 'verifies '), md(t.behaviour)) : null,
      t.gaps ? el('div', { class: 'fr-asserts' }, el('span', { class: 'meta' }, 'not verified '), md(t.gaps)) : null,
      t.asserts ? el('div', { class: 'fr-asserts' }, el('span', { class: 'meta' }, 'asserts '), md(t.asserts)) : null,
    );
  }
  // ---------- reviewing: marks, comments, feedback ----------
  /** Write through the server part (the same state file as fr); then read the review again. */
  async function post(route, body, { reload = true } = {}) {
    if (!cur) return false;
    posts++;
    posting++;
    try {
      const r = await atf.fetch(route, { root: cur.root, review: cur.review, ...body });
      if (r?.stamp) stamp = r.stamp;
      if (reload) await load();
      return r ?? true;
    } catch (e) {
      atf.toast(e.message, true);
      return false;
    } finally {
      posting--;
    }
  }
  function redrawKeep() {
    const t = detail.scrollTop;
    drawExplorer();
    drawDetail(false);
    detail.scrollTop = t;
  }
  /** Hunks reviewed or not: shown at once, then written. */
  async function setMarked(units, on) {
    if (!units?.length || !M()) return;
    for (const u of units) on ? marks.add(u) : marks.delete(u);
    M().state.marks = [...marks];
    showMarks();
    const r = await post('mark', { units, on }, { reload: false });
    if (!r) await load(); // what the file says
  }
  /**
   * What shows whether hunks are reviewed, brought up to date in place: drawing the review
   * again takes a second when it is large. (syncMarks: set on what markButton and
   * progressText make.)
   */
  function showMarks() {
    for (const x of root.querySelectorAll('.fr-marks')) x.syncMarks?.();
    for (const h of root.querySelectorAll('.fr-hunk[data-unit]')) h.classList.toggle('fr-reviewed', marked(h.dataset.unit));
    drawExplorer();
  }
  const synced = (node, sync) => (node.classList.add('fr-marks'), (node.syncMarks = sync), sync(), node);
  function markButton(units, label, key) {
    const on = () => units.length > 0 && units.every(marked);
    const b = el('button', { class: 'fr-markbtn', onclick: (e) => (e.stopPropagation(), setMarked(units, !on())) });
    return synced(b, () => {
      b.classList.toggle('fr-on', on());
      b.title = `${on() ? 'reviewed: click for not reviewed' : 'mark reviewed'} (${key})`;
      b.textContent = on() ? `✓ ${label}` : `○ ${label}?`;
    });
  }

  // the field's keys, shown on its buttons: ⌘⏎ the first, ⇧⌘⏎ and ⌥⌘⏎ the next ones, esc cancels
  const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  const SEND_KEYS = MAC ? ['⌘⏎', '⇧⌘⏎', '⌥⌘⏎'] : ['Ctrl+⏎', 'Ctrl+Shift+⏎', 'Ctrl+Alt+⏎'];
  const withKey = (label, k) => [label, el('kbd', { class: 'fr-key' }, k)];
  const last = lastText(); // typed and not sent
  let openField = null; // the field opened last: {edit, box, keep(), close()}
  addEventListener('pagehide', () => openField?.keep());
  /** Sent: the keys back to the review pane, where the cursor is (the field that had them is gone; a terminal shown may have taken them). */
  const backToCursor = () => setTimeout(() => detail.isConnected && detail.focus({ preventScroll: true }), 150);
  /**
   * A field to write in, Markdown (web/mdedit.mjs: formatted as it will read, or its
   * source): its buttons send it (each with its key), esc closes it. It opens with the last
   * text typed and not sent (lasttext.mjs). edit: what it is an edit of (then only with what
   * was typed there); instead: the node it stands in for, back when it closes.
   */
  function editor(text, onSave, label = 'Save', { more = [], placeholder = 'Your comment.', edit = null, instead = null } = {}) {
    // one field for new text at a time: another opened takes the text along (an edit stays open)
    if (openField && !(openField.edit && openField.box.isConnected)) openField.close();
    const field = markdownField({ el, render: (t) => atf.render.markdown(withFigureSettings(t)), text: last.get(edit) ?? text ?? '', placeholder });
    const ta = { get value() { return field.value(); }, focus: () => field.focus() };
    const me = { edit, keep: () => last.keep(ta.value, edit, text ?? '') };
    /** Takes the field from the page, and only that (a redraw of a large review takes a second). */
    const remove = () => {
      if (openField === me) openField = null;
      if (!box.isConnected) return;
      const up = box.parentElement;
      if (instead) box.replaceWith(instead);
      else if (up.childElementCount === 1 && up.matches('.fr-ask-field')) up.remove();
      else if (up.childElementCount === 1 && up.matches('tr.fr-below > td')) up.parentElement.remove();
      else box.remove();
      showCursor();
    };
    me.close = () => (me.keep(), remove());
    /** Sends it with fn. → was it sent? */
    const send = async (fn) => {
      if (!(await fn(ta.value))) return false;
      last.sent(edit);
      remove();
      backToCursor();
      return true;
    };
    const save = async () => {
      if (!ta.value.trim()) return ta.focus();
      saveBtn.disabled = true;
      if (!(await send(onSave))) saveBtn.disabled = false;
    };
    const cancel = () => (me.close(), detail.focus({ preventScroll: true }));
    const saveBtn = el('button', { class: 'btn', onclick: save }, withKey(label, SEND_KEYS[0]));
    // more ways to send the same text (a line's field: comment, or ask)
    const others = more.map(([l, fn, { disabled = false, title } = {}], i) =>
      el('button', { class: 'btn', disabled, ...(title ? { title } : {}), onclick: async (e) => {
        const b = e.currentTarget;
        if (!ta.value.trim()) return ta.focus();
        b.disabled = true;
        if (!(await send(fn))) b.disabled = false;
      } }, SEND_KEYS[i + 1] ? withKey(l, SEND_KEYS[i + 1]) : l),
    );
    const box = el('div', { class: 'fr-editor' }, field.box, el('div', { class: 'fr-editor-bar' }, saveBtn, others, el('button', { class: 'btn', onclick: cancel }, withKey('Cancel', 'esc'))));
    me.box = box;
    openField = me;
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        const b = e.shiftKey ? others[0] : e.altKey ? others[1] : saveBtn;
        if (b && !b.disabled) b === saveBtn ? save() : b.click();
        else if (b?.title) atf.toast(b.title, true); // greyed: why
      } else if (e.key === 'Escape') e.preventDefault(), cancel();
    });
    setTimeout(() => ta.focus(), 0);
    return box;
  }
  /** A comment on a line: its field opens under the line whose number was clicked. */
  function commentOnLine(td, askFirst = false) {
    const hunk = td.closest('.fr-hunk');
    const u = unitMap.get(hunk?.dataset.unit);
    if (!u?.h) return;
    const side = td.dataset.side;
    const line = Number(td.dataset.line);
    const l = u.h.lines.find(([, , o, n]) => (side === 'old' ? o : n) === line);
    const at = { repo: u.f.repo, file: u.f.file, side, line, quote: l ? l[1] : null, hunk: u.h.key };
    const cols = td.closest('tr').children.length;
    const target = { repo: at.repo, file: at.file, line: { side, n: line }, quote: at.quote ?? undefined, hunk: u.h.key, group: groupOfSel() };
    const comment = (t) => post('comment', { at, text: t });
    const ask = (t) => askAgent(t, { repo: at.repo, file: at.file, side, line, quote: at.quote, hunk: u.h.key }, target);
    td.closest('tr').after(
      el('tr', { class: 'fr-below' }, el('td', { colspan: cols }, askFirst ? editor('', ask, 'Ask the review agent', { more: [coordinatorButton(target), ['Comment', comment]], placeholder: 'A question, or a comment.' }) : editor('', comment, 'Comment', { more: [['Ask the review agent', ask], coordinatorButton(target)], placeholder: 'A comment, or a question.' }))),
    );
  }

  // ---------- asking the agent (the one fr asks, in an atf-web session) ----------
  const groupOfSel = () => {
    const g = /^group:(\d+)$/.exec(sel);
    return g ? M()?.groups[+g[1]]?.gid : undefined;
  };
  /** Sends a question; it shows, waiting, where it was asked until the answer is in the file. */
  async function askAgent(question, at, target) {
    const r = await post('ask', { question, at, target });
    if (!r) return false;
    const a = r.agent ?? {};
    const runs = [a.definition, a.model ? `model ${a.model}` : null].filter(Boolean).join(', ');
    atf.toast(a.started ? `started ${a.name}${runs ? ` (${runs})` : ''} and asked it: it answers in its terminal (below), then here` : `asked ${a.name}: the answer comes in its terminal, then here`);
    // the agent's terminal, the first time: it may ask something itself (a permission)
    if (a.started && a.session) atf.showTerminal(a.session);
    return true;
  }
  /**
   * The coordinator of the plan (ATF's, atf.askCoordinator): the question typed into its
   * terminal, with where it was asked; it answers there. Not kept in the review: the review
   * agent's answers are, the coordinator's are a conversation.
   */
  function coordinatorButton(target) {
    const p = atf.currentPlan?.();
    const tip = !atf.askCoordinator ? 'this atf-web cannot ask the coordinator' : !p?.coordinator ? p?.tip || 'the plan has no coordinator running here' : null;
    return ['Ask the coordinator', (t) => askCoordinator(t, target), tip ? { disabled: true, title: tip } : { title: `type it into ${p.coordinator}, the coordinator of ${p.title}; it answers in its terminal` }];
  }
  async function askCoordinator(question, target) {
    try {
      const { text } = await atf.fetch('coordinator-text', { root: cur.root, review: cur.review, question, target: target ?? null });
      return Boolean(atf.askCoordinator(text));
    } catch (e) {
      atf.toast(e.message, true);
      return false;
    }
  }
  /** Its terminal, if it runs. */
  async function showAgent() {
    if (!cur) return;
    try {
      const r = await atf.fetch(`agent?${qs()}`);
      if (r.session) atf.showTerminal(r.session.id);
      else atf.toast(r.sessions ? 'no agent runs for this review yet: ask something first' : 'this atf-web cannot run the agent (it needs workspace sessions)', !r.sessions);
    } catch (e) {
      atf.toast(e.message, true);
    }
  }
  /** A field to ask in, opened after `node`. */
  function askField(node, at, target, label = 'Ask the review agent') {
    // a follow-up goes to the review agent, who answered; a question, to either
    const more = label === 'Ask the review agent' ? [coordinatorButton(target)] : [];
    const box = el('div', { class: 'fr-ask-field' }, editor('', (t) => askAgent(t, at, target), label, { more, placeholder: 'A question.' }));
    node.after(box);
    return box;
  }
  const askLink = (fn) => el('a', { class: 'fr-link fr-open', href: '#', title: 'ask the agent about this', onclick: (e) => (e.preventDefault(), e.stopPropagation(), fn(e.currentTarget)) }, 'ask');
  /** The text of a note or page, as the agent should read it ("what the reviewer reads there"). */
  const textOf = (node) => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('button, .fr-open, .fr-editor, .fr-qa, table.fr-diff').forEach((x) => x.remove());
    const off = el('div', { style: 'position:absolute; left:-100000px; top:0; width:1000px', 'aria-hidden': 'true' }, copy);
    root.append(off);
    const t = copy.innerText.replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);
    off.remove();
    return t;
  };

  /** The questions asked here, each with its answer and the questions asked on that answer. */
  const questionsWhere = (fn) => (M()?.state.questions ?? []).filter(fn);
  /**
   * A question and what followed it, as one note: the question, the review agent's answer (or
   * that it is still to come), then the follow-ups in the order asked, and a way to ask on.
   * One look wherever it shows: under a line, a note, a paragraph, on a page. `start`: {q} a
   * question of the reviewer's (state), or {i} an explanation in the review not asked from it.
   */
  function dialogueView(start, { inPlace = false } = {}) {
    const exps = list(A(), 'explanations');
    const waiting = new Set(M().state.waiting);
    const msgs = [];
    const seen = new Set();
    let pending = false;
    let last = null; // the key a follow-up is asked on: the last answer, else the last question
    let lastText = '';
    const when = (t) => {
      const d = t ? new Date(t) : null;
      return d && !isNaN(d) ? d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    };
    const deleteLink = (what, route, id) => {
      let armed = false;
      const a = el('a', { class: 'fr-link fr-open', href: '#', title: `delete ${what} (click twice)` }, 'delete');
      a.addEventListener('click', (ev) => {
        ev.preventDefault();
        if (!armed) return (armed = true), (a.textContent = 'delete? click again'), setTimeout(() => ((armed = false), (a.textContent = 'delete')), 3000);
        post(route, { id });
      });
      return a;
    };
    const msg = (who, cls, head, ...body) => el('div', { class: `fr-msg ${cls}` }, el('div', { class: 'fr-msg-head' }, el('span', { class: 'fr-who' }, who), ...head), ...body);
    const answer = (e) => msg('Review agent', 'fr-msg-agent', [], el('div', { class: 'fr-msg-body' }, md(e.answer)), e.ref?.$res?.ok ? el('div', { class: 'meta fr-msg-about' }, 'about ', whereEl(e.ref.$res)) : null);
    const quote = (t) => (t ? el('blockquote', { class: 'fr-quote' }, t) : null);
    const follow = (keys) =>
      questionsWhere((y) => keys.includes(y.callout))
        .sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')))
        .forEach(walk);
    function walk(x) {
      if (seen.has(x.id)) return;
      seen.add(x.id);
      const e = x.answer != null ? exps[x.answer] : null;
      msgs.push(
        msg(
          'You',
          'fr-msg-you',
          [el('span', { class: 'meta' }, when(x.at)), el('span', { class: 'fr-grow' }), deleteLink(e ? 'this question and its answer' : 'this question', e ? 'answer-delete' : 'question-delete', e ? e.$id : x.id)],
          // asked on a line of text (or, earlier, on text selected), shown elsewhere than under it: that text
          msgs.length === 0 && !inPlace && x.line == null ? quote(x.prose || x.quote) : null,
          el('div', { class: 'fr-msg-body fr-msg-text' }, md(x.question ?? '')), // written in the Markdown field
        ),
      );
      if (e) msgs.push(answer(e));
      else if (waiting.has(x.id)) {
        pending = true;
        msgs.push(msg('Review agent', 'fr-msg-agent fr-msg-waiting', [], el('div', { class: 'fr-msg-body' }, 'answering in its terminal; the answer shows here once written · ', el('a', { class: 'fr-link', href: '#', onclick: (ev) => (ev.preventDefault(), showAgent()) }, 'show the agent'))));
      }
      last = e ? `explain:${x.answer}` : `asked:${x.id}`;
      lastText = `${x.question}${e ? `\n\nthe answer:\n${e.answer ?? ''}` : ''}`;
      follow([`asked:${x.id}`, ...(e ? [`explain:${x.answer}`] : [])]);
    }
    let id;
    if (start.q) (id = start.q.id), walk(start.q);
    else {
      const e = exps[start.i] ?? {};
      id = `explain:${start.i}`;
      msgs.push(msg('Question', 'fr-msg-you', [el('span', { class: 'fr-grow' }), e.$id ? deleteLink('this question and its answer', 'answer-delete', e.$id) : null], el('div', { class: 'fr-msg-body fr-msg-text' }, md(e.question ?? ''))));
      msgs.push(answer(e));
      last = id;
      lastText = `${e.question ?? ''}\n\nthe answer:\n${e.answer ?? ''}`;
      follow([id]);
    }
    const foot = el('div', { class: 'fr-dialogue-foot' });
    foot.append(el('button', { class: 'btn', onclick: () => askField(foot, { callout: last }, { text: lastText.slice(0, 2000) }, 'Ask a follow-up') }, 'Ask a follow-up'));
    return el(
      'div',
      { class: 'fr-callout fr-from-questions fr-dialogue fr-qa fr-l-questions', dataset: { q: id, note: last } },
      el('div', { class: 'fr-callout-head' }, badge(pending ? 'question · waiting' : 'question', pending ? 'fr-b-medium' : '')),
      msgs,
      foot,
    );
  }
  const qaView = (q, o) => dialogueView({ q }, o);
  /** A question asked on a question or on an answer (any: asked from here or already in the review): shown in that dialogue, not listed on its own. */
  const isFollowUp = (q) => /^(asked:|explain:\d+)/.test(q?.callout ?? '');
  const qaUnder = (key) => questionsWhere((q) => q.callout === key).map(qaView);

  // the feedback key: helped, missing, wrong, unclear, on what is there (fr feedback reads it)
  const pop = el('div', { class: 'fr-pop', hidden: true });
  root.append(pop);
  const closePop = () => (pop.hidden = true);
  /** The popover under what opened it (r: its rectangle), within the review; again when it grows. */
  function placePop(r) {
    const box = root.getBoundingClientRect();
    pop.style.top = `${Math.max(8, Math.min(r.bottom - box.top + 4, box.height - pop.offsetHeight - 8))}px`;
    pop.style.left = `${Math.max(8, Math.min(r.right - box.left - pop.offsetWidth, box.width - pop.offsetWidth - 8))}px`;
  }
  /**
   * The field for a reason or a note: a sentence or a few, wrapped, growing with the text,
   * with room below it for atf-web's vi mode. ⏎ sends; a line break (pasted, vi's o) becomes
   * a space: these are shown on one line. value(): the text.
   */
  function whyField({ placeholder = '', onsend = null, oncancel = null, ongrow = null } = {}) {
    const t = el('textarea', { class: 'fr-input fr-why', rows: 3, placeholder });
    const grow = () => {
      t.style.height = 'auto';
      t.style.height = `${t.scrollHeight + t.offsetHeight - t.clientHeight}px`;
      ongrow?.();
      if (document.activeElement === t) t.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); // (atf-web puts the vi mode at the field's corner when it gets the focus)
    };
    t.addEventListener('input', grow);
    t.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && onsend) e.preventDefault(), e.stopPropagation(), onsend();
      else if (e.key === 'Escape' && oncancel) e.preventDefault(), e.stopPropagation(), oncancel();
      else if (oncancel) e.stopPropagation();
    });
    return Object.assign(t, { text: () => t.value.replace(/\s*\n\s*/g, ' ').trim() });
  }
  function fbButton(targetOf) {
    return el('button', { class: 'fr-fb', title: 'feedback on this: helped, missing here, wrong, unclear (!)', onclick: (e) => (e.stopPropagation(), openFeedback(e.currentTarget, targetOf())) }, '!');
  }
  function feedbackTarget(node, extra = {}) {
    const box = node.closest('.fr-callout, .fr-note') ?? node.closest('.fr-hunk') ?? node.closest('.fr-doc');
    // what was there, as it reads: without the buttons and links beside it
    const copy = box?.cloneNode(true);
    copy?.querySelectorAll('button, .fr-open, .fr-editor').forEach((x) => x.remove());
    // (laid out off screen: innerText of a detached copy runs its cells together)
    let txt = '';
    if (copy) {
      const off = el('div', { style: 'position:absolute; left:-100000px; top:0; width:1200px', 'aria-hidden': 'true' }, copy);
      root.append(off);
      txt = copy.innerText;
      off.remove();
    }
    const t = { text: txt.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000), ...extra };
    const u = unitMap.get(node.closest('.fr-hunk')?.dataset.unit);
    if (u) Object.assign(t, { repo: u.f.repo, file: u.f.file, ...(u.h ? { hunk: u.h.key } : {}) });
    if (u?.h && t.line?.n != null) {
      const l = u.h.lines.find(([, , o, n]) => (t.line.side === 'old' ? o : n) === t.line.n);
      if (l) t.quote = l[1];
    } else delete t.line;
    const g = /^group:(\d+)$/.exec(sel);
    if (g) t.group = M().groups[+g[1]]?.gid;
    return t;
  }
  function openFeedback(btn, extra) {
    const target = feedbackTarget(btn, extra);
    const hints = { helped: 'what it saved you (optional)', missing: 'what should have been said here (optional)', wrong: 'what is wrong about it (optional)', unclear: 'what you had to read twice or ask about (optional)' };
    const from = btn.getBoundingClientRect();
    const note = whyField({ onsend: () => send(), ongrow: () => placePop(from) });
    let verdict = null;
    const send = async () => {
      if (!verdict) return;
      closePop();
      if (await post('feedback', { verdict, note: note.text(), target }, { reload: false })) atf.toast(`feedback recorded: ${verdict}`);
    };
    const choose = (v) => {
      verdict = v;
      for (const b of pop.querySelectorAll('.fr-verdict')) b.classList.toggle('fr-on', b.dataset.v === v);
      note.placeholder = hints[v];
      noteRow.hidden = false;
      placePop(from);
      note.focus();
    };
    const noteRow = el('div', { class: 'fr-pop-note', hidden: true }, note, el('button', { class: 'btn', onclick: send }, 'Send'));
    pop.replaceChildren(
      el('div', { class: 'fr-pop-head meta' }, `feedback on ${target.about}`),
      el('div', { class: 'fr-pop-verdicts' }, ['helped', 'missing', 'wrong', 'unclear'].map((v) => el('button', { class: 'btn fr-verdict', dataset: { v }, onclick: () => choose(v) }, el('kbd', {}, v[0]), ` ${v}`))),
      noteRow,
    );
    const key = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return e.preventDefault(), closePop(), detail.focus();
      if (e.target === note) return;
      const v = { h: 'helped', m: 'missing', w: 'wrong', u: 'unclear' }[e.key];
      if (v) e.preventDefault(), choose(v);
    };
    pop.onkeydown = key;
    pop.hidden = false;
    placePop(from);
    pop.tabIndex = -1;
    pop.focus();
  }
  document.addEventListener('mousedown', (e) => !pop.hidden && !pop.contains(e.target) && closePop());

  const openLink = (id) => el('a', { class: 'fr-link fr-open', href: '#', onclick: (e) => (e.preventDefault(), select(id)) }, 'open');
  const codeOf = (res) => (res?.ok && res.code?.length && !res.units?.length ? codeTable(atf, res.code, res.file) : null);

  const peekHunk = (f, h) => {
    const at = hunkStart(h);
    peek(f.repo, at.side === 'old' ? (f.old ?? f.file) : f.file, at.side, { side: at.side, from: at.n, to: at.n }, [h.key]);
  };
  const editHunk = (f, h) => {
    const at = h ? hunkStart(h) : { side: 'new', n: 1 };
    editAt(f.repo, f.file, at.n, at.side);
  };
  /**
   * A hunk compared with an earlier round instead of the base: only what changed since that
   * round ended (src/rounds.mjs hunkSinceRound); n null: the base again.
   */
  async function compareHunk(unit, n) {
    if (pageRound() != null) {
      chosen.set(unit, n);
      if (n != null) await readSince(n, unit, `unit=${unit}`);
      return redrawAt(unit);
    }
    if (n == null) compared.delete(unit);
    else {
      try {
        compared.set(unit, await atf.fetch(`compare?${qs()}&n=${n}&unit=${unit}`));
      } catch (e) {
        return atf.toast(e.message, true);
      }
    }
    redrawKeep();
    const c = compared.get(unit);
    atf.toast(!c ? 'compared with the base again' : c.error ? c.error : c.none ? `nothing in this hunk changed since round ${n}` : `round ${n} → now: only what changed since`);
  }
  /** d: the next comparison of a hunk: the last round, the one before, … then the base again. */
  function nextCompare(unit) {
    const ns = (M().state.rounds ?? []).map((r) => r.n).reverse();
    if (!ns.length) return atf.toast('no round ended yet: d compares a hunk with an earlier round (fr round <dir> ends one)');
    const now = cmpOf(unit)?.n ?? null;
    compareHunk(unit, now == null ? ns[0] : (ns[ns.indexOf(now) + 1] ?? null));
  }
  /** In a hunk's head: compare it with the base (its change), or with the code as a round ended. */
  function compareSeg(unit) {
    const rs = M().state.rounds ?? [];
    if (!rs.length) return null;
    const now = cmpOf(unit)?.n ?? null;
    const opt = (n, label, title) => el('button', { class: `fr-cmp-btn${now === n ? ' fr-on' : ''}`, title, onclick: (e) => (e.stopPropagation(), now !== n && compareHunk(unit, n)) }, label);
    return el('span', { class: 'fr-cmp', title: 'compare this hunk with (d)' }, opt(null, 'base', 'its change: the base against now'), rs.map((r) => opt(r.n, `round ${r.n}`, `what changed since round ${r.n} ended${r.note ? ` (${r.note})` : ''}`)));
  }

  /** One hunk (or a file without hunks), with its notes; `focus`: lines cited; `without`: {comment, note}, shown elsewhere on the page. */
  function unitView(unit, { focus = null, note = null, without = {} } = {}) {
    const u = unitMap.get(unit);
    if (!u) return el('div', { class: 'meta err' }, `a hunk no longer in the change (${unit})`);
    const { f, h } = u;
    const m = M();
    // since the last round: changed (what changed, on request), or unchanged (folded)
    const changed = sinceChanged();
    const sinceMark = !changed
      ? null
      : changed.has(unit)
        ? badge(`changed since round ${lastRound().n}`, 'fr-b-medium')
        : el('a', { class: 'fr-link meta', href: '#', title: 'show it anyway', onclick: (e) => (e.preventDefault(), e.stopPropagation(), e.currentTarget.closest('.fr-hunk').classList.toggle('fr-open')) }, `unchanged since round ${lastRound().n}`);
    const head = el(
      'div',
      { class: 'fr-hunk-head' },
      el('span', { class: 'fr-path' }, m.single ? f.file : `${f.repo}/${f.file}`),
      el('span', { class: 'fr-hid meta' }, (h ? h.id : f.id) ?? ''),
      h?.header ? el('span', { class: 'fr-hheader meta' }, h.header) : null,
      f.dirty ? el('span', { class: 'fr-dirty' }, '● uncommitted') : null,
      note ? el('span', { class: 'meta' }, note) : null,
      sinceMark,
      el('span', { class: 'fr-grow' }),
      h ? compareSeg(unit) : null,
      ...(h?.signals ?? []).filter((s) => !s.at).map((s) => el('span', { class: `fr-l-${signalLayerOf(s)}`, title: s.text }, badge(s.label, s.level === 'fact' ? 'fr-b-fact' : 'fr-b-fr'))),
      h ? el('button', { class: 'fr-mini fr-notes-toggle', title: 'hide the notes in this hunk, or show them (h)', onclick: (e) => (e.stopPropagation(), toggleHunkNotes(e.currentTarget.closest('.fr-hunk'))) }, 'notes') : null,
      h ? el('button', { class: 'fr-mini', title: 'the whole file, the change in place (p)', onclick: (e) => (e.stopPropagation(), peekHunk(f, h)) }, 'file') : null,
      el('button', { class: 'fr-mini', title: 'open it in your editor (o)', onclick: (e) => (e.stopPropagation(), editHunk(f, h)) }, 'edit'),
      fbButton(() => ({ about: 'hunk' })),
      markButton([unit], 'Reviewed', 'v'),
    );
    if (!h) {
      const what = f.binary ? 'a binary file' : f.status === 'R' ? `renamed from ${f.old}` : f.status === 'D' ? 'deleted' : 'no lines changed';
      return withIntents(unit, el('div', { class: `fr-hunk ${marked(unit) ? 'fr-reviewed' : ''} ${changed && !changed.has(unit) ? 'fr-unchanged' : ''}`, dataset: { unit } }, head, el('div', { class: 'fr-whole meta' }, what), notesOf(unit)));
    }
    const callouts = (m.callouts[h.key] ?? []).filter((c) => c.key !== without.note);
    const comments = m.state.comments.filter((c) => c.id !== without.comment && c.repo === f.repo && c.file === f.file && c.loc && c.loc.line != null);
    // questions asked on a line of this file (not on a note: those go under the note)
    const lineQs = m.state.questions.filter((q) => !q.callout && !q.entry && q.repo === f.repo && q.file === f.file && q.loc?.line != null && !q.loc.outdated);
    const used = new Set();
    const at = (c) => ({ side: c.place?.side ?? c.side, line: c.place?.line ?? c.to });
    const on = (l, side) => (side === 'old' ? l.old : l.new);
    // over a test's method: which test it is
    const hints = testsOf(h.key).map((n) => ({ n, m: methodOf(n, h.key) })).filter((x) => x.m);
    const hinted = new Set();
    // compared with an earlier round (d): its lines changed since; the notes stay, under their lines or below
    const cmp = cmpOf(unit);
    const shownH = cmp?.lines ? { ...h, oldStart: cmp.oldStart, oldCount: cmp.oldCount, newStart: cmp.newStart, newCount: cmp.newCount, lines: cmp.lines } : h;
    const cmpNote = cmp ? el('div', { class: `fr-cmp-note meta${cmp.error ? ' err' : ''}` }, badge(`round ${cmp.n} → now`, 'fr-b-medium'), ' ', cmp.error ?? (cmp.none ? `nothing in this hunk changed since round ${cmp.n}: its change since the base, as before` : `only what changed since round ${cmp.n} ended${cmp.baseMoved ? ' (the base moved since: its own changes show too)' : ''}`)) : null;
    // the whitespace changes hidden (W): the others, with the lines near them and those something is said about
    const about = [...callouts.flatMap((c) => [at(c), { side: c.side, line: c.from, to: c.to }]), ...comments.map((c) => c.loc), ...lineQs.map((q) => q.loc), ...hints.map((x) => x.m), ...(focus?.from != null ? [{ side: focus.side, line: focus.from, to: focus.to }] : [])];
    const said = ([, , o, n]) => about.some((x) => ((l) => l != null && l >= x.line && l <= (x.to ?? x.line))(x.side === 'old' ? o : n));
    const space = noSpace && !cmp ? calm(f, h) : null;
    const spaceOff = space && (space.hidden || space.none) && !spaceShown.has(unit) && !(space.none && focus?.from != null && h.lines.some(said));
    const spaceNote =
      space && (space.hidden || space.none)
        ? el('div', { class: 'fr-space-note meta' }, spaceOff ? (space.none ? `only ${space.endings ? `line endings (${space.endings})` : 'whitespace'} changed: hidden` : `${hiddenText(space)}: hidden`) : 'with its whitespace changes', ' · ', el('a', { class: 'fr-link', href: '#', onclick: (e) => (e.preventDefault(), e.stopPropagation(), spaceOff ? spaceShown.add(unit) : spaceShown.delete(unit), redrawAt(unit)) }, spaceOff ? 'show' : 'hide'))
        : null;
    const drawnH = !spaceOff ? shownH : { ...h, lines: space.none ? [] : nearChanges(space.lines, said) };
    const table = hunkTable(atf, f, drawnH, {
      // (a new or deleted file too: one layout for every file, not one that changes under the reader)
      layout,
      focus,
      cover: coverOf(f),
      above: (l) => hints.filter(({ n, m }) => !hinted.has(n.i) && on(l, m.side) === m.line && hinted.add(n.i)).map(({ n }) => testHint(n)),
      below: (l) => {
        const out = [];
        for (const c of callouts) {
          const p = at(c);
          if (used.has(c.key) || on(l, p.side) !== p.line) continue;
          used.add(c.key);
          out.push(calloutView(c));
        }
        for (const c of comments) if (!used.has(c.id) && on(l, c.loc.side) === c.loc.line) used.add(c.id), out.push(commentView(c));
        for (const q of lineQs) if (!used.has(q.id) && on(l, q.loc.side) === q.loc.line) used.add(q.id), out.push(qaView(q));
        return out;
      },
      marked: (l) => {
        const here = comments.filter((c) => on(l, c.loc.side) === c.loc.line);
        if (here.length) return here.some((c) => c.$mine !== false) ? 'fr-m-comment' : 'fr-m-thread';
        const c = callouts.find((x) => on(l, x.side) != null && on(l, x.side) >= x.from && on(l, x.side) <= x.to);
        return c ? `fr-m-${layerOf(c)}` : null;
      },
    });
    // notes whose line this view does not show: under the hunk, never lost
    const rest = [...callouts.filter((c) => !used.has(c.key)).map(calloutView), ...comments.filter((c) => !used.has(c.id)).map(commentView), ...lineQs.filter((q) => !used.has(q.id) && q.hunk === h.key).map(qaView)];
    return withIntents(unit, el('div', { class: `fr-hunk ${marked(unit) ? 'fr-reviewed' : ''} ${notesOff.has(unit) ? 'fr-notes-off' : ''} ${changed && !changed.has(unit) ? 'fr-unchanged' : ''}`, dataset: { unit } }, head, cmpNote, spaceNote, drawnH.lines.length ? el('div', { class: 'fr-table-wrap' }, table) : null, rest, notesOf(unit)));
  }
  /**
   * The coverage dot of an added line (JaCoCo, as fr shows it): null when the file has no
   * report, or the report is older than the file (its lines may have moved: fr says so).
   */
  const coverOf = (f) => {
    const c = f.coverage;
    if (!c || c.stale) return null;
    return (l) => {
      const state = c.lines[l.new];
      if (!state) return null;
      const b = c.branches[l.new];
      const title =
        state === 'covered' ? 'covered: a test runs this line (JaCoCo)'
        : state === 'partly' ? `partly covered: ${b ? `${b.missed} of ${b.missed + b.taken} branches` : 'some branches'} not taken by any test (JaCoCo)`
        : 'not covered: no test runs this line (JaCoCo)';
      return { state, title };
    };
  };
  /** Where a JVM file's coverage comes from (its service's JaCoCo reports, as fr's service heading says), or that there is none. */
  const coverageNote = (f) => {
    const r = M().repos.find((x) => x.name === f.repo)?.coverage;
    // (a test is not what coverage measures)
    if (!r || !/\.(java|kt|groovy|scala)$/.test(f.file) || /(^|\/)src\/(test|it|integrationTest)\/|(Test|Tests|Spec|IT)\.\w+$/.test(f.file)) return null;
    if (!r.reports) return el('span', { class: 'meta fr-l-coverage', title: 'no JaCoCo report in this service: build it with JaCoCo to see which changed lines a test runs' }, 'no coverage report');
    const h = Math.max(0, Date.now() - r.newest) / 3600000;
    const age = h < 1 ? `${Math.round(h * 60)}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
    const legend = '● a test runs the line · ◐ some of its branches not · ○ no test runs it';
    return el('span', { class: 'meta fr-l-coverage', title: `JaCoCo, ${r.reports} report${r.reports === 1 ? '' : 's'} in ${f.repo}, the newest ${age} old\n${legend}` }, `coverage ${age} old`);
  };
  /** That the file's service has static analysis reports (SARIF), and how old: only when it has (it is optional). */
  const analysisNote = (f) => {
    const r = M().repos.find((x) => x.name === f.repo)?.analysis;
    if (!r) return null;
    const h = Math.max(0, Date.now() - r.newest) / 3600000;
    const age = h < 1 ? `${Math.round(h * 60)}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
    const bad = r.unreadable?.length ? `\nunreadable: ${r.unreadable.join(', ')}` : '';
    return el('span', { class: 'meta fr-l-analysis', title: `static analysis (SARIF), ${r.reports} report${r.reports === 1 ? '' : 's'} in ${f.repo}, the newest ${age} old: its issues on the changed lines show under them${bad}` }, `analysis ${age} old`);
  };
  const notesOf = (unit) => {
    const ns = (M().notes[unit] ?? []).filter((n) => n.kind !== 'test');
    return ns.length ? el('div', { class: 'fr-notes fr-l-agent' }, ns.map(noteView)) : null;
  };
  /** The tests a hunk holds (their intents), read before its code. */
  const testsOf = (unit) => (M().notes[unit] ?? []).filter((n) => n.kind === 'test');
  /**
   * Where a test's hint goes: the first line it cites (its method), or, cited by its hunk,
   * its method found in the hunk by the test's name (web/lines.mjs); null: in the box only.
   */
  const methodOf = (n, unit = null) => {
    const t = list(A(), 'tests')[n.i];
    if (!t?.ref || !n.res?.ok) return null;
    if (!t.ref.hunk && n.res.from != null) return { side: n.res.side, line: n.res.from };
    const u = unitMap.get(unit ?? n.res.units?.[0]);
    if (!u?.h) return null;
    const side = u.f.status === 'D' ? 'old' : 'new';
    const line = methodLine(u.h.lines, t.name, side);
    return line != null ? { side, line } : null;
  };
  /** The test intents of a hunk, one box over its diff: what each test verifies, what it leaves open, its flags. */
  function testIntentsView(unit) {
    const ns = testsOf(unit);
    if (!ns.length) return null;
    const a = A();
    return el(
      'div',
      { class: 'fr-tests fr-l-agent' },
      el('div', { class: 'fr-tests-head' }, badge(ns.length === 1 ? 'test intent' : `test intents · ${ns.length}`), el('span', { class: 'meta' }, ' what the tests here verify, and leave open, before their code')),
      ns.map((n) => {
        const t = list(a, 'tests')[n.i] ?? {};
        const m = methodOf(n, unit);
        // the flags that cite no changed line (those that do are in the diff, under it)
        const flags = list(t, 'flags').filter((f) => !list(f, 'refs').length);
        const box = el(
          'div',
          { class: 'fr-test', dataset: { test: String(n.i) } },
          el(
            'div',
            { class: 'fr-test-head' },
            el('span', { class: 'fr-test-name' }, t.name ?? where(n.res, t.ref)),
            m ? el('span', { class: 'fr-link fr-test-at meta', title: 'its method, in the diff below', onclick: (e) => (e.stopPropagation(), toTestLine(e.currentTarget, m)) }, `line ${m.line}`) : null,
            el('span', { class: 'fr-grow' }),
            openLink(`test:${n.i}`),
            askLink((x) => askOnNote(x, `test:${n.i}`)),
            fbButton(() => ({ about: 'agent:test' })),
          ),
          t.behaviour ? el('div', { class: 'fr-test-should' }, el('span', { class: 'fr-test-k meta' }, 'verifies'), md(t.behaviour)) : null,
          t.gaps ? el('div', { class: 'fr-test-asserts' }, el('span', { class: 'fr-test-k meta' }, 'not verified'), md(t.gaps)) : null,
          t.asserts ? el('div', { class: 'fr-test-asserts' }, el('span', { class: 'fr-test-k meta' }, 'asserts'), md(t.asserts)) : null,
          flags.length ? el('div', { class: 'fr-test-flags' }, flags.map((f) => el('div', { class: 'fr-test-flag' }, badge(String(f.kind ?? 'flag').replace(/[-_]/g, ' '), 'fr-b-medium'), f.note ? md(f.note) : null))) : null,
        );
        return [noteKeyed(box, `test:${n.i}`), ...qaUnder(`test:${n.i}`)];
      }),
    );
  }
  /** A hunk with its tests' intents over it (outside its card: its header stays with its code). */
  function withIntents(unit, hunk) {
    const box = testIntentsView(unit);
    return box ? el('div', { class: 'fr-unit' }, box, hunk) : hunk;
  }
  /** The hint over a test's method in the diff: which test it is, what it verifies, what it leaves open. */
  function testHint(n) {
    const t = list(A(), 'tests')[n.i] ?? {};
    return el(
      'div',
      { class: 'fr-test-hint fr-l-agent', title: 'this test’s intent: above the diff', onclick: (e) => {
        e.stopPropagation(); // (the pane's click would put the cursor back here)
        jumpTo(e.currentTarget.closest('.fr-unit')?.querySelector(`.fr-test[data-test="${n.i}"]`));
      } },
      el('div', { class: 'fr-test-hint-head' }, el('span', { class: 'fr-test-hint-k' }, 'test'), el('span', { class: 'fr-test-hint-name' }, t.name ?? '')),
      t.behaviour ? el('div', { class: 'fr-test-hint-row' }, el('span', { class: 'fr-test-k' }, 'verifies'), el('span', {}, String(t.behaviour).replace(/\s+/g, ' '))) : null,
      t.gaps ? el('div', { class: 'fr-test-hint-row' }, el('span', { class: 'fr-test-k' }, 'not verified'), el('span', {}, String(t.gaps).replace(/\s+/g, ' '))) : null,
      t.asserts ? el('div', { class: 'fr-test-hint-row' }, el('span', { class: 'fr-test-k' }, 'asserts'), el('span', {}, String(t.asserts).replace(/\s+/g, ' '))) : null,
    );
  }
  /** From a test's intent to its method's line in the diff. */
  function toTestLine(from, m) {
    const row = from.closest('.fr-unit')?.querySelector(`td.fr-num[data-side="${m.side}"][data-line="${m.line}"]`)?.closest('tr');
    jumpTo(row);
  }

  /** What a citation points at: its hunks (the cited lines highlighted), or the cited code. */
  function refBlock(res, raw = null, { units = true } = {}) {
    if (!res) return null;
    if (!res.ok) return el('div', { class: 'meta err' }, `${where(null, raw)}: ${res.error}`);
    if (units && res.units?.length) return el('div', { class: 'fr-ref' }, res.units.map((u) => unitView(u, { focus: res })));
    return el('div', { class: 'fr-ref' }, el('div', { class: 'fr-hunk-head' }, whereEl(res, null, 'fr-path'), res.external ? el('span', { class: 'meta' }, 'outside the change') : null), res.code?.length ? codeTable(atf, res.code, res.file) : null);
  }

  /**
   * The analysers' errors on lines the change added that no finding of the agent cites
   * (a dismissed one too: the reviewer has decided): "To check" lists them. Warnings and
   * notes stay under their line only (PMD's and the like are many). dismissed: with those
   * the reviewer dismissed.
   * → [{key, f, h, s (the signal), tool, rule, message}]
   */
  function analysisToCheck(dismissed = false) {
    const m = M();
    const cited = new Set();
    for (const fd of list(A(), 'findings'))
      for (const r of [fd?.ref, ...list(fd, 'also')]) {
        const res = resOf(r);
        if (res?.ok && res.side !== 'old') for (let n = res.from; n <= res.to; n++) cited.add(`${res.repo}\0${res.file}\0${n}`);
      }
    const out = [];
    for (const f of m.files)
      for (const h of f.hunks ?? [])
        (h.signals ?? []).forEach((s, k) => {
          if (s.kind !== 'analysis' || s.severity !== 'error' || !s.at || (s.dismissed && !dismissed) || cited.has(`${f.repo}\0${f.file}\0${s.at.line}`)) return;
          const [, rule, message] = /^([^:\s]+): ([\s\S]*)$/.exec(s.text) ?? [null, '', s.text];
          out.push({ key: `${h.key}:${s.at.line}:${k}`, k, f, h, s, tool: s.label, rule, message });
        });
    return out;
  }
  function analysisView(key) {
    const x = analysisToCheck(true).find((y) => y.key === key);
    if (!x) return el('p', { class: 'meta' }, 'Not in the analysis any more: the code changed, a finding now covers it, or the report was run again.');
    const res = { ok: true, repo: x.f.repo, file: x.f.file, side: 'new', from: x.s.at.line, to: x.s.at.line, units: [x.h.key] };
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge(x.tool, 'fr-b-medium'), ' ', whereEl(res, null, 'fr-where', true)),
      el('div', { class: 'fr-meta' }, el('span', {}, x.rule || 'issue'), el('span', { class: 'meta' }, 'error'), whereEl(res, null, 'fr-where meta'), x.s.help ? el('a', { href: x.s.help, target: '_blank', rel: 'noopener' }, 'the rule') : null, el('span', { class: 'fr-grow' }), x.s.dismissed ? null : dismissButton('analysis', key, 'Dismiss…')),
      x.s.dismissed ? dismissBanner({ $dismissed: (M().state.dismissed ?? []).find((d) => d.key === x.s.dismissed) }) : null,
      el('p', {}, x.message),
      el('p', { class: 'meta' }, `${x.tool} reports it on a line the change added. No finding of the agent is on this line: whether it is real is yours to judge (a comment, or the agent asked).`),
      refBlock(res),
    );
  }

  // ---------- the detail ----------
  const h2 = (...kids) => el('h2', { class: 'fr-h2' }, kids);
  const field = (label, ...kids) => el('div', { class: 'fr-field' }, el('div', { class: 'fr-field-label meta' }, label), el('div', { class: 'fr-field-body' }, kids));
  const progressText = (units) => {
    const x = el('span');
    return synced(x, () => (x.textContent = `${units.filter(marked).length}/${units.length} reviewed`));
  };

  function overviewView() {
    const a = A();
    const m = M();
    return el(
      'div',
      { class: 'fr-doc', dataset: { anchor: 'overview' } },
      h2(m.name),
      el(
        'div',
        { class: 'fr-repos' },
        m.repos.map((r) => el('div', { class: 'fr-repo' }, el('b', {}, r.name), ' ', r.error ? el('span', { class: 'meta err' }, r.error) : el('span', { class: 'meta' }, `${r.branch ?? 'detached'} · base ${r.baseRef ?? '?'}${r.dirty ? ` · ${r.dirty} uncommitted` : ''}`))),
      ),
      el('div', { class: 'meta' }, `${m.files.length} files · ${m.order.length} hunks · `, progressText(m.order.map((o) => o.unit))),
      m.state.rounds?.length ? el('div', { class: 'meta' }, `round ${m.state.rounds.length + 1} · ${m.state.rounds.map((r) => `round ${r.n} ended ${whenText(r.at)}${r.note ? ` (${r.note})` : ''}`).join(' · ')}`) : null,
      a.intent ? [el('h3', {}, 'Intent'), md(a.intent)] : null,
      a.overview ? [el('h3', {}, 'How it works'), md(a.overview)] : null,
      !m.ann ? el('p', { class: 'meta' }, 'No annotations yet: the change as it is, by file.') : null,
      discussionView(),
    );
  }
  /** The threads on the merge requests as a whole (no file), by service, and a way to start one. */
  function discussionView() {
    const m = M();
    const mr = m.state.comments.filter((c) => c.file == null);
    const start = (repo) => (e) => {
      const b = e.currentTarget;
      b.replaceWith(editor('', (t) => post('comment', { at: { repo, mr: true }, text: t }), 'Comment', { instead: b, placeholder: `A comment on ${repo}'s merge request.` }));
    };
    return el(
      'div',
      { class: 'fr-discussion' },
      el('h3', {}, 'Discussion'),
      mr.length ? null : el('p', { class: 'meta' }, 'No thread on the merge requests as a whole.'),
      m.repos.map((r) => {
        const here = mr.filter((c) => c.repo === r.name);
        return here.length ? [m.repos.length > 1 ? el('div', { class: 'meta fr-discussion-repo' }, r.name) : null, here.map(commentView)] : null;
      }),
      el('div', { class: 'fr-meta' }, m.repos.map((r) => el('button', { class: 'btn', onclick: start(r.name) }, m.repos.length > 1 ? `Comment on ${r.name}’s merge request` : 'Comment on the merge request'))),
    );
  }

  function groupView(gi) {
    const m = M();
    const g = m.groups[gi];
    const ag = list(A(), 'groups')[g.i] ?? {};
    const shown = new Set();
    return el(
      'div',
      { class: 'fr-doc', dataset: { anchor: `group:${gi}` } },
      h2(el('span', { class: 'meta' }, `${gi + 1}  `), ag.title ?? g.gid),
      el(
        'div',
        { class: 'fr-meta' },
        ag.risk ? badge(ag.risk, RISK[ag.risk]) : null,
        (ag.risk_signals ?? []).length ? el('span', {}, ag.risk_signals.join(' · ')) : null,
        ag.requested === 'no' ? el('span', { class: 'fr-warn' }, 'not requested') : ag.requested === 'unclear' ? el('span', { class: 'fr-warn' }, 'requested?') : null,
        g.verified ? [badge('mechanical', 'fr-b-fact'), el('span', { class: 'meta' }, 'verified by fr')] : ag.mechanical ? el('span', { class: 'fr-warn' }, 'claimed mechanical, not verified') : null,
        el('span', { class: 'meta' }, progressText(g.units)),
        el('span', { class: 'fr-grow' }),
        fbButton(() => ({ about: 'agent:group' })),
        markButton(g.units, 'Change reviewed', 'V'),
      ),
      ag.why ? md(ag.why) : null,
      ag.mechanical ? field('mechanical, the agent says', md(ag.mechanical)) : null,
      g.parts.map((pp) => {
        const p = list(ag, 'parts')[pp.i] ?? {};
        const res = pp.res;
        const units = (res?.ok ? res.units : []).filter((u) => !shown.has(u));
        units.forEach((u) => shown.add(u));
        return el(
          'div',
          { class: 'fr-part' },
          el('div', { class: 'fr-part-head' }, p.role ? badge(p.role, 'fr-b-role') : null, whereEl(res, p.ref, `fr-where ${res?.ok ? '' : 'err'}`), res?.hunkId ? el('span', { class: 'meta' }, res.hunkId) : null),
          p.note ? md(p.note, 'fr-dim') : null,
          res && !res.ok ? el('div', { class: 'meta err' }, `does not resolve: ${res.error}`) : null,
          res?.ok && res.units.length && !units.length ? el('div', { class: 'meta' }, '(shown above in this group)') : null,
          res?.ok && !res.units.length && res.code?.length ? codeTable(atf, res.code, res.file) : null,
          units.map((u) => {
            const others = m.groups.filter((x, k) => k !== gi && x.units.includes(u)).map((x) => x.gid);
            return unitView(u, { note: others.length ? `also in ${others.join(', ')}` : null });
          }),
        );
      }),
    );
  }

  function ungroupedView() {
    const m = M();
    return el('div', { class: 'fr-doc', dataset: { anchor: 'ungrouped' } }, h2(m.groups.length ? 'Not explained' : 'All changes'), m.groups.length ? el('p', { class: 'meta' }, `${m.ungrouped.length} hunk${m.ungrouped.length === 1 ? "" : "s"} no change explains: the agent put them in none`) : null, el('div', { class: 'fr-meta' }, el('span', { class: 'meta' }, progressText(m.ungrouped)), el('span', { class: 'fr-grow' }), markButton(m.ungrouped, 'All reviewed', 'V')), m.ungrouped.map((u) => unitView(u)));
  }

  function findingView(i) {
    const f = list(A(), 'findings')[i] ?? {};
    const res = resOf(f.ref);
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge(f.kind || 'finding', f.severity === 'low' ? 'fr-b-info' : f.severity === 'high' ? 'fr-b-high' : 'fr-b-medium'), ' ', whereEl(res, f.ref, 'fr-where', true)),
      el('div', { class: 'fr-meta' }, f.severity ? el('span', {}, `severity ${f.severity}${confidenceTag(f) ? ` · ${confidenceTag(f)}` : ''}`) : null, HUNT[f.hunt] ? el('span', { title: HUNT_TIP[f.hunt] }, HUNT[f.hunt]) : null, whereEl(res, f.ref, 'fr-where meta'), f.id ? el('span', { class: 'meta' }, `#finding:${f.id}`) : null, el('span', { class: 'fr-grow' }), f.$dismissed ? null : dismissButton('finding', i, 'Dismiss…')),
      dismissBanner(f),
      md(f.note),
      f.found_by ? el('div', { class: 'meta' }, `found by ${f.found_by}`) : null,
      resolutionBox(resolutionOfFinding(i)),
      refBlock(res, f.ref),
      list(f, 'also').length ? [el('h3', {}, 'Also at'), list(f, 'also').map((r) => refBlock(resOf(r), r))] : null,
    );
  }

  /** On the page of another entry to check: Dismiss…, or that it is dismissed, with a way back. */
  const dismissRow = (what, i) => {
    const x = list(A(), ITEM[what].list)[i];
    if (x?.$dismissed) return dismissBanner(x);
    return x && ITEM[what].open(x) ? el('div', { class: 'fr-meta' }, el('span', { class: 'fr-grow' }), dismissButton(what, i, 'Dismiss…')) : null;
  };
  /** What was dismissed: as it was when dismissed, why, and a way back. */
  function dismissedView(key) {
    const d = (M().state.dismissed ?? []).find((x) => x.key === key);
    if (!d) return el('p', { class: 'meta' }, 'Not dismissed any more.');
    if (d.what !== 'finding' && d.id) return itemBody(d.id); // its own page, which says so
    const f = d.i != null ? list(A(), 'findings')[d.i] : null;
    const res = f ? resOf(f.ref) : null;
    const ref = d.finding?.ref;
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge(d.finding?.kind || 'finding', 'fr-b-info'), ' ', f ? whereEl(res, f.ref, 'fr-where', true) : ref?.repo ? `${ref.repo}/${ref.file}${ref.lines ? `:${ref.side === 'old' ? '-' : ''}${ref.lines}` : ''}` : ''),
      dismissBanner({ $dismissed: d }),
      d.i == null ? el('p', { class: 'meta' }, d.what === 'analysis' ? 'Not in the analysis any more: the code changed, or the report was run again.' : d.what !== 'finding' ? `The annotation file no longer has this ${ITEM[d.what]?.name ?? 'entry'}, or it now says something worse: then it is under To check.` : 'The annotation file no longer has this finding as it was: the agent rewrote or dropped it. A finding like it shows folded, saying so.') : null,
      md(d.finding?.note),
      f ? refBlock(res, f.ref) : null,
    );
  }
  /** What the reviewer decided about a finding: dismissed (with a way back), or like one dismissed; or a dismissal proposed, to decide. */
  function dismissBanner(f) {
    const p = f?.$proposed;
    if (p)
      return el(
        'div',
        { class: 'fr-dismissed fr-proposed' },
        el('b', {}, `${p.by === 'coordinator' ? 'The coordinator' : p.by} proposes to dismiss it: ${DISMISS[p.how] ?? p.how}`),
        p.reason ? ` · ${p.reason}` : '',
        el('span', { class: 'fr-grow' }),
        el('button', { class: 'btn', title: 'accept: the finding is dismissed (R)', onclick: () => decideProposal(p.key, 'accept') }, 'Dismiss it'),
        el('button', { class: 'btn', title: 'reject: the finding stays, and is not proposed again (x, then k)', onclick: (e) => keepField(e.currentTarget, p.key) }, 'Keep it'),
      );
    const d = f?.$dismissed;
    if (d)
      return el('div', { class: 'fr-dismissed' }, el('b', {}, `Dismissed: ${DISMISS[d.how] ?? d.how}`), d.reason ? ` · ${d.reason}` : '', el('span', { class: 'meta' }, ` · ${String(d.at ?? '').slice(0, 10)}`), el('span', { class: 'fr-grow' }), el('button', { class: 'btn', onclick: () => undoDismiss(d.key) }, 'Show again'));
    if (f?.$like) return el('div', { class: 'fr-dismissed fr-like-note' }, likeText(f.$like), el('span', { class: 'fr-grow' }), el('button', { class: 'btn', onclick: () => select(`dismissed:${f.$like.key}`) }, 'The one dismissed'));
    return null;
  }
  /** The reviewer's word on a proposed dismissal: accept (dismissed) or reject (kept), with why. */
  async function decideProposal(key, verdict, reason = '') {
    const r = await post('proposal', { key, verdict, reason });
    if (!r) return;
    atf.toast(verdict === 'accept' ? 'dismissed, as proposed' : 'kept: it is not proposed again');
    const i = list(A(), 'findings').findIndex((f) => f?.$proposed?.key === key);
    if (verdict === 'accept' && i >= 0 && sel === `finding:${i}`) select(`dismissed:${r.key}`);
    else redrawKeep();
  }
  /** Keep it: why (optional), for the coordinator; ⏎ sends. */
  function keepField(btn, key) {
    const why = whyField({ placeholder: 'Why keep it (optional, for the coordinator); Enter', onsend: () => decideProposal(key, 'reject', why.text()), oncancel: () => why.replaceWith(btn) });
    btn.replaceWith(why);
    why.focus();
  }
  async function undoDismiss(key) {
    const d = (M().state.dismissed ?? []).find((x) => x.key === key);
    const was = sel;
    if (!(await post('dismiss-undo', { key }))) return;
    atf.toast(`the ${ITEM[d?.what]?.name ?? 'finding'} shows again`);
    // from its page: to the entry (when it is still there)
    if (was === `dismissed:${key}` || (d?.id && was === d.id)) select(d?.id ?? 'overview');
    else redrawKeep();
  }
  /** what: finding, ghost, contract, test, name (i: its place in the file), analysis (i: its key). None on an entry with nothing flagged. */
  const dismissButton = (what, i, label = 'dismiss') =>
    !dismissable(what, i) ? null : el('button', { class: label === 'dismiss' ? 'fr-fb fr-dismiss-btn' : 'btn', title: `dismiss this ${ITEM[what].name}: won't fix, or not relevant (x)`, onclick: (e) => (e.stopPropagation(), openDismiss(e.currentTarget, what, i)) }, label === 'dismiss' ? '✕' : label);
  /** The dismiss popover: won't fix (w) or not relevant (n), then why. */
  function openDismiss(btn, what, i) {
    const f = dismissable(what, i);
    if (!f) return;
    const named = { finding: () => human(f.kind || 'finding'), ghost: () => where(resOf(f.ref), f.ref).split('/').pop(), test: () => `${f.name ?? ''} (${list(f, 'flags').map((x) => human(x?.kind)).join(', ')})`, analysis: () => `${f.tool} ${f.rule}` }[what]?.() ?? f.name ?? '';
    const from = btn.getBoundingClientRect();
    const reason = whyField({ onsend: () => send(), ongrow: () => placePop(from) });
    let how = null;
    const send = async () => {
      if (!how) return;
      closePop();
      const r = await post('dismiss', what === 'analysis' ? { what, hunk: f.h.key, i: f.k, note: f.s.text, how, reason: reason.text() } : { what, i, note: ITEM[what].text(f) ?? '', how, reason: reason.text() });
      if (!r) return;
      atf.toast(`dismissed: ${DISMISS[how]}${how === 'irrelevant' ? ' (and feedback: wrong)' : ''}`);
      if (sel === `${what}:${i}`) select(`dismissed:${r.key}`);
    };
    const choose = (v) => {
      how = v;
      for (const b of pop.querySelectorAll('.fr-verdict')) b.classList.toggle('fr-on', b.dataset.v === v);
      reason.placeholder = v === 'wontfix' ? 'why not (optional): the decision, in a sentence' : 'what the agent got wrong (optional)';
      row.hidden = false;
      placePop(from);
      reason.focus();
    };
    const row = el('div', { class: 'fr-pop-note', hidden: true }, reason, el('button', { class: 'btn', onclick: send }, 'Dismiss'));
    const prop = f.$proposed;
    pop.replaceChildren(
      el('div', { class: 'fr-pop-head meta' }, `dismiss the ${ITEM[what].name}: ${named}`),
      prop ? el('div', { class: 'fr-pop-note meta' }, `proposed by ${prop.by}: ${DISMISS[prop.how] ?? prop.how}, ${prop.reason} · `, el('button', { class: 'btn', onclick: () => (closePop(), decideProposal(prop.key, 'accept')) }, el('kbd', {}, 'a'), ' accept'), ' ', el('button', { class: 'btn', onclick: () => (closePop(), decideProposal(prop.key, 'reject')) }, el('kbd', {}, 'k'), ' keep it')) : '',
      el('div', { class: 'fr-pop-verdicts' }, el('button', { class: 'btn fr-verdict', dataset: { v: 'wontfix' }, title: 'a deliberate choice not to fix it', onclick: () => choose('wontfix') }, el('kbd', {}, 'w'), " won't fix"), el('button', { class: 'btn fr-verdict', dataset: { v: 'irrelevant' }, title: 'the agent was wrong (also recorded as feedback: wrong)', onclick: () => choose('irrelevant') }, el('kbd', {}, 'n'), ' not relevant')),
      row,
      el('div', { class: 'meta fr-pop-foot' }, `${what === 'finding' ? 'It is not shown again; one like it, in a later round, comes folded.' : what === 'analysis' ? 'It leaves To check, in later rounds too, while its line reads the same; the note under the line stays.' : 'It is not shown again, in later rounds either, unless it then says something worse.'} Dismissed: in the list, to bring it back.`),
    );
    pop.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') return e.preventDefault(), closePop(), detail.focus();
      if (e.target === reason) return;
      if (prop && (e.key === 'a' || e.key === 'k')) return e.preventDefault(), closePop(), decideProposal(prop.key, e.key === 'a' ? 'accept' : 'reject');
      const v = { w: 'wontfix', n: 'irrelevant' }[e.key];
      if (v) e.preventDefault(), choose(v);
    };
    pop.hidden = false;
    placePop(from);
    pop.tabIndex = -1;
    pop.focus();
  }
  /** The entry, when it can be dismissed: flagged, and not dismissed already. */
  function dismissable(what, i) {
    if (what === 'analysis') return analysisToCheck().find((x) => x.key === i) ?? null;
    const x = list(A(), ITEM[what]?.list)[i];
    return x && !x.$dismissed && ITEM[what].open(x) ? x : null;
  }
  /** x: the entry at the cursor (its note in the code, or its page) → {what, i}, or null. page: the page's only (x in the list). */
  function entryAtCursor(page = false) {
    const l = page ? null : cursorLine();
    const note = l && /^(finding|ghost|flag|test):(\d+)/.exec(lineElement(l)?.closest('[data-note]')?.dataset.note ?? '');
    const at = note ? { what: note[1] === 'flag' ? 'test' : note[1], i: +note[2] } : null;
    if (at) return dismissable(at.what, at.i) ? at : null;
    if (!page && (pageOf(sel) || whole)) return null;
    const p = /^(finding|ghost|contract|test|name|analysis):(.+)$/.exec(sel ?? '');
    const here = p && { what: p[1], i: p[1] === 'analysis' ? p[2] : +p[2] };
    return here && dismissable(here.what, here.i) ? here : null;
  }
  function dismissAtCursor(page = false) {
    const x = entryAtCursor(page);
    if (!x) return atf.toast('x dismisses an entry to check (a finding, a caller, a test…): put the cursor on its note, or open its page');
    // beside the cursor's line, else the entry's own dismiss button
    const l = page ? null : cursorLine();
    const at = (l && lineElement(l)) || detail.querySelector(`[data-note^="${x.what}:${x.i}"] .fr-dismiss-btn`) || [...detail.querySelectorAll('button')].find((b) => b.textContent === 'Dismiss…') || detail;
    openDismiss(at, x.what, x.i);
  }
  /** R: the finding at the cursor (its note in the code, or the finding's page) → its index, or null. */
  function findingAtCursor() {
    const l = cursorLine();
    const node = l && lineElement(l);
    const k = /^finding:(\d+)/.exec(node?.closest('[data-note]')?.dataset.note ?? '') ?? /^finding:(\d+)$/.exec(pageOf(sel) || whole ? '' : sel);
    return k ? +k[1] : null;
  }

  function ghostView(i) {
    const g = list(A(), 'ghosts')[i] ?? {};
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge({ broken: 'breaks a caller', unclear: 'caller to check', ok: 'caller still fine' }[g.status] ?? 'caller to check', RISK[g.status] ?? 'fr-b-medium'), ' ', where(resOf(g.ref), g.ref)),
      g.found_by ? el('div', { class: 'meta' }, `found by ${g.found_by}`) : null,
      dismissRow('ghost', i),
      md(g.why),
      el('h3', {}, 'The caller'),
      refBlock(resOf(g.ref), g.ref, { units: true }),
      list(g, 'because').length ? [el('h3', {}, 'Because of'), list(g, 'because').map((r) => refBlock(resOf(r), r))] : null,
    );
  }

  function testView(i) {
    const t = list(A(), 'tests')[i] ?? {};
    return el(
      'div',
      { class: 'fr-doc' },
      h2(badge('test'), ' ', t.name ?? where(resOf(t.ref), t.ref)),
      dismissRow('test', i),
      t.group ? el('div', { class: 'meta' }, 'change ', el('a', { class: 'fr-link', href: '#', onclick: (e) => (e.preventDefault(), go('group', t.group)) }, t.group)) : null,
      t.behaviour ? field('verifies', md(t.behaviour)) : null,
      t.gaps ? field('not verified', md(t.gaps)) : null,
      t.asserts ? field('asserts', md(t.asserts)) : null,
      list(t, 'flags').map((f) => el('div', { class: 'fr-note' }, el('div', { class: 'fr-callout-head' }, badge(f?.kind, 'fr-b-medium')), f?.note ? md(f.note) : null, list(f, 'refs').map((r) => refBlock(resOf(r), r)))),
      el('h3', {}, 'The test'),
      refBlock(resOf(t.ref), t.ref),
    );
  }

  function designView(i) {
    const d = list(A(), 'design')[i] ?? {};
    return el(
      'div',
      { class: 'fr-doc' },
      h2(d.change ? badge(d.change) : null, ' ', d.type ?? '?', d.layer ? el('span', { class: 'meta' }, `  ${d.layer}`) : null),
      d.responsibility ? field('responsibility', md(d.responsibility)) : null,
      list(d, 'dependencies_added').length ? field('depends now on', list(d, 'dependencies_added').map((x) => el('div', {}, el('b', {}, x?.to ?? '?'), x?.layer ? el('span', { class: 'meta' }, ` ${x.layer}`) : null, ' ', whereEl(resOf(x?.ref), x?.ref, 'fr-where meta')))) : null,
      list(d, 'signals').map((s) => el('div', { class: 'fr-note' }, el('div', { class: 'fr-callout-head' }, badge(s?.kind, 'fr-b-medium')), s?.note ? md(s.note) : null, list(s, 'refs').map((r) => refBlock(resOf(r), r)))),
      list(d, 'precedent').length ? field('precedent', list(d, 'precedent').map((p) => el('div', {}, p?.note ? md(p.note) : null, refBlock(resOf(p?.ref), p?.ref)))) : null,
      d.opinion ? field("the agent's opinion", md(d.opinion)) : null,
      d.ref ? [el('h3', {}, 'The code'), refBlock(resOf(d.ref), d.ref)] : null,
    );
  }

  function nameView(i) {
    const n = list(A(), 'names')[i] ?? {};
    return el(
      'div',
      { class: 'fr-doc' },
      h2(n.name ?? '?', n.kind ? el('span', { class: 'meta' }, `  ${n.kind}`) : null, ' ', n.flag ? badge(n.flag, n.flag === 'ok' ? 'fr-b-low' : 'fr-b-medium') : null),
      dismissRow('name', i),
      n.note ? md(n.note) : null,
      list(n, 'codebase').length ? field('the codebase says', list(n, 'codebase').map((c) => el('div', {}, el('b', {}, c?.name ?? '?'), ' ', refBlock(resOf(c?.ref), c?.ref, { units: false })))) : null,
      n.ref ? [el('h3', {}, 'Where'), refBlock(resOf(n.ref), n.ref)] : null,
    );
  }

  function contractView(i) {
    const c = list(A(), 'contracts')[i] ?? {};
    const consumers = list(c, 'consumers');
    const fields = list(c, 'fields');
    return el(
      'div',
      { class: 'fr-doc' },
      h2(c.name ?? '?', c.kind ? el('span', { class: 'meta' }, `  ${c.kind}`) : null, ' ', c.compatible ? badge(c.compatible === 'yes' ? 'compatible' : c.compatible === 'no' ? 'incompatible' : 'compatible?', RISK[c.compatible]) : null),
      dismissRow('contract', i),
      fields.length
        ? el('table', { class: 'fr-table' }, el('tr', {}, el('th', {}, 'field'), el('th', {}, 'producer'), el('th', {}, 'consumer'), el('th', {}, '')), fields.map((f) => el('tr', {}, el('td', {}, el('code', {}, f?.name ?? '')), el('td', {}, f?.producer ?? ''), el('td', {}, f?.consumer ?? ''), el('td', {}, f?.note ? md(f.note) : ''))))
        : null,
      c.producer ? [el('h3', {}, 'Producer'), refBlock(resOf(c.producer.ref), c.producer.ref)] : null,
      consumers.length ? [el('h3', {}, 'Consumers'), consumers.map((x) => el('div', { class: 'fr-part' }, el('div', { class: 'fr-part-head' }, x?.status ? badge(x.status, RISK[x.status]) : null, ' ', whereEl(resOf(x?.ref), x?.ref), x?.changed ? el('span', { class: 'meta' }, ' changed') : el('span', { class: 'meta' }, ' not changed')), x?.note ? md(x.note, 'fr-dim') : null, refBlock(resOf(x?.ref), x?.ref)))] : null,
    );
  }

  function rolloutView() {
    const r = A().rollout ?? {};
    return el(
      'div',
      { class: 'fr-doc' },
      h2('Rollout'),
      Array.isArray(r.order) ? el('div', { class: 'fr-order' }, r.order.map((s, k) => [k ? el('span', { class: 'meta' }, ' → ') : null, el('b', {}, s)])) : null,
      r.why ? md(r.why) : null,
      list(r, 'partial').length
        ? [el('h3', {}, 'Partly deployed'), el('table', { class: 'fr-table' }, el('tr', {}, el('th', {}, 'deployed'), el('th', {}, 'not yet'), el('th', {}, 'effect'), el('th', {}, 'risk')), list(r, 'partial').map((p) => el('tr', {}, el('td', {}, (p?.deployed ?? []).join(', ')), el('td', {}, (p?.not ?? []).join(', ')), el('td', {}, p?.effect ? md(p.effect) : ''), el('td', {}, p?.risk ? badge(p.risk, RISK[p.risk]) : ''))))]
        : null,
      list(r, 'config').length ? [el('h3', {}, 'Configuration'), list(r, 'config').map((c) => el('div', { class: 'fr-part' }, c?.note ? md(c.note) : null, refBlock(resOf(c?.ref), c?.ref)))] : null,
    );
  }

  /** Where a question was asked, in words. */
  const askedWhere = (q) =>
    q?.ov ? `in fr's overview${q.ov.title ? `: ${q.ov.title}` : ''}` : q?.callout ? `on a note${q.file ? ` in ${q.repo}/${q.file}` : ''}` : q?.entry ? `on ${q.entry.split(':')[0]}` : q?.file ? `on ${q.repo}/${q.file}${q.line != null ? `:${q.side === 'old' ? '-' : ''}${q.line}` : ''}` : q?.group ? `on change ${q.group}` : 'about the whole change';
  /** The entry a note's key belongs to (finding:2, test:0 of flag:0:1, explanation:3), if any. */
  const entryOfNote = (key) => {
    const m = /^(finding|ghost|test|flag|explain):(\d+)/.exec(key ?? '');
    if (!m) return null;
    return `${{ flag: 'test', explain: 'explanation' }[m[1]] ?? m[1]}:${m[2]}`;
  };
  /** The change a question is about: its hunk's, its group's, its entry's (a change). */
  function changeOfQuestion(q) {
    if (!q) return null;
    const g = /^group:(\d+)$/.exec(q.entry ?? '');
    if (g) return changeOfUnit(null, { gi: +g[1] });
    return changeOfUnit(q.hunk) ?? (q.group ? changeOfUnit(null, { gid: q.group }) : null);
  }
  /** Where a question was asked, before its dialogue: its change, the place (a link there), the lines around a line. */
  function askedContext(q) {
    const ch = changeOfQuestion(q);
    const line = q.loc?.line ?? q.line;
    const u = q.hunk && unitMap.get(q.hunk) ? q.hunk : null;
    const hid = u ? unitMap.get(u)?.h?.id : null;
    const go = (fn) => (e) => (e.preventDefault(), fn());
    let place;
    if (q.callout && entryOfNote(q.callout) && itemExists(entryOfNote(q.callout))) place = ['on a note: ', el('a', { class: 'fr-link', href: '#', onclick: go(() => select(entryOfNote(q.callout))) }, sections().flatMap((x) => x.items).find((x) => x.id === entryOfNote(q.callout))?.label ?? q.callout)];
    else if (q.entry && /^group:/.test(q.entry) && ch) place = [q.prose ? 'on a line of its text' : 'on the change'];
    else if (q.entry && itemExists(q.entry)) place = ['on ', el('a', { class: 'fr-link', href: '#', onclick: go(() => select(q.entry)) }, sections().flatMap((x) => x.items).find((x) => x.id === q.entry)?.label ?? q.entry)];
    else if (q.file && line != null) {
      const gi = u ? M().groups.findIndex((g) => g.units.includes(u)) : -1;
      place = ['on ', el('a', { class: 'fr-link fr-where', href: '#', title: 'show it in its change', onclick: go(() => (u ? select(gi >= 0 ? `group:${gi}` : `file:${q.repo}/${q.file}`, { focusUnit: u, focusLine: { side: q.side === 'old' ? 'old' : 'new', line } }) : select(`file:${q.repo}/${q.file}`))) }, `${q.repo}/${q.file}:${q.side === 'old' ? '-' : ''}${line}`), hid ? el('span', { class: 'meta' }, `  ${hid}`) : null];
    } else place = [askedWhere(q)];
    return [
      ch ? el('div', { class: 'fr-comment-change' }, el('span', { class: 'meta' }, 'in '), ch.gi >= 0 ? el('a', { class: 'fr-link', href: '#', title: 'open this change', onclick: go(() => select(`group:${ch.gi}`)) }, ch.label) : el('span', {}, ch.label)) : null,
      el('div', { class: 'fr-meta' }, el('span', { class: 'meta' }, `asked ${typeof place[0] === 'string' ? place.shift().trim() : ''}`), ...place, q.loc?.outdated ? badge('outdated: its line is gone', 'fr-b-medium') : null),
      q.file && line != null ? commentExcerpt(q, line) : null,
    ];
  }

  function explanationView(i) {
    const e = list(A(), 'explanations')[i] ?? {};
    const q = M().state.questions.find((x) => x.answer === i);
    // asked from the review: the question, its answer and its thread, as it shows in place
    const about = e.ref ? [el('h3', {}, 'About'), refBlock(resOf(e.ref), e.ref)] : null;
    if (q) return el('div', { class: 'fr-doc fr-question-page' }, askedContext(q), qaView(q), about);
    const ch = changeOfUnit(e?.ref?.$res?.units?.[0]);
    return el('div', { class: 'fr-doc fr-question-page' }, ch ? el('div', { class: 'fr-comment-change' }, el('span', { class: 'meta' }, 'in '), ch.gi >= 0 ? el('a', { class: 'fr-link', href: '#', onclick: (ev) => (ev.preventDefault(), select(`group:${ch.gi}`)) }, ch.label) : el('span', {}, ch.label)) : null, el('p', { class: 'meta' }, 'answered in the review (the annotations), not asked from this page'), dialogueView({ i }), about);
  }

  /** The comments, in reading order: by their hunk's place in the review, then the line. */
  function commentsInOrder() {
    const m = M();
    if (!m) return [];
    const at = new Map(m.order.map((o, i) => [o.unit, i]));
    const fileAt = (c) => m.files.findIndex((f) => f.repo === c.repo && f.file === c.file);
    const rank = (c) => (c.file == null ? -1 : c.hunk && at.has(c.hunk) ? at.get(c.hunk) : 1e6 + Math.max(0, fileAt(c)));
    return [...m.state.comments].sort((a, b) => rank(a) - rank(b) || (a.loc?.line ?? a.line ?? 0) - (b.loc?.line ?? b.line ?? 0));
  }
  /** The change (group) a comment's hunk is in: {gi, short, label}; null for none (not explained) or gone. */
  const changeOfComment = (c) => changeOfUnit(c.hunk);
  /** The change a hunk is in (as changeOfComment); also by a group's id or index. */
  function changeOfUnit(unit, { gid = null, gi: index = null } = {}) {
    const m = M();
    if (index != null || gid != null) {
      const gi = index ?? m.groups.findIndex((g) => g.gid === gid);
      const g = m.groups[gi];
      if (!g) return null;
      const ag = list(A(), 'groups')[g.i] ?? {};
      return { gi, short: `change ${gi + 1}`, label: `${gi + 1}. ${ag.title ?? g.gid}` };
    }
    const u = unit && unitMap.get(unit) ? unit : null;
    if (!u) return null;
    const gi = m.groups.findIndex((g) => g.units.includes(u));
    if (gi < 0) return m.groups.length ? { gi: -1, short: 'not explained', label: 'Not explained (in no change)' } : null;
    const ag = list(A(), 'groups')[m.groups[gi].i] ?? {};
    return { gi, short: `change ${gi + 1}`, label: `${gi + 1}. ${ag.title ?? m.groups[gi].gid}` };
  }
  /** The lines of a hunk around a comment's (or a question's) line (a few either side), as a small diff. */
  function commentExcerpt(c, line) {
    const u = c.hunk && unitMap.get(c.hunk);
    if (!u?.h || line == null || c.loc?.outdated) return null;
    const side = c.side === 'old' ? 'old' : 'new';
    const ls = noSpace ? calm(u.f, u.h).lines : u.h.lines;
    const at = ls.findIndex(([, , o, n]) => (side === 'old' ? o : n) === line);
    if (at < 0) return null;
    const lines = ls.slice(Math.max(0, at - 3), at + 4);
    return el('div', { class: 'fr-comment-diff' }, hunkTable(atf, u.f, { ...u.h, lines }, { layout: 'unified', focus: { side, from: line, to: line } }));
  }
  /** A comment on the Comments page: its change, where it is (a link to it there), the lines around it, the comment. */
  function commentPageView(id) {
    const c = M().state.comments.find((x) => x.id === id);
    if (!c) return el('p', { class: 'meta' }, 'This comment is gone.');
    const line = c.loc?.line ?? c.line;
    if (c.file == null) return el('div', { class: 'fr-doc fr-comment-entry' }, el('div', { class: 'fr-meta' }, el('b', {}, c.repo ?? 'the change'), el('span', { class: 'meta' }, 'on the merge request as a whole')), commentView(c));
    const where = `${c.repo}/${c.file}${line != null ? `:${c.side === 'old' ? '-' : ''}${line}` : ''}`;
    const u = c.hunk && unitMap.get(c.hunk) ? c.hunk : null;
    const f = M().files.find((x) => x.repo === c.repo && x.file === c.file);
    const open = (e) => {
      e.preventDefault();
      if (u) {
        const gi = M().groups.findIndex((g) => g.units.includes(u));
        select(gi >= 0 ? `group:${gi}` : `file:${c.repo}/${c.file}`, { focusUnit: u, focusLine: line != null && !c.loc?.outdated ? { side: c.side === 'old' ? 'old' : 'new', line } : null });
      } else if (f) select(`file:${c.repo}/${c.file}`);
    };
    const ch = changeOfComment(c);
    const hid = u ? unitMap.get(u)?.h?.id : null;
    const excerpt = commentExcerpt(c, line);
    return el(
      'div',
      { class: 'fr-doc fr-comment-entry' },
      ch
        ? el('div', { class: 'fr-comment-change' }, el('span', { class: 'meta' }, 'in '), ch.gi >= 0 ? el('a', { class: 'fr-link', href: '#', title: 'open this change', onclick: (e) => (e.preventDefault(), select(`group:${ch.gi}`)) }, ch.label) : el('span', {}, ch.label))
        : null,
      el(
        'div',
        { class: 'fr-meta' },
        u || f ? el('a', { class: 'fr-link fr-where', href: '#', title: 'show it in its change', onclick: open }, where) : el('code', {}, where),
        hid ? el('span', { class: 'meta' }, hid) : null,
        line == null ? el('span', { class: 'meta' }, 'on the file') : null,
        c.loc?.outdated ? badge('outdated: its line is gone', 'fr-b-medium') : c.loc?.moved ? el('span', { class: 'meta' }, 'its line moved') : null,
        !f ? badge('file no longer in the change', 'fr-b-medium') : null,
      ),
      // the lines around it; when they cannot be shown (outdated), the line as it was
      excerpt ?? (c.quote && line != null ? el('pre', { class: 'fr-comment-quote' }, el('code', {}, c.quote)) : null),
      commentView(c),
    );
  }

  function askedView(id) {
    const q = M().state.questions.find((x) => x.id === id) ?? { id, question: '' };
    return el('div', { class: 'fr-doc fr-question-page' }, askedContext(q), qaView(q));
  }

  /** An entry's page, then the questions asked on it and a way to ask. */
  function withQuestions(id, node) {
    if (/^(asked|explanation|comment)/.test(id) || !node) return node;
    const g = /^group:(\d+)$/.exec(id);
    const gid = g ? M().groups[+g[1]]?.gid : null;
    const f = id.startsWith('file:') ? M().files.find((x) => `file:${x.repo}/${x.file}` === id) : null;
    const qs = questionsWhere((q) => !q.prose && (q.entry === id || (gid && q.group === gid && !q.file && !q.callout && !q.entry)));
    const at = { entry: id, ...(gid ? { group: gid } : {}), ...(f ? { repo: f.repo, file: f.file } : {}) };
    const btn = el('button', { class: 'btn fr-ask-btn', title: 'ask the review agent or the coordinator about this', onclick: (e) => askField(e.currentTarget, at, { ...(gid ? { group: gid } : {}), ...(f ? { repo: f.repo, file: f.file } : {}), text: textOf(node) }) }, 'Ask about this');
    return el('div', { dataset: { entry: id } }, node, el('div', { class: 'fr-entry-qa' }, qs.length ? el('h3', {}, 'Questions') : null, qs.map(qaView), btn));
  }

  function fileView(id) {
    const m = M();
    const f = m.files.find((x) => `${x.repo}/${x.file}` === id);
    if (!f) return el('p', { class: 'meta' }, 'This file is no longer in the change.');
    const units = f.hunks.length ? f.hunks.map((h) => h.key) : [f.key];
    const fileComments = m.state.comments.filter((c) => c.repo === f.repo && c.file === f.file && (!c.loc || c.loc.line == null));
    return el(
      'div',
      { class: 'fr-doc' },
      h2(f.file.split('/').pop(), el('span', { class: 'meta' }, `  ${f.repo}/${f.file.split('/').slice(0, -1).join('/')}`)),
      el('div', { class: 'fr-meta' }, f.status !== 'M' ? badge(f.status === 'A' ? 'new' : f.status === 'D' ? 'deleted' : `renamed from ${f.old}`) : null, el('span', { class: 'fr-add-n' }, `+${f.add}`), el('span', { class: 'fr-del-n' }, `−${f.del}`), el('span', { class: 'meta' }, progressText(units)), ...f.signals.map((s) => el('span', { class: `fr-l-${signalLayerOf(s)}`, title: s.text }, badge(s.label, s.level === 'fact' ? 'fr-b-fact' : 'fr-b-fr'))), coverageNote(f), analysisNote(f), el('span', { class: 'fr-grow' }), el('button', { class: 'btn', onclick: (e) => e.currentTarget.closest('.fr-meta').after(editor('', (t) => post('comment', { at: { repo: f.repo, file: f.file, side: 'new', line: null }, text: t }), 'Comment')) }, 'Comment on the file'), markButton(units, 'File reviewed', 'V')),
      fileComments.map(commentView),
      units.map((u) => unitView(u)),
    );
  }

  function checkView() {
    const c = M().check;
    const row = (x) => el('li', {}, el('code', {}, x.at || '(file)'), ' ', x.msg);
    return el(
      'div',
      { class: 'fr-doc' },
      h2('Check'),
      el('p', { class: 'meta' }, 'What fr check says about the annotation file. The agent fixes it; fr check <dir> lists the same.'),
      c.annError ? el('p', { class: 'err' }, c.annError) : null,
      c.stale.length ? [el('h3', {}, 'May be stale'), el('ul', {}, c.stale.map((s) => el('li', {}, s)))] : null,
      c.errors.length ? [el('h3', {}, `${c.errors.length} errors`), el('ul', {}, c.errors.map(row))] : null,
      c.warnings.length ? [el('h3', {}, `${c.warnings.length} warnings`), el('ul', {}, c.warnings.map(row))] : null,
    );
  }

  // the questions and the files are one page each, whatever the switch says: an entry
  // selected there is scrolled to
  const PAGES = { questions: /^(asked|explanation):/, comments: /^comment:/, files: /^file:/ };
  const pageOf = (id) => Object.keys(PAGES).find((k) => PAGES[k].test(id)) ?? null;
  /** What the detail shows: 'whole', 'page:questions', 'page:files', or the entry's id. */
  const shownPage = () => (whole ? 'page:whole' : pageOf(sel) ? `page:${pageOf(sel)}` : sel);
  function pageView(page) {
    const sec = sections().find((x) => x.id === `s:${page}`);
    return el(
      'div',
      { class: 'fr-whole-doc' },
      page === 'questions'
        ? el('div', { class: 'fr-doc' }, el('button', { class: 'btn fr-ask-btn', onclick: (e) => askField(e.currentTarget, {}, null) }, 'Ask about the whole change'), ' ', el('button', { class: 'btn', onclick: () => showAgent() }, 'Show the agent'))
        : null,
      (sec?.items ?? []).map((x) => (x.head ? (x.level === 2 ? el('h3', { class: 'fr-page-kind' }, x.head) : el('h2', { class: 'fr-h2 fr-page-head' }, x.head)) : el('div', { dataset: { anchor: x.id } }, itemView(x.id)))),
    );
  }

  const itemView = (id) => withQuestions(id, itemBody(id));
  function itemBody(id) {
    const [kind, ...rest] = id.split(':');
    const key = rest.join(':');
    switch (kind) {
      case 'overview':
        return overviewView();
      case 'group':
        return groupView(+key);
      case 'ungrouped':
        return ungroupedView();
      case 'finding':
        return findingView(+key);
      case 'analysis':
        return analysisView(key);
      case 'dismissed':
        return dismissedView(key);
      case 'resolved-rest':
        return restView();
      case 'resolution':
        return resolutionView(key);
      case 'ghost':
        return ghostView(+key);
      case 'test':
        return testView(+key);
      case 'design':
        return designView(+key);
      case 'name':
        return nameView(+key);
      case 'contract':
        return contractView(+key);
      case 'rollout':
        return rolloutView();
      case 'explanation':
        return explanationView(+key);
      case 'asked':
        return askedView(key);
      case 'comment':
        return commentPageView(key);
      case 'file':
        return fileView(key);
      case 'check':
        return checkView();
    }
    return el('p', { class: 'meta' }, 'Nothing selected.');
  }

  function wholeView() {
    const m = M();
    return el('div', { class: 'fr-whole-doc' }, withQuestions('overview', overviewView()), m.groups.map((_, gi) => withQuestions(`group:${gi}`, groupView(gi))), m.ungrouped.length ? ungroupedView() : null);
  }

  function drawDetail(top = true) {
    const m = M();
    if (!m) return;
    try {
      detail.replaceChildren(whole ? wholeView() : pageOf(sel) ? pageView(pageOf(sel)) : itemView(sel));
    } catch (e) {
      console.error(e);
      detail.replaceChildren(el('p', { class: 'meta err' }, `could not show this: ${e.message}`));
    }
    if (top) detail.scrollTop = 0;
    if (find && !find.hunk.isConnected) closeFind('leave', false);
    placeProse();
    draws++;
    showCursor();
  }

  function draw() {
    btnWhole.sync();
    btnLayout.sync();
    syncSince();
    title.textContent = '';
    syncRound(null);
    if (!cur && !plansKnown) {
      explorer.replaceChildren();
      detail.replaceChildren(el('div', { class: 'fr-empty-state' }, el('h2', {}, 'Looking for reviews…'), el('p', { class: 'meta' }, 'Which of the open plans has a review in its project folder.')));
      return;
    }
    if (!cur) {
      explorer.replaceChildren();
      detail.replaceChildren(
        el(
          'div',
          { class: 'fr-empty-state' },
          el('h2', {}, 'No review to show'),
          el('p', {}, plans.length ? 'None of the open plans has a review in its project folder.' : 'There is no open plan.'),
          el('p', { class: 'meta' }, 'A review is the file .feature-review/annotations.json in the plan’s project folder (the feature’s folder, one worktree per service). The feature-review-prep agent writes it; fr <dir> shows the change without one.'),
        ),
      );
      return;
    }
    if (!data) {
      explorer.replaceChildren();
      detail.replaceChildren(el('div', { class: 'fr-empty-state' }, el('h2', {}, 'Reading the change…'), el('p', { class: 'meta' }, `${cur.title}: the worktrees' diffs, the annotations, fr's checks.`)));
      return;
    }
    if (data.none || data.error) {
      explorer.replaceChildren();
      detail.replaceChildren(el('div', { class: 'fr-empty-state' }, el('h2', {}, data.error ? 'Could not read the review' : 'No review here'), el('p', { class: data.error ? 'err' : 'meta' }, data.error ?? `${data.dir} has no .feature-review/annotations.json, nor has a folder in it.`)));
      return;
    }
    const m = data.model;
    unitMap = fileOfUnit();
    marks = new Set(m.state.marks);
    const c = m.check;
    title.textContent = m.name;
    syncRound(m);
    status.textContent = [c.errors.length ? `${c.errors.length} errors in the annotations` : '', c.stale.length ? 'annotations may be stale' : '', c.annError ?? ''].filter(Boolean).join(' · ');
    status.classList.toggle('err', Boolean(c.errors.length || c.annError));
    drawExplorer();
    drawDetail(false);
  }

  // ---------- actions and keys ----------
  function toggleWhole() {
    recordPlace();
    whole = !whole;
    savePos();
    btnWhole.sync();
    drawDetail();
    const at = whole ? detail.querySelector(`[data-anchor="${CSS.escape(sel)}"]`) : detail.firstElementChild;
    if (whole) toMiddle(at);
    cursorTo(at);
  }
  function toggleLayout() {
    layout = layout === 'split' ? 'unified' : 'split';
    store.set('layout', layout);
    btnLayout.sync();
    const keep = detail.scrollTop;
    drawDetail(false);
    detail.scrollTop = keep;
  }
  function move(d) {
    if (!visible.length) return;
    const i = visible.indexOf(sel);
    const next = visible[Math.max(0, Math.min(visible.length - 1, i < 0 ? 0 : i + d))];
    if (next !== sel) select(next, { record: false });
  }

  // the hunk cursor in the detail: J K move it, v marks it, a click puts it there
  let curUnit = null;
  const hunksShown = () => [...detail.querySelectorAll('.fr-hunk[data-unit]')];
  function showCursor() {
    for (const h of detail.querySelectorAll('.fr-cur')) h.classList.remove('fr-cur');
    if (curUnit) detail.querySelector(`.fr-hunk[data-unit="${CSS.escape(curUnit)}"]`)?.classList.add('fr-cur');
    drawLineCursor();
  }

  // the line cursor, as fr's: on a line of the pane (a line of code, a line of text as it
  // wraps here); j k move it, a click puts it there, A asks there. Kept as where it is in
  // the pane's content, so a redraw finds it again.
  let draws = 0;
  let cursorY = null;
  let linesKey = '';
  let linesCache = [];
  const curBar = el('div', { class: 'fr-cur-line', 'aria-hidden': 'true' });
  function lines() {
    const key = `${draws}|${detail.scrollHeight}|${detail.clientWidth}|${detail.querySelectorAll('.fr-editor, .fr-qa').length}`;
    if (key !== linesKey) (linesKey = key), (linesCache = linesOf(detail));
    return linesCache;
  }
  /** The line at y (in the content), else the nearest. */
  function lineAt(y) {
    let best = null;
    let d = Infinity;
    for (const l of lines()) {
      if (y >= l.top && y < l.bottom) return l;
      const dd = Math.min(Math.abs(y - l.top), Math.abs(y - l.bottom));
      if (dd < d) (d = dd), (best = l);
    }
    return best;
  }
  /** The cursor on the first line of `node` (an entry, a hunk), as fr's cursor on what was jumped to. */
  function cursorTo(node) {
    if (!node?.isConnected) return showCursor();
    const y = node.getBoundingClientRect().top - detail.getBoundingClientRect().top + detail.scrollTop;
    const bottom = y + node.getBoundingClientRect().height;
    const l = lines().find((x) => x.top >= y - 1 && x.top < bottom) ?? lineAt(y);
    if (l) setLine(l, false);
    else showCursor();
  }
  const cursorLine = () => (cursorY == null ? null : lineAt(cursorY));
  function drawLineCursor() {
    const l = cursorLine();
    if (!l) return curBar.remove();
    curBar.style.top = `${l.top}px`;
    curBar.style.height = `${l.bottom - l.top}px`;
    if (curBar.parentNode !== detail) detail.append(curBar);
  }
  function setLine(l, scroll = true) {
    if (!l) return;
    cursorY = (l.top + l.bottom) / 2;
    savePos();
    // its hunk is the hunk under the cursor (v, p, o, ! act on it)
    const h = lineElement(l).closest('.fr-hunk[data-unit]');
    if (h && h.dataset.unit !== curUnit) curUnit = h.dataset.unit;
    showCursor();
    if (!scroll) return;
    const pad = Math.min(60, detail.clientHeight / 6);
    if (l.top < detail.scrollTop + pad) detail.scrollTop = Math.max(0, l.top - pad);
    else if (l.bottom > detail.scrollTop + detail.clientHeight - pad) detail.scrollTop = l.bottom - detail.clientHeight + pad;
  }
  /**
   * ctrl-d ctrl-u (half a pane), ctrl-f ctrl-b, page down, page up (a pane): the pane
   * scrolls by that much and the cursor with it, where it was on screen (as vim's).
   */
  function pageMove(frac) {
    const ls = lines();
    if (!ls.length) return;
    const dy = Math.round(detail.clientHeight * frac);
    const l = cursorLine();
    const onScreen = l && l.bottom > detail.scrollTop && l.top < detail.scrollTop + detail.clientHeight;
    const y = (onScreen ? cursorY : detail.scrollTop + detail.clientHeight / 2) + dy;
    detail.scrollTop = Math.max(0, Math.min(detail.scrollHeight - detail.clientHeight, detail.scrollTop + dy));
    setLine(lineAt(Math.max(ls[0].top, Math.min(ls.at(-1).bottom - 1, y))));
  }
  /** The same in the list: the selection moves by the entries that fit in that much of it. */
  function pageList(frac) {
    const item = explorer.querySelector('.fr-item');
    const n = Math.max(1, Math.floor((explorer.clientHeight * Math.abs(frac)) / (item?.getBoundingClientRect().height || 40)));
    move(Math.sign(frac) * n);
  }
  const PAGE_KEYS = { d: 0.5, u: -0.5, f: 1, b: -1 };
  /** j k: the next, previous line; from the middle of the pane when the cursor is not on screen. */
  function moveLine(d) {
    const ls = lines();
    if (!ls.length) return;
    let l = cursorLine();
    const onScreen = l && l.bottom > detail.scrollTop && l.top < detail.scrollTop + detail.clientHeight;
    if (!onScreen) return setLine(lineAt(detail.scrollTop + detail.clientHeight / 2));
    setLine(ls[Math.max(0, Math.min(ls.length - 1, ls.indexOf(l) + d))]);
  }

  /**
   * A: asks at the cursor, as fr's A. A line of code: on that line; a line of a note: on the
   * note; a line of text: on that text (q.prose, fr's way), shown under its paragraph.
   */
  function askAtCursor() {
    const l = cursorLine();
    if (!l) return false;
    const node = lineElement(l);
    if (l.row) {
      const nums = [...l.row.querySelectorAll(':scope > td.fr-num[data-line]')];
      const td = nums.find((x) => x.dataset.side === 'new' && x.dataset.line) ?? nums.find((x) => x.dataset.line);
      if (td && node.closest('.fr-hunk')) return commentOnLine(td, true), true;
      // a row of cited code in a note: on the note (below); else nothing of its own
      if (!node.closest('[data-note]')) return false;
    }
    const prose = norm(lineText(detail, l));
    if (!prose) return false;
    const u = unitMap.get(node.closest('.fr-hunk')?.dataset.unit);
    const where = u ? { repo: u.f.repo, file: u.f.file, ...(u.h ? { hunk: u.h.key } : {}) } : {};
    const note = node.closest('[data-note]');
    const entryEl = node.closest('[data-entry]');
    const entry = entryEl?.dataset.entry ?? (pageOf(sel) || whole ? null : sel);
    const g = /^group:(\d+)$/.exec(entry ?? '');
    const group = g ? M().groups[+g[1]]?.gid : groupOfSel();
    const block = blockOf(node);
    const around = note ?? entryEl;
    const text = [`the line under their cursor ("this"): ${prose}`, block && block !== around ? `its paragraph:\n${textOf(block)}` : null, around ? `around it${entry && !note ? ` (${entry})` : ''}:\n${textOf(around).slice(0, 1500)}` : null].filter(Boolean).join('\n\n');
    const target = { ...where, ...(group ? { group } : {}), text };
    if (note) return askField(note, { callout: note.dataset.note, ...where, prose }, target), true;
    const at = { prose, ...(entry ? { entry } : {}), ...(group ? { group } : {}), ...where };
    const box = askField(block ?? node, at, target);
    if (block) putUnder(block, box); // (in a list item: at its end)
    return true;
  }
  /** Text as compared for a line asked on: without spaces (pieces of a line join without them in the page) or case. */
  const squash = (t) => norm(t).replace(/\s+/g, '').toLowerCase();
  // (an item of a flex or grid row is laid out as a block, but is part of that row's line)
  const isInline = (e) => /^(inline|contents)/.test(getComputedStyle(e).display) || /(flex|grid)$/.test(getComputedStyle(e.parentElement ?? e).display);
  /** The block a line is in, as the page lays it out: a paragraph, a list item, an entry's head, a cell's table. */
  function blockOf(node) {
    const cell = node.closest('td, th');
    if (cell && !cell.closest('table.fr-diff')) return cell.closest('table');
    let b = node;
    while (b && b !== detail && isInline(b)) b = b.parentElement;
    return b && b !== detail ? b : null;
  }
  /** Puts `box` under the block `b`: in a list item, at its end; elsewhere, after it. */
  const putUnder = (b, box) => (b.tagName === 'LI' ? b.append(box) : b.after(box));
  /** What is not text the reader reads there (a question shown, a field, code). */
  const NOT_TEXT = '.fr-qa, .fr-entry-qa, .fr-editor, .fr-ask-field, .fr-cur-line, button, table.fr-diff tr:not(.fr-below)';
  /** The block under `root` whose text has the line `want` (squashed): the deepest element that has it all. */
  function blockWith(root, want) {
    let at = null;
    for (let e = root; e; ) {
      const next = [...e.children].find((c) => !c.matches(NOT_TEXT) && squash(c.textContent).includes(want));
      if (!next) break;
      at = e = next;
    }
    return at ? blockOf(at) : null;
  }
  /**
   * The questions asked on a line of text (q.prose, here or in fr): under the block that
   * line is in, as fr puts them; else, asked here on an entry, at that entry's end.
   */
  function placeProse() {
    const m = M();
    if (!m) return;
    const qs = m.state.questions.filter((q) => q.prose && q.line == null && !q.callout);
    for (const q of qs) {
      const scope = q.entry ? detail.querySelector(`[data-entry="${CSS.escape(q.entry)}"]`) : null;
      if (q.entry && !scope) continue; // its entry is not shown
      const b = blockWith(scope ?? detail, squash(q.prose));
      if (b) putUnder(b, qaView(q, { inPlace: true }));
      else if (scope) scope.querySelector(':scope > .fr-entry-qa')?.insertBefore(qaView(q), scope.querySelector(':scope > .fr-entry-qa > .fr-ask-btn'));
    }
  }
  function setCursor(h, scroll = true) {
    if (!h) return;
    curUnit = h.dataset.unit;
    showCursor();
    if (!scroll) return;
    const top = h.getBoundingClientRect().top - detail.getBoundingClientRect().top;
    if (top < 0 || top > detail.clientHeight * 0.6) h.scrollIntoView({ block: 'start' });
  }
  /** The hunk under the cursor, else the first one on screen. */
  function cursorHunk() {
    const hs = hunksShown();
    const at = curUnit && hs.find((h) => h.dataset.unit === curUnit);
    if (at) return at;
    const top = detail.getBoundingClientRect().top;
    return hs.find((h) => h.getBoundingClientRect().bottom - top > 40) ?? hs[0] ?? null;
  }
  function hunkJump(d) {
    const hs = hunksShown();
    const at = cursorHunk();
    const i = at ? hs.indexOf(at) : -1;
    const h = hs[Math.max(0, Math.min(hs.length - 1, i + d))];
    setCursor(h);
    // the line cursor: on its first line
    const head = h?.querySelector('.fr-hunk-head');
    if (head) {
      const r = head.getBoundingClientRect();
      const y = r.top - detail.getBoundingClientRect().top + detail.scrollTop + r.height / 2;
      setLine(lineAt(y), false);
    }
  }
  /** v: the hunk reviewed (again: not), then on to the next one not reviewed. */
  async function markCursor() {
    const h = cursorHunk();
    if (!h) return;
    const u = h.dataset.unit;
    const on = !marked(u);
    curUnit = u;
    const written = setMarked([u], on);
    // (at once: not after it is written; on a resolution's page: the next there, else it stays, to decide on it)
    if (on && pageRound() == null) nextUnreviewed();
    else if (on) {
      const next = hunksShown().find((x) => !marked(x.dataset.unit));
      if (next) setCursor(next);
    }
    await written;
  }
  /** V: everything the detail shows reviewed (again: not). */
  function markShown() {
    const units = [...new Set(hunksShown().map((h) => h.dataset.unit))];
    if (units.length) setMarked(units, !units.every(marked));
  }
  /** n: the next hunk not reviewed, in reading order: in this view if it is here, else where it is. */
  function nextUnreviewed() {
    const m = M();
    if (!m) return;
    const shown = hunksShown();
    const i = shown.findIndex((h) => h.dataset.unit === curUnit);
    const changed = sinceChanged(); // (since a round: only what changed counts)
    const todo = (u) => !marked(u) && (!changed || changed.has(u));
    const here = shown.slice(i + 1).find((h) => todo(h.dataset.unit));
    if (here) return setCursor(here);
    const order = m.order;
    const from = Math.max(-1, order.findIndex((o) => o.unit === curUnit));
    const next = [...order.slice(from + 1), ...order.slice(0, from + 1)].find((o) => todo(o.unit));
    if (!next) return atf.toast('every hunk is reviewed');
    const gi = next.group != null ? m.groups.findIndex((g) => g.gid === next.group) : -1;
    const u = unitMap.get(next.unit);
    curUnit = next.unit;
    select(gi >= 0 ? `group:${gi}` : m.groups.length || !u ? 'ungrouped' : `file:${u.f.repo}/${u.f.file}`, { focusUnit: next.unit });
  }
  detail.addEventListener('click', (e) => {
    const num = e.target.closest('td.fr-num[data-line]');
    // the cursor goes where the reader clicks: a line number too (its field opens there)
    const y = e.clientY ? e.clientY - detail.getBoundingClientRect().top + detail.scrollTop : null;
    if (num) {
      const r = num.getBoundingClientRect();
      setLine(lineAt(y ?? r.top + r.height / 2 - detail.getBoundingClientRect().top + detail.scrollTop), false);
      return commentOnLine(num);
    }
    if (e.target.closest('a, button, textarea, input, .fr-editor')) return;
    const h = e.target.closest('.fr-hunk[data-unit]');
    if (h) setCursor(h, false);
    // the line cursor: on the line clicked
    setLine(lineAt(y), false);
  });
  const KEYS = [
    ['j k', 'next, previous item (in the list); the cursor a line down, up (in the detail; a click puts it on a line)'],
    ['J K', 'next, previous hunk in the detail (the cursor)'],
    ['ctrl-d ctrl-u', 'half a page down, up: the detail and its cursor (in the list: the selection)'],
    ['ctrl-f ctrl-b', 'a page down, up (also page down, page up)'],
    ['v', 'the hunk reviewed, on to the next one not reviewed (again: not reviewed)'],
    ['V', 'everything shown reviewed (again: not)'],
    ['u', 'the next hunk not reviewed, in reading order (as fr’s ]u; n is atf-web’s Needs you)'],
    ['ctrl-o ctrl-i', 'back, forward: where you were before a jump (an entry picked, a link, ⏎ in the peek, u); also ← → and the mouse’s buttons'],
    ['!', 'feedback on the hunk: helped, missing, wrong, unclear'],
    ['D', 'since the last round ended (fr round): only the hunks changed open, the rest folded (Since round n in the bar); D again: everything'],
    ['d', 'on a hunk: compare it with the last round instead of the base, only what changed since (base · round n in its head); again: the round before, … then the base'],
    ['R · x k', 'on a finding whose dismissal the coordinator proposed: accept it (dismissed) · keep it (it is not proposed again); also Dismiss it / Keep it on it'],
    ['x', 'on an entry to check (a finding, a caller, a contract, a test, a name, an analyser’s error: its note, its page, or in the list): dismiss it, w won’t fix (a deliberate choice) or n not relevant (the agent was wrong: also feedback), then why; it is not shown again, one like it comes folded. Dismissed, in the list: bring one back'],
    ['A', 'ask the agent at the cursor: a line of code, a note, a line of text (shown under its paragraph)'],
    ['p', 'peek at what the cursor’s line points at (a line of code: its whole file); in the peek: n N or 1-9 another place, ⏎ go there, o editor, esc close. A link or a cited place: click it (⌘-click a link: go there)'],
    ['o', 'open the hunk in your editor (atf-web’s terminal panel)'],
    ['click a line number', 'comment on that line'],
    ['in a comment or question', 'Markdown, formatted as you write: # - 1. > ``` at a line’s start, **bold** *italic* `code` [text](url) as you close them; ⌘B ⌘I ⌘E code ⌘K link ⇧⌘X struck ⇧⌘8 list ⇧⌘7 numbered ⇧⌘9 quote ⌥⌘1-3 heading (⌥⌘0 text) ⇧⌘E code block (its language: the field in the toolbar, or click its label), ↑ ↓ out of a code block or table to a new line before or after it, tab indents a list item; ⌘/ the Markdown source ⇄ formatted'],
    ['⏎ / l', 'from the list into the detail'],
    ['J K · 1-9 (in the list)', 'the next, the previous section; the section with that number in the index above the list'],
    ['/ (in the list)', 'filter the list (esc clears it, ⏎ or ↓ into the list)'],
    ['/ (in the review)', 'search the cursor’s hunk; Tab: this page (its code and text) and back. ↓ ↑ or ctrl-j ctrl-k the next, previous; ⏎ keeps the place, esc goes back; /…/ a regular expression. After: ctrl-j ctrl-k go on with it'],
    ['S', 'search the whole review (also Search in the bar): the code (folded hunks, removed lines too), the notes, findings, the agent’s prose, comments, answers; the results by chapter, with their excerpt; ⏎ goes there, the term marked; then ctrl-j ctrl-k the next, previous result; esc clears the marks'],
    ['tab · shift-tab', 'the next, the previous pane: the list, the review, the peek (when open)'],
    ['←', 'back to the list'],
    ['f 1-7 · f 0', 'show or hide a kind of notes and marks: agent, fr, coverage, your comments, questions, the threads others started, static analysis; all (also: Layers in the bar)'],
    ['a', 'hide the notes in and around the code (their gutter marks stay); again: show them'],
    ['h', 'hide the notes in the cursor’s hunk; again: show them'],
    ['W', 'hide the changes of whitespace and line endings (CRLF, LF); show on a hunk shows its own; again: show them all (also: Layers in the bar)'],
    ['w', 'the whole review ⇄ the selected item'],
    ['s', 'inline ⇄ side by side'],
    ['r', 'read the change and the annotations again'],
    ['?', 'these keys'],
  ];
  // ? the keys, with a field that narrows them (a key, or words of what it does)
  const helpRows = KEYS.map(([k, t]) => [el('tr', {}, el('td', {}, el('kbd', {}, k)), el('td', {}, t)), `${k} ${t}`.toLowerCase()]);
  const helpNone = el('p', { class: 'meta', hidden: true }, 'No key does that here. atf-web’s own keys: ⌘K, then ?');
  const helpFind = el('input', { class: 'fr-input fr-help-find', type: 'search', 'data-vi': 'off', placeholder: 'Find a key, or what it does', 'aria-label': 'Find a key' });
  helpFind.addEventListener('input', () => {
    const words = helpFind.value.toLowerCase().split(/\s+/).filter(Boolean);
    let n = 0;
    for (const [tr, text] of helpRows) n += (tr.hidden = !words.every((w) => text.includes(w))) ? 0 : 1;
    helpNone.hidden = n > 0;
  });
  helpFind.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') e.preventDefault(), helpFind.value ? ((helpFind.value = ''), helpFind.dispatchEvent(new Event('input'))) : closeHelp();
  });
  help.append(el('div', { class: 'fr-help-box' }, el('h3', {}, 'Review keys'), helpFind, el('div', { class: 'fr-help-scroll' }, el('table', {}, helpRows.map(([tr]) => tr)), helpNone), el('p', { class: 'meta' }, 'They work while the list or the detail has the focus. atf-web’s own keys: ⌘K, then ?')));
  // (a click beside the box closes it; in it, not: the field takes clicks)
  help.addEventListener('click', (e) => e.target === help && closeHelp());
  let helpFrom = null;
  function openHelp() {
    helpFrom = document.activeElement;
    help.hidden = false;
    helpFind.value = '';
    helpFind.dispatchEvent(new Event('input'));
    helpFind.focus();
  }
  function closeHelp() {
    help.hidden = true;
    (helpFrom?.isConnected ? helpFrom : detail).focus({ preventScroll: true });
  }
  /** An entry picked with the mouse: the keys to the review pane (J K v p … at once). With j k in the list they stay there. */
  const toPane = () => detail.focus({ preventScroll: true });
  // Tab, shift-Tab: between the panes (the list, the review, the peek when open), not
  // through every button; in a text field, Tab stays the field's
  function cyclePanes(e) {
    if (e.key !== 'Tab' || e.metaKey || e.ctrlKey || e.altKey || e.target.closest('input, textarea, select, [contenteditable]')) return false;
    const panes = [explorer, detail, ...(peekPane.hidden ? [] : [peekPane])];
    const at = panes.findIndex((p) => p.contains(document.activeElement));
    const next = panes[(Math.max(0, at) + (e.shiftKey ? -1 : 1) + panes.length) % panes.length];
    e.preventDefault();
    e.stopPropagation();
    next.focus({ preventScroll: true });
    return true;
  }
  root.addEventListener('keydown', cyclePanes, true);
  /** ctrl-o back, ctrl-i forward (as vim's jump list; [ ] are atf-web's). */
  function navKey(e) {
    // a page, half a page: in the pane that has the keys
    const page = e.metaKey || e.altKey || e.shiftKey ? null : e.ctrlKey ? PAGE_KEYS[e.key] : !e.ctrlKey && e.key === 'PageDown' ? 1 : !e.ctrlKey && e.key === 'PageUp' ? -1 : null;
    if (page != null && detail.contains(e.target)) return pageMove(page), true;
    if (page != null && e.target === explorer) return pageList(page), true;
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'j' || e.key === 'k') && detail.contains(e.target)) return againFind(e.key === 'j' ? 1 : -1), true;
    if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || (e.key !== 'o' && e.key !== 'i')) return false;
    e.key === 'o' ? navBack() : navForward();
    return true;
  }
  function common(e) {
    if (navKey(e)) return true;
    if (layerKey(e)) return true;
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    switch (e.key) {
      case 'w':
        toggleWhole();
        return true;
      case 's':
        toggleLayout();
        return true;
      case 'r':
        load(true);
        return true;
      case 'u':
        nextUnreviewed();
        return true;
      case 'S':
        openSearch();
        return true;
      case '?':
        help.hidden ? openHelp() : closeHelp();
        return true;
      case 'Escape':
        if (!help.hidden) return closeHelp(), true;
        // a search's marks left on the page (after ⏎, or an S result): gone (ctrl-j ctrl-k mark them again)
        if (highlights && CSS.highlights.has('fr-find')) return clearFind(), true;
        return false;
    }
    return false;
  }
  filterInput.addEventListener('input', () => {
    filterText = filterInput.value;
    drawExplorer();
    explorer.scrollTop = 0;
  });
  filterInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (filterInput.value) (filterInput.value = ''), (filterText = ''), drawExplorer();
      explorer.focus();
    } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      // to the list, on the first entry that matches
      e.preventDefault();
      if (visible.length && !visible.includes(sel)) select(visible[0], { record: false });
      explorer.focus();
    }
  });
  explorer.addEventListener('keydown', (e) => {
    if (e.target !== explorer) return;
    if (!e.metaKey && !e.ctrlKey && !e.altKey) {
      // J K: sections; 1-9: that section of the index; /: the filter
      const sec = e.key === 'J' ? () => moveSection(1) : e.key === 'K' ? () => moveSection(-1) : /^[1-9]$/.test(e.key) && !(fPending && performance.now() - fPending < 2000) ? () => { const s2 = filtered(sections())[Number(e.key) - 1]; if (s2) goSection(s2.id); } : e.key === '/' ? () => filterInput.focus() : null;
      if (sec) return e.preventDefault(), e.stopPropagation(), sec();
    }
    let done = common(e);
    if (!done && !e.metaKey && !e.ctrlKey && !e.altKey) {
      done = true;
      if (e.key === 'j' || e.key === 'ArrowDown') move(1);
      else if (e.key === 'k' || e.key === 'ArrowUp') move(-1);
      else if (e.key === 'Enter' || e.key === 'l' || e.key === 'ArrowRight') detail.focus();
      else if (e.key === 'x') dismissAtCursor(true);
      else done = false;
    }
    if (done) e.preventDefault(), e.stopPropagation();
  });
  detail.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) return;
    let done = common(e);
    if (!done && !e.metaKey && !e.ctrlKey && !e.altKey) {
      done = true;
      if (e.key === 'j' || e.key === 'ArrowDown') moveLine(1);
      else if (e.key === 'k' || e.key === 'ArrowUp') moveLine(-1);
      else if (e.key === '/') openFind();
      else if (e.key === 'J') hunkJump(1);
      else if (e.key === 'K') hunkJump(-1);
      else if (e.key === 'v') markCursor();
      else if (e.key === 'p' || e.key === 'o') {
        if (e.key === 'p' && cursorLine()) return e.preventDefault(), e.stopPropagation(), void peekAtCursor();
        const u = unitMap.get(cursorHunk()?.dataset.unit);
        if (u) e.key === 'p' ? (u.h ? peekHunk(u.f, u.h) : null) : editHunk(u.f, u.h);
      }
      else if (e.key === 'A') {
        if (askAtCursor()) return e.preventDefault();
        const h = cursorHunk();
        const u = h && unitMap.get(h.dataset.unit);
        if (u) askField(h.querySelector('.fr-hunk-head'), { repo: u.f.repo, file: u.f.file, ...(u.h ? { hunk: u.h.key } : {}), group: groupOfSel() }, { repo: u.f.repo, file: u.f.file, ...(u.h ? { hunk: u.h.key } : {}), group: groupOfSel() });
      }
      else if (e.key === 'V') markShown();
      else if (e.key === '!') {
        const b = cursorHunk()?.querySelector('.fr-hunk-head .fr-fb');
        if (b) openFeedback(b, { about: 'hunk' });
      }
      else if (e.key === 'h') toggleHunkNotes(cursorHunk());
      else if (e.key === 'D') toggleSince();
      else if (e.key === 'd') {
        const hk = cursorHunk();
        const uu = hk && unitMap.get(hk.dataset.unit);
        if (uu?.h) nextCompare(hk.dataset.unit);
        else atf.toast('d works on a hunk: put the cursor in one');
      }
      else if (e.key === 'R') {
        const i = findingAtCursor();
        const p = i != null && list(A(), 'findings')[i]?.$proposed;
        if (p) decideProposal(p.key, 'accept');
        else atf.toast('R accepts a dismissal the coordinator proposed: put the cursor on such a finding');
      }
      else if (e.key === 'x') dismissAtCursor();
      else if (e.key === 'ArrowLeft') explorer.focus();
      else done = false;
    }
    if (done) e.preventDefault(), e.stopPropagation();
  });

  detail.addEventListener('scroll', () => savePos(), { passive: true });
  // the whole review: the list follows what is on screen
  let spying = false;
  let spyQuiet = 0;
  detail.addEventListener('scroll', () => {
    if (!shownPage().startsWith('page:') || spying || performance.now() < spyQuiet) return;
    spying = true;
    requestAnimationFrame(() => {
      spying = false;
      // what the reader looks at: the middle of the pane, except near the top and the end
      // of the page, which cannot scroll there (the line then moves towards that edge, as
      // the entry selected does: toMiddle)
      const box = detail.getBoundingClientRect();
      const half = detail.clientHeight / 2;
      const left = detail.scrollHeight - detail.clientHeight - detail.scrollTop;
      const look = box.top + Math.min(detail.scrollTop, half) + Math.max(0, half - left);
      let at = null;
      for (const a of detail.querySelectorAll('[data-anchor]')) if (a.getBoundingClientRect().top <= look + 1) at = a.dataset.anchor;
      if (at && at !== sel) {
        sel = at;
        for (const x of explorer.querySelectorAll('.fr-item')) x.classList.toggle('fr-sel', x.dataset.id === at);
        centerSelected();
      }
    });
  });
  atf.key('w', 'Review: the whole review ⇄ the selected item', () => toggleWhole());
  atf.key('u', 'Review: the next hunk not reviewed', () => nextUnreviewed());

  applyLayers();
  draw();
  refreshPlans();
  return {
    unmount() {
      clearInterval(poll);
      root.remove();
    },
  };
}
