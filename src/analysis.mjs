// Static analysis of the changed lines, from the SARIF reports a build or a linter left in
// the worktrees (discovery §9, as Sonar's "new code"): the issues on the lines the change
// added. What the whole file has is the CI's quality gate; what this change brings in is
// the review's. No report: no signal, never a failure.
//
// SARIF (2.1.0) is what most analysers write: SpotBugs (sarifOutput), PMD and CPD (format
// sarif), Checkstyle, Error Prone (via a converter), ruff, Semgrep, ansible-lint,
// kube-linter, … One reader for all of them.
//
// Reports: <dir>/feature-review.toml `[analysis] <worktree> = ["path/to/report.sarif", …]`,
// else found: `*.sarif`, `*.sarif.json` or `*sarif*.json` under a `target/` or `build/`
// of any module, or at the worktree's top. And always those the prep agent left in
// <dir>/.feature-review/analysis/<worktree>/ (it runs the analysers in a copy of the
// worktree: its paths are the copy's, matched to the change's files by their end). A
// report older than a file says nothing about that file's lines (they moved).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP = new Set(['node_modules', 'src', '.git', '.idea', '.mvn', '.gradle', '.feature-review', '.venv', 'venv', '__pycache__']);
const MAX_DEPTH = 5;
const IS_SARIF_NAME = /\.sarif$|\.sarif\.json$|sarif.*\.json$/i;

/** The reports the prep agent left for a worktree: <root>/.feature-review/analysis/<name>/ (two levels: a module's own folder). */
export function agentReports(root, name) {
  const out = [];
  const walk = (d, depth) => {
    let es = [];
    try {
      es = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of es) {
      const p = path.join(d, e.name);
      if (e.isFile() && /\.(sarif|json)$/i.test(e.name)) out.push(p);
      else if (e.isDirectory() && depth < 2) walk(p, depth + 1);
    }
  };
  if (root && name) walk(path.join(root, '.feature-review', 'analysis', name), 0);
  return out.filter(isSarif).sort();
}

