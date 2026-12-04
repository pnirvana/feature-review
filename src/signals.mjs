// Cheap objective signals (discovery §4, §9, §12 step 3): facts the tool checks itself,
// apart from what the agent says. Only git is needed.
//
// - Verified mechanical: a hunk that only changes whitespace, code moved unchanged
//   (here or in another file or service), a file renamed with its content unchanged, a
//   JVM file renamed or moved whose package line and imports alone changed, imports that
//   only follow a rename in the change (or are reordered).
// - Tests and code: each changed source file is paired with its tests by name (FooTest,
//   FooSpec, test_foo, …); a change to code without one to its test is noted, and so is
//   an existing test changed in the same change as its code ("made to match the code?").
import path from 'node:path';
import { git, fileTexts } from './workspace.mjs';
import { testSignals } from './asserts.mjs';
import { repoCoverage } from './coverage.mjs';
import { repoAnalysis } from './analysis.mjs';
import { unitIds } from './annotations.mjs';

/** The layer a signal belongs to, for showing or hiding it (f in the viewer): coverage, static analysis, or fr's other checks. */
const COVERAGE_KINDS = new Set(['covered', 'not-covered', 'partly-covered', 'branch-not-taken', 'coverage-stale']);
const ANALYSIS_KINDS = new Set(['analysis', 'analysis-stale']);
export const signalLayer = (s) => (COVERAGE_KINDS.has(s.kind) ? 'coverage' : ANALYSIS_KINDS.has(s.kind) ? 'analysis' : 'fr');