/** The SARIF reports under a worktree (build outputs: target/, build/; and its top). */
export function findSarif(dir) {
  const out = [];
  const entries = (d) => {
    try {
      return fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  // a build directory: its reports, a few levels down (target/spotbugsSarif.json, build/reports/pmd/main.sarif)
  const inBuild = (d, depth) => {
    for (const e of entries(d)) {
      const p = path.join(d, e.name);
      if (e.isFile() && IS_SARIF_NAME.test(e.name)) out.push(p);
      else if (e.isDirectory() && depth < 3 && !['classes', 'test-classes', 'generated-sources', 'tmp', 'lib', 'libs'].includes(e.name)) inBuild(p, depth + 1);
    }
  };
  const walk = (d, depth) => {
    for (const e of entries(d)) {
      const p = path.join(d, e.name);
      if (e.isFile()) {
        if (depth === 0 && IS_SARIF_NAME.test(e.name)) out.push(p);
      } else if (e.isDirectory()) {
        if (e.name === 'target' || e.name === 'build') inBuild(p, 0);
        else if (depth < MAX_DEPTH && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(p, depth + 1);
      }
    }
  };
  walk(dir, 0);
  return out.filter(isSarif);
}
const isSarif = (file) => {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(2000);
    const n = fs.readSync(fd, buf, 0, 2000, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, n).toString();
    return /"runs"\s*:/.test(head) || /sarif/i.test(head);
  } catch {
    return false;
  }
};

/** A SARIF message's text: its own, or its rule's message string with the arguments in. */
function messageText(msg, rule) {
  if (!msg) return '';
  if (msg.text) return msg.text;
  const tpl = msg.id && rule?.messageStrings?.[msg.id]?.text;
  if (tpl) return tpl.replace(/\{(\d+)\}/g, (_, i) => msg.arguments?.[Number(i)] ?? '');
  return '';
}

/** A URI in a report, as a path: absolute (file:…, or resolved against its base), or relative as written. */
function uriPath(loc, bases) {
  let uri = loc?.uri;
  if (!uri) return null;
  if (loc.uriBaseId && bases[loc.uriBaseId]?.uri) {
    const base = bases[loc.uriBaseId].uri;
    try {
      uri = new URL(uri, base.endsWith('/') ? base : `${base}/`).href;
    } catch {}
  }
  if (/^file:/i.test(uri)) {
    try {
      return fileURLToPath(uri);
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri)) return null; // http:… and the like: no file here
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

/**
 * A SARIF report's issues. → [{path (absolute, or relative as the report wrote it), line,
 * endLine, level: 'error' | 'warning' | 'note', tool, rule, text, help?}] (suppressed
 * ones and those a baseline marks absent left out)
 */
export function parseSarif(json) {
  const doc = typeof json === 'string' ? JSON.parse(json) : json;
  const out = [];
  for (const run of Array.isArray(doc?.runs) ? doc.runs : []) {
    const driver = run.tool?.driver ?? {};
    const tool = driver.name ?? 'analysis';
    const rules = [driver, ...(run.tool?.extensions ?? [])].flatMap((c) => c.rules ?? []);
    const byId = new Map(rules.map((r) => [r.id, r]));
    const bases = run.originalUriBaseIds ?? {};
    for (const res of Array.isArray(run.results) ? run.results : []) {
      if (res.suppressions?.some((s) => s.status !== 'rejected')) continue;
      if (res.baselineState === 'absent') continue;
      const rule = (Number.isInteger(res.ruleIndex) && rules[res.ruleIndex]) || byId.get(res.ruleId) || byId.get(res.rule?.id) || null;
      const ruleId = res.ruleId ?? res.rule?.id ?? rule?.id ?? '';
      const level = res.level ?? rule?.defaultConfiguration?.level ?? 'warning';
      if (level === 'none') continue;
      const text = messageText(res.message, rule) || rule?.shortDescription?.text || rule?.fullDescription?.text || ruleId;
      const help = rule?.helpUri ?? null;
      for (const loc of res.locations ?? []) {
        const pl = loc.physicalLocation;
        const p = uriPath(pl?.artifactLocation, bases);
        const line = pl?.region?.startLine;
        if (!p || !Number.isInteger(line)) continue;
        out.push({ path: p, line, endLine: Number.isInteger(pl.region.endLine) ? pl.region.endLine : line, level, tool, rule: ruleId, text: String(text).trim(), ...(help ? { help } : {}) });
      }
    }
  }
  return out;
}

/**
 * The issues on a repository's changed lines. manifest: the feature's settings.
 * → {reports: [{file, mtime, error?}], files: Map "repo\0file" → {issues: [{line (where it
 * shows: an added line), endLine, level, tool, rule, text, help?}], stale, report, reportTime}}
 * (only changed files a report has issues in)
 */
export function repoAnalysis(r, manifest = {}, root = null) {
  const want = manifest.analysis?.[r.name];
  const own = (Array.isArray(want) ? want : typeof want === 'string' ? [want] : null)?.map((p) => path.resolve(r.dir, p)) ?? findSarif(r.dir);
  const paths = [...new Set([...own, ...agentReports(root, r.name)])];
  const reports = [];
  const issues = []; // {…issue, report, mtime}
  for (const p of paths) {
    let st;
    let list;
    try {
      st = fs.statSync(p);
      list = parseSarif(fs.readFileSync(p, 'utf8'));
    } catch (e) {
      if (st) reports.push({ file: p, mtime: st.mtimeMs, error: String(e.message ?? e) });
      continue;
    }
    reports.push({ file: p, mtime: st.mtimeMs });
    for (const i of list) issues.push({ ...i, report: p, mtime: st.mtimeMs });
  }
  const files = new Map();
  if (!issues.length) return { reports, files };
  const real = (() => {
    try {
      return fs.realpathSync(r.dir);
    } catch {
      return r.dir;
    }
  })();
  // a report's path, as one of the change's files: relative to the worktree, or (SpotBugs
  // names files from the source root: a/b/Foo.java) the changed file it is the end of
  const changed = r.files.filter((f) => f.status !== 'D');
  const fileOf = (p) => {
    if (path.isAbsolute(p)) {
      for (const top of [r.dir, real]) {
        const rel = path.relative(top, p);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) return changed.find((f) => f.file === rel.split(path.sep).join('/')) ?? null;
      }
      // elsewhere (a copy of the worktree the analyser ran in): the changed file it ends with, the longest
      const q = p.split(path.sep).join('/');
      return changed.filter((f) => q.endsWith(`/${f.file}`)).sort((a, b) => b.file.length - a.file.length)[0] ?? null;
    }
    const rel = p.replace(/^\.\//, '');
    return changed.find((f) => f.file === rel) ?? changed.filter((f) => f.file.endsWith(`/${rel}`)).sort((a, b) => a.file.length - b.file.length)[0] ?? null;
  };
  const seen = new Set();
  for (const i of issues) {
    const f = fileOf(i.path);
    if (!f) continue;
    // the lines the change added; an issue spanning several shows on the first of them
    const added = new Set(f.hunks.flatMap((h) => h.lines.filter(([t]) => t === '+').map(([, , , n]) => n)));
    let at = null;
    for (let n = i.line; n <= Math.max(i.line, Math.min(i.endLine, i.line + 200)); n++)
      if (added.has(n)) {
        at = n;
        break;
      }
    const k = `${r.name}\0${f.file}`;
    const e = files.get(k) ?? { issues: [], stale: false, report: i.report, reportTime: i.mtime, file: f };
    if (i.mtime < e.reportTime) Object.assign(e, { report: i.report, reportTime: i.mtime }); // the oldest report naming the file decides staleness
    files.set(k, e);
    if (at == null) continue;
    const dup = `${k}\0${at}\0${i.tool}\0${i.rule}\0${i.text}`;
    if (seen.has(dup)) continue;
    seen.add(dup);
    const { path: _p, report: _r, mtime: _m, ...rest } = i;
    e.issues.push({ ...rest, line: at, from: i.line });
  }
  for (const [k, e] of files) {
    let mtime = 0;
    try {
      mtime = fs.statSync(path.join(r.dir, e.file.file)).mtimeMs;
    } catch {}
    e.stale = mtime > e.reportTime;
    delete e.file;
    if (!e.issues.length && !e.stale) files.delete(k);
  }
  return { reports, files };
}

const ANALYSABLE = /\.(java|kt|kts|groovy|scala|py|js|mjs|ts|go)$/;

/**
 * What `fr check` says about the analysis (the prep agent runs it: its skill's
 * references/analysis.md): the worktrees whose code changed with no report, and those
 * whose reports are older than changed files. → [message]
 */
export function analysisGaps(ws) {
  const sig = ws.signals;
  if (!sig?.analysis) return [];
  const out = [];
  for (const r of ws.repos.filter((x) => !x.error)) {
    const code = r.files.filter((f) => f.status !== 'D' && ANALYSABLE.test(f.file) && !(f.hunks.length ? f.hunks.every((h) => sig.mechanical.has(h.key)) : sig.mechanical.has(f.key)));
    if (!code.length) continue;
    const reps = sig.analysis.get(r.name) ?? [];
    const bad = reps.filter((x) => x.error);
    if (!reps.length) out.push(`${r.name}: no static analysis report for its ${code.length} changed code file(s): run the analysers in a copy (references/analysis.md), or say why not in your done message`);
    for (const b of bad) out.push(`${r.name}: ${path.relative(ws.root, b.file)} is no SARIF fr can read: ${b.error}`);
    // a report names only the files it has issues in: the newest report against every changed code file
    const newest = Math.max(0, ...reps.filter((x) => !x.error).map((x) => x.mtime));
    const mtime = (f) => {
      try {
        return fs.statSync(path.join(r.dir, f.file)).mtimeMs;
      } catch {
        return 0;
      }
    };
    const stale = newest ? code.filter((f) => mtime(f) > newest) : [];
    if (stale.length) out.push(`${r.name}: the analysis is older than ${stale.length} changed file(s) (${stale.slice(0, 3).map((f) => path.basename(f.file)).join(', ')}${stale.length > 3 ? ', …' : ''}): run it again`);
  }
  return out;
}