/** Line numbers as short spans: [7, 14, 18, 19] → "7, 14, 18-19". */
export function spans(ns) {
  const out = [];
  for (const n of [...ns].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

// ---------- mechanical ----------

/** Files where indentation is meaning (Python, YAML, Makefiles): a change of it is not whitespace only. */
const INDENT_MATTERS = /\.(py|ya?ml|mk|haml|pug|slim|coffee|nim)$|(^|\/)(Makefile|GNUmakefile)$/i;
const MIN_MOVED_CHARS = 20; // a moved block needs this many letters or digits (as git's --color-moved)
const GRAM = 3; // consecutive lines that must match elsewhere for a line to count as moved

/** Do a hunk's removed and added lines differ only in whitespace? (blank lines ignored) */
export function whitespaceOnly(lines, file) {
  const del = lines.filter(([t]) => t === '-').map(([, s]) => s);
  const add = lines.filter(([t]) => t === '+').map(([, s]) => s);
  if (!del.length && !add.length) return false;
  if (INDENT_MATTERS.test(file)) {
    // per line: the same indentation and the same words
    const norm = (xs) => xs.filter((s) => s.trim()).map((s) => `${s.match(/^\s*/)[0].replace(/\t/g, '    ').length}:${s.trim().split(/\s+/).join(' ')}`);
    return norm(del).join('\n') === norm(add).join('\n');
  }
  // the same words in the same order: re-indented, re-wrapped, spaces changed
  const words = (xs) => xs.join('\n').split(/\s+/).filter(Boolean).join(' ');
  return words(del) === words(add);
}

const significant = (s) => /[\p{L}\p{N}]/u.test(s);
const normLine = (s) => s.trim().replace(/\s+/g, ' ');
const alnum = (xs) => xs.reduce((n, s) => n + (s.match(/[\p{L}\p{N}]/gu)?.length ?? 0), 0);

// ---------- renames in a JVM language: the package line and the imports ----------

const JVM = /\.(java|kt|kts|groovy|scala)$/;
const PACKAGE = /^\s*package\s+([\w.]+)\s*;?\s*$/;
const IMPORT = /^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)(?:\s+as\s+\w+)?\s*;?\s*$/;
/** A source file's class by its path (src/<set>/<java|kotlin|groovy|scala>/a/b/C.java → a.b.C), else null. */
export function classOfPath(p) {
  const m = String(p ?? '').match(/(?:^|\/)src\/[^/]+\/(?:java|kotlin|groovy|scala)\/(.+)\.(?:java|kt|groovy|scala)$/);
  return m ? m[1].replace(/\//g, '.') : null;
}
/** The package an import names: the segments before the first capitalised one (a.b.C.m → a.b; a.b.* → a.b). */
const packageOf = (name) => {
  const parts = name.split('.');
  const i = parts.findIndex((x) => /^[A-Z]/.test(x));
  return (i < 0 ? parts.filter((x) => x !== '*') : parts.slice(0, i)).join('.');
};
/** The classes renamed or moved in the change: old name → new name (by their paths). */
export function renamedClasses(files) {
  const out = new Map();
  for (const f of files) {
    if (f.status !== 'R' || !JVM.test(f.file)) continue;
    const a = classOfPath(f.old);
    const b = classOfPath(f.file);
    if (a && b && a !== b) out.set(a, b);
  }
  return out;
}
/** An import as it reads after the renames: a.Old → b.New, a.Old.m → b.New.m (the longest renamed class it starts with). */
const afterRenames = (name, renames) => {
  let best = null;
  for (const k of renames.keys()) if ((name === k || name.startsWith(`${k}.`)) && (!best || k.length > best.length)) best = k;
  return best ? renames.get(best) + name.slice(best.length) : name;
};
/**
 * Does a JVM file change nothing but its package line and imports, all of them explained?
 * Each removed import must come back as it reads after the renames in the change (or be of
 * the file's new package: no import needed there any more); each added one must be such a
 * renamed import, or of its old package (moved away from it: now needed). Anything else (a
 * new import of another class, a changed line of code) is not mechanical. → the reason, or null.
 */
export function importsOnly(f, renames) {
  if (!JVM.test(f.file) || !f.hunks?.length) return null;
  const del = [];
  const add = [];
  for (const h of f.hunks) for (const [t, s] of h.lines) if (t !== ' ' && s.trim()) (t === '-' ? del : add).push(s);
  const pkg = { '-': del.map((s) => s.match(PACKAGE)?.[1]).filter(Boolean), '+': add.map((s) => s.match(PACKAGE)?.[1]).filter(Boolean) };
  const imports = (xs) => xs.filter((s) => !PACKAGE.test(s)).map((s) => s.match(IMPORT)?.[1] ?? null);
  const gone = imports(del);
  const come = imports(add);
  if (gone.includes(null) || come.includes(null)) return null; // a line that is neither
  if (pkg['-'].length > 1 || pkg['+'].length > 1 || pkg['-'].length !== pkg['+'].length) return null;
  if (pkg['-'].length && f.status !== 'R') return null; // a package changed in place: the file must move with it
  const oldPkg = pkg['-'][0] ?? null;
  const newPkg = pkg['+'][0] ?? null;
  const left = [...come];
  for (const g of gone) {
    const i = left.indexOf(afterRenames(g, renames));
    if (i >= 0) left.splice(i, 1);
    else if (!(newPkg && packageOf(g) === newPkg)) return null;
  }
  if (!left.every((a) => oldPkg && packageOf(a) === oldPkg)) return null;
  if (f.status === 'R') return oldPkg ? `moved from package ${oldPkg}: its package line and imports only` : 'renamed: its imports only';
  return gone.some((g) => afterRenames(g, renames) !== g) ? 'its imports follow a rename in the change' : 'its imports reordered';
}

/**
 * The runs of a hunk: maximal blocks of removed or of added lines, each as its significant
 * lines (a line of only punctuation, `}`, is left out; it needs no proof).
 */
function runs(h) {
  const out = [];
  let cur = null;
  h.lines.forEach(([t, s], i) => {
    if (t === ' ') return void (cur = null);
    if (!cur || cur.t !== t) out.push((cur = { t, lines: [] }));
    if (significant(s)) cur.lines.push({ i, s: normLine(s) });
  });
  return out.filter((r) => r.lines.length);
}

/**
 * Moved code across the whole change: a removed line is moved when it is part of GRAM
 * consecutive lines added somewhere (and the other way round); a shorter block must be
 * found whole. → Map hunk key → {moved: lines moved, of: significant lines changed, with: Set of hunk keys}
 */
function movedLines(hunks) {
  const all = hunks.flatMap(({ h }) => runs(h).map((r) => ({ ...r, key: h.key })));
  const grams = { '+': new Map(), '-': new Map() }; // side → gram → Set of hunk keys
  const whole = { '+': [], '-': [] }; // side → [{text, key}] for short blocks
  for (const r of all) {
    const ls = r.lines.map((l) => l.s);
    whole[r.t].push({ text: `\n${ls.join('\n')}\n`, key: r.key });
    for (let i = 0; i + GRAM <= ls.length; i++) {
      const g = ls.slice(i, i + GRAM).join('\n');
      if (!grams[r.t].has(g)) grams[r.t].set(g, new Set());
      grams[r.t].get(g).add(r.key);
    }
  }
  // each side's blocks as one text, to find a short block with one search
  const joined = {};
  for (const t of ['+', '-']) {
    let text = '';
    const starts = [];
    for (const w of whole[t]) {
      starts.push([text.length, w.key]);
      text += w.text;
    }
    joined[t] = { text, starts };
  }
  const blockAt = (t, pos) => {
    const st = joined[t].starts;
    let lo = 0;
    let hi = st.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (st[mid][0] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return st[lo]?.[1];
  };
  const out = new Map();
  for (const r of all) {
    const other = r.t === '-' ? '+' : '-';
    const ls = r.lines.map((l) => l.s);
    const covered = new Array(ls.length).fill(false);
    const with_ = new Set();
    if (ls.length < GRAM) {
      const text = `\n${ls.join('\n')}\n`;
      // blocks end in \n and start with \n: a match never spans two of them
      const at = alnum(ls) >= MIN_MOVED_CHARS ? joined[other].text.indexOf(text) : -1;
      if (at >= 0) covered.fill(true), with_.add(blockAt(other, at));
    } else {
      const hits = [];
      for (let i = 0; i + GRAM <= ls.length; i++) {
        const keys = grams[other].get(ls.slice(i, i + GRAM).join('\n'));
        if (!keys) continue;
        for (let k = i; k < i + GRAM; k++) covered[k] = true;
        hits.push([i, keys]);
      }
      // a covered stretch too short to mean anything (`return x;` three times) does not count
      let a = 0;
      while (a < ls.length) {
        if (!covered[a]) {
          a++;
          continue;
        }
        let b = a;
        while (b < ls.length && covered[b]) b++;
        if (alnum(ls.slice(a, b)) < MIN_MOVED_CHARS) covered.fill(false, a, b);
        a = b;
      }
      for (const [i, keys] of hits) if (covered[i]) for (const k of keys) with_.add(k);
    }
    const o = out.get(r.key) ?? { moved: 0, of: 0, with: new Set() };
    o.moved += covered.filter(Boolean).length;
    o.of += ls.length;
    if (covered.some(Boolean)) for (const k of with_) if (k !== r.key) o.with.add(k);
    out.set(r.key, o);
  }
  return out;
}

// ---------- tests and code ----------

const CODE = /\.(java|groovy|kt|kts|scala|py|js|mjs|cjs|ts|tsx|jsx|go|rb|cs|php|rs|swift)$/i;
const TEST_DIR = /(^|\/)(src\/(test|it|integration[-_]?test|functional[-_]?test)[^/]*\/|tests?\/|__tests__\/|spec\/)/;
const TEST_NAME = [/^(.+?)(?:Tests?|IT|ITCase|IntegrationTest|Spec|Specification)$/, /^(.+?)[._](?:test|spec)$/, /^test_(.+)$/];
const stem = (file) => path.basename(file).replace(/\.[^.]+$/, '');

/** Is this a test file? → the name of what it tests (null: a test that names no subject), or undefined: not a test. */
export function testSubject(file) {
  if (!CODE.test(file)) return undefined;
  const s = stem(file);
  for (const re of TEST_NAME) {
    const m = s.match(re);
    if (m) return m[1];
  }
  return TEST_DIR.test(file) ? null : undefined;
}
const isCode = (file) => CODE.test(file) && testSubject(file) === undefined;
const subjectKey = (s) => s.toLowerCase().replace(/[_-]/g, '');

/** Every file of a repository's working tree, tracked or not (.gitignore respected). */
async function repoFiles(r) {
  const res = await git(r.dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return res.ok ? res.out.split('\0').filter(Boolean) : [];
}

// ---------- all signals ----------

/**
 * The signals of a workspace (loadWorkspace()).
 * → {units: Map unit → [signal], files: Map "repo\0file" → [signal], mechanical: Set of units,
 *    codeOfTest: Map test file → [its code files in the change], testsOfCode: the other way,
 *    coverage: Map file → {lines: Map new line → 'covered'|'partly'|'missed', stale},
 *    reports: Map repo → [{file, mtime}] (the JaCoCo reports found),
 *    analysis: Map repo → [{file, mtime, error?}] (the SARIF reports found)}
 * A signal is {kind, label (a badge), text, level: 'fact' | 'warn' | 'info', pair?: [file]
 * (the paired test or code, a jump target)}; files are "repo\0file".
 */
export async function computeSignals(ws) {
  const units = new Map();
  const files = new Map();
  const mechanical = new Set();
  const codeOfTest = new Map();
  const coverage = new Map();
  const reports = new Map();
  const analysis = new Map();
  const testsOfCode = new Map();
  const add = (map, k, s) => map.set(k, [...(map.get(k) ?? []), s]);
  const ids = new Map(unitIds(ws).map((u) => [u.unit, u.id]));
  const repos = ws.repos.filter((r) => !r.error);

  // mechanical
  const hunks = repos.flatMap((r) => r.files.flatMap((f) => f.hunks.map((h) => ({ f, h }))));
  const moved = movedLines(hunks);
  for (const { f, h } of hunks) {
    if (whitespaceOnly(h.lines, f.file)) {
      mechanical.add(h.key);
      add(units, h.key, { kind: 'whitespace', label: 'WHITESPACE ONLY', text: '', level: 'fact' });
      continue;
    }
    const m = moved.get(h.key);
    if (!m?.moved) continue;
    const dir = h.lines.some(([t]) => t === '+') ? (h.lines.some(([t]) => t === '-') ? 'from/to' : 'from') : 'to';
    const where = [...m.with].map((k) => ids.get(k)).filter(Boolean);
    const whereText = where.length ? ` ${dir} ${where.slice(0, 3).join(', ')}${where.length > 3 ? ', …' : ''}` : ' within this hunk';
    if (m.moved === m.of) {
      mechanical.add(h.key);
      add(units, h.key, { kind: 'moved', label: 'MOVED', text: whereText.trim(), level: 'fact' });
    } else add(units, h.key, { kind: 'partly-moved', label: 'PARTLY MOVED', text: `${m.moved} of ${m.of} changed lines${whereText}`, level: 'info' });
  }
  // classes renamed or moved, in any service: the imports that follow them elsewhere count too
  const renames = renamedClasses(repos.flatMap((r) => r.files));
  for (const r of repos)
    for (const f of r.files) {
      if (!f.hunks.length && f.status === 'R' && !f.binary) {
        mechanical.add(f.key);
        add(units, f.key, { kind: 'renamed', label: 'RENAMED ONLY', text: 'content unchanged', level: 'fact' });
        continue;
      }
      const why = f.hunks.some((h) => mechanical.has(h.key)) ? null : importsOnly(f, renames);
      if (!why) continue;
      for (const h of f.hunks) {
        mechanical.add(h.key);
        add(units, h.key, { kind: f.status === 'R' ? 'renamed' : 'imports', label: f.status === 'R' ? 'RENAMED' : 'IMPORTS ONLY', text: why, level: 'fact' });
      }
    }

  // coverage of the changed lines, from the JaCoCo reports a build left (src/coverage.mjs)
  const ago = (ms) => {
    const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
    return m < 60 ? `${m}m old` : m < 2880 ? `${Math.round(m / 60)}h old` : `${Math.round(m / 1440)}d old`;
  };
  for (const r of repos) {
    const cov = repoCoverage(r, ws.manifest ?? {});
    reports.set(r.name, cov.reports);
    for (const [k, c] of cov.files) coverage.set(k, c);
    for (const f of r.files) {
      const c = cov.files.get(`${r.name}\0${f.file}`);
      if (!c) continue;
      if (c.stale) {
        add(files, `${r.name}\0${f.file}`, { kind: 'coverage-stale', label: 'COVERAGE OUT OF DATE', text: `the report (${ago(c.reportTime)}) is older than this file: build again to see its lines`, level: 'info' });
        continue;
      }
      for (const h of f.hunks) {
        if (mechanical.has(h.key)) continue;
        const added = h.lines.filter(([t]) => t === '+').map(([, , , n]) => n).filter((n) => c.lines.has(n));
        if (!added.length) continue;
        const missed = added.filter((n) => c.lines.get(n) === 'missed');
        const partly = added.filter((n) => c.lines.get(n) === 'partly');
        const n = added.length;
        // the lines by number, to find them without scanning for the dots
        const where = [missed.length && `not run: ${spans(missed)}`, partly.length && `branches not taken: ${spans(partly)}`].filter(Boolean).join('; ');
        if (missed.length) add(units, h.key, { kind: 'not-covered', label: 'NOT COVERED', text: `${missed.length} of ${n} changed lines · ${where}`, level: 'warn' });
        else if (partly.length) add(units, h.key, { kind: 'partly-covered', label: 'BRANCHES NOT TAKEN', text: `${partly.length} of ${n} changed lines · ${where}`, level: 'warn' });
        else add(units, h.key, { kind: 'covered', label: 'COVERED', text: `a test runs all ${n} changed lines`, level: 'info' });
        // under a line with a branch not taken, when the code says which: an if or loop whose
        // body never ran was never entered; whose body ran, never skipped (two branches only)
        for (const ln of partly) {
          const b = c.branches.get(ln);
          const at = h.lines.findIndex(([t, , , x]) => t !== '-' && x === ln);
          const text = h.lines[at][1];
          const kw = text.match(/^\s*(?:\}\s*else\s+)?(if|while|for)\b.*\{\s*$/)?.[1];
          if (!kw || b.missed + b.taken !== 2) continue;
          const body = h.lines.slice(at + 1).find(([t, s]) => t !== '-' && /[\p{L}\p{N}]/u.test(s));
          const ran = body && c.lines.get(body[3]);
          if (!ran) continue;
          const what = kw === 'if' ? 'this if' : 'this loop';
          add(units, h.key, {
            kind: 'branch-not-taken',
            label: ran === 'missed' ? 'NEVER ENTERED' : 'NEVER SKIPPED',
            text: ran === 'missed' ? `no test enters ${what}` : `every test enters ${what}`,
            level: 'warn',
            at: { side: 'new', line: ln },
          });
        }
      }
    }
  }

  // static analysis of the changed lines, from the SARIF reports a build or linter left (src/analysis.mjs)
  for (const r of repos) {
    const an = repoAnalysis(r, ws.manifest ?? {}, ws.root);
    analysis.set(r.name, an.reports);
    for (const f of r.files) {
      const k = `${r.name}\0${f.file}`;
      const a = an.files.get(k);
      if (!a) continue;
      if (a.stale) {
        add(files, k, { kind: 'analysis-stale', label: 'ANALYSIS OUT OF DATE', text: `the report (${ago(a.reportTime)}) is older than this file: run the analysis again to see its issues`, level: 'info' });
        continue;
      }
      for (const h of f.hunks) {
        if (mechanical.has(h.key)) continue; // moved or reformatted: whatever it has, it had before
        const lines = new Set(h.lines.filter(([t]) => t === '+').map(([, , , n]) => n));
        for (const i of a.issues.filter((x) => lines.has(x.line)))
          add(units, h.key, {
            kind: 'analysis',
            label: i.tool.toUpperCase(),
            text: `${i.rule ? `${i.rule}: ` : ''}${i.text}`,
            level: i.level === 'note' ? 'info' : 'warn',
            severity: i.level,
            at: { side: 'new', line: i.line },
            ...(i.help ? { help: i.help } : {}),
          });
      }
    }
  }

  // tests and code, per repository (a test lives with its code)
  await Promise.all(
    repos.map(async (r) => {
      const changed = new Map(r.files.map((f) => [f.file, f]));
      const all = new Set([...(await repoFiles(r)), ...changed.keys()]);
      const testsOf = new Map(); // subject key → [file]
      for (const p of all) {
        const s = testSubject(p);
        if (s) testsOf.set(subjectKey(s), [...(testsOf.get(subjectKey(s)) ?? []), p]);
      }
      const codeChanged = new Map(); // subject key → [changed code file]
      for (const f of r.files) if (isCode(f.file) && f.status !== 'D') codeChanged.set(subjectKey(stem(f.file)), [...(codeChanged.get(subjectKey(stem(f.file))) ?? []), f]);
      const fk = (f) => `${f.repo}\0${f.file}`;

      for (const f of r.files) {
        if (!isCode(f.file) || f.status === 'D') continue;
        const us = f.hunks.length ? f.hunks.map((h) => h.key) : [f.key];
        if (us.every((u) => mechanical.has(u))) continue; // nothing a test would catch
        const tests = testsOf.get(subjectKey(stem(f.file))) ?? [];
        const touched = tests.filter((t) => changed.has(t));
        const names = (xs) => xs.map((t) => path.basename(t)).join(', ');
        if (!tests.length) add(files, fk(f), { kind: 'no-test', label: 'NO TEST', text: 'none found by name', level: 'info' });
        else if (!touched.length) add(files, fk(f), { kind: 'test-unchanged', label: 'TEST NOT CHANGED', text: names(tests), level: 'warn' });
        else add(files, fk(f), { kind: 'test-changed', label: 'TEST CHANGED', text: names(touched), level: 'info', pair: touched.map((t) => `${r.name}\0${t}`) });
      }

      // weakened tests: assertions removed or loosened, tests disabled, … (src/asserts.mjs)
      await Promise.all(
        r.files
          .filter((t) => testSubject(t.file) !== undefined && t.status !== 'D' && t.hunks.length)
          .map(async (t) => {
            const ts = testSignals(t, await fileTexts(r, t));
            for (const [k, list] of ts.units) for (const x of list) if (!mechanical.has(k)) add(units, k, x);
            for (const x of ts.file) add(files, fk(t), x);
          }),
      );

      for (const t of r.files) {
        const s = testSubject(t.file);
        if (!s) continue;
        const code = codeChanged.get(subjectKey(s)) ?? [];
        if (code.length) {
          codeOfTest.set(fk(t), code.map(fk));
          for (const f of code) testsOfCode.set(fk(f), [...(testsOfCode.get(fk(f)) ?? []), fk(t)]);
        }
        const pair = code.length ? { pair: code.map(fk) } : {};
        if (t.status === 'D') {
          add(files, fk(t), { kind: 'test-deleted', label: 'TEST DELETED', text: code.length ? `${code.map((f) => path.basename(f.file)).join(', ')} changes too` : '', level: 'warn', ...pair });
          continue;
        }
        if (code.length) add(files, fk(t), { kind: 'tests', label: 'TESTS', text: `${code.map((f) => path.basename(f.file)).join(', ')}, changed too`, level: 'info', ...pair });
        if (!code.length) continue;
        // an existing test's lines changed or removed, with its code: the expected values may have been made to fit
        for (const h of t.hunks)
          if (h.lines.some(([x, line]) => x === '-' && significant(line)) && !mechanical.has(h.key)) {
            const withCode = `with its code (${code.map((f) => path.basename(f.file)).join(', ')}): which side is right?`;
            // an expected value changed already says what changed: it gets the code beside it
            const exp = units.get(h.key)?.find((x) => x.kind === 'expected-changed');
            if (exp) exp.text += `, ${withCode}`;
            else {
              const l = h.lines.find(([x, line]) => x === '-' && significant(line));
              add(units, h.key, { kind: 'test-with-code', label: 'EXISTING TEST CHANGED', text: withCode, level: 'warn', at: { side: 'old', line: l[2] } });
            }
          }
      }
    }),
  );
  return { units, files, mechanical, codeOfTest, testsOfCode, coverage, reports, analysis };
}
