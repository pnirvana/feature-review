// The rules a review holds the change to, beyond what the codebase itself shows: Markdown
// files at four levels, which `fr guidelines` lists for the agents (they read them; fr
// does not interpret them).
//
//   organisation  ~/.config/feature-review/guidelines/*.md   the reviewer's, every review
//   agents        what the coding agents on this machine are told everywhere: Pi's
//                 ~/.pi/agent/AGENTS.md and APPEND_SYSTEM.md, Copilot CLI's, Claude's,
//                 Codex's, …, and
//                 the AGENTS.md / CLAUDE.md above the worktrees (an agent loads those too)
//   repository    what the repository already has: AGENTS.md, CONTRIBUTING.md, ADRs, …
//   feature       <dir>/.feature-review/guidelines/*.md, and `guidelines = [...]` in
//                 <dir>/feature-review.toml (files or folders, relative to <dir>)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { configDir } from './config.mjs';

/** Files in a repository that hold its team's rules for code and agents. */
export const REPO_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.claude/CLAUDE.md',
  'CONTRIBUTING.md',
  '.github/CONTRIBUTING.md',
  'docs/CONTRIBUTING.md',
  '.github/copilot-instructions.md',
  'AGENTS.override.md',
  'GEMINI.md',
  '.pi/APPEND_SYSTEM.md',
  '.pi/SYSTEM.md',
  '.junie/guidelines.md',
  '.clinerules',
  '.windsurfrules',
  'CODING_GUIDELINES.md',
  'docs/coding-guidelines.md',
];
/** Folders of them: architecture decisions, rule files. Listed as folders (they can be many). */
export const REPO_DIRS = ['docs/adr', 'doc/adr', 'docs/decisions', 'adr', '.cursor/rules', '.clinerules'];
/** An agent's instructions for one module of a repository (Codex and Claude read them there). */
const NESTED = /(^|\/)(AGENTS|CLAUDE|AGENTS\.override)\.md$/;
/** The instruction files a directory holds for the coding agents run in it or below it. */
const CONTEXT_FILES = ['AGENTS.override.md', 'AGENTS.md', 'CLAUDE.md'];

/** What the coding agents on this machine are told in every project. */
export function agentFiles(env = process.env) {
  const home = env.HOME || os.homedir();
  const pi = env.PI_CODING_AGENT_DIR || path.join(home, '.pi', 'agent');
  const claude = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codex = env.CODEX_HOME || path.join(home, '.codex');
  return [
    ...CONTEXT_FILES.map((f) => path.join(pi, f)),
    path.join(pi, 'APPEND_SYSTEM.md'),
    path.join(pi, 'SYSTEM.md'),
    path.join(claude, 'CLAUDE.md'),
    path.join(codex, 'AGENTS.override.md'),
    path.join(codex, 'AGENTS.md'),
    path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'AGENTS.md'),
    path.join(home, '.gemini', 'GEMINI.md'),
    path.join(copilotHome(env), 'copilot-instructions.md'),
  ];
}

const copilotHome = (env) => env.COPILOT_HOME || path.join(env.HOME || os.homedir(), '.copilot');

/** Copilot's instruction folders, read through (`**\/*.instructions.md`). */
function instructionFiles(dir) {
  if (!stat(dir)?.isDirectory()) return [];
  return fs
    .readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.instructions.md') && stat(path.join(dir, f))?.isFile())
    .sort()
    .map((f) => path.join(dir, f));
}

/** Where Copilot CLI finds its user's instructions besides copilot-instructions.md. */
function copilotDirs(env) {
  const extra = String(env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  return { instructions: [path.join(copilotHome(env), 'instructions'), ...extra.map((d) => path.join(d, '.github', 'instructions'))], agents: extra.map((d) => path.join(d, 'AGENTS.md')) };
}

/** The directories above a workspace's worktrees, nearest first: their AGENTS.md reach every agent run in them. */
function above(ws) {
  const out = [];
  let d = ws.single ? path.dirname(ws.root) : ws.root;
  for (;;) {
    out.push(d);
    const up = path.dirname(d);
    if (up === d) return out;
    d = up;
  }
}

/** A repository's own instruction files in its modules (not at its top: REPO_FILES has those). */
function nested(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\0')
      .filter((f) => f.includes('/') && NESTED.test(f) && !f.startsWith('.'))
      .sort();
  } catch {
    return [];
  }
}

export const orgDir = (env = process.env) => path.join(configDir(env), 'guidelines');
export const featureDir = (root) => path.join(root, '.feature-review', 'guidelines');

const TEXT = /\.(md|mdc|markdown|txt)$/i;
const stat = (p) => fs.statSync(p, { throwIfNoEntry: false });
const textFiles = (dir) =>
  stat(dir)?.isDirectory()
    ? fs
        .readdirSync(dir)
        .filter((n) => TEXT.test(n) && stat(path.join(dir, n))?.isFile())
        .sort()
        .map((n) => path.join(dir, n))
    : [];

/**
 * The guidelines that apply to a workspace (discover()'s, with its manifest).
 * → [{level: 'organisation'|'agents'|'repository'|'feature', repo?, path, dir?: n files, missing?: true}]
 * A file reached twice (CLAUDE.md a link to AGENTS.md, a folder named in the manifest
 * too) is listed once.
 */
export function guidelines(ws, manifest = ws.manifest ?? {}, env = process.env) {
  const out = [];
  const seen = new Set();
  const add = (e) => {
    let real = e.path;
    try {
      real = fs.realpathSync(e.path);
    } catch {}
    if (!e.missing && seen.has(real)) return;
    seen.add(real);
    out.push(e);
  };
  for (const p of textFiles(orgDir(env))) add({ level: 'organisation', path: p });
  for (const p of agentFiles(env)) if (stat(p)?.isFile()) add({ level: 'agents', path: p });
  const cp = copilotDirs(env);
  for (const p of cp.agents) if (stat(p)?.isFile()) add({ level: 'agents', path: p });
  for (const d of cp.instructions) for (const p of instructionFiles(d)) add({ level: 'agents', path: p });
  for (const d of above(ws)) for (const f of CONTEXT_FILES) if (stat(path.join(d, f))?.isFile()) add({ level: 'agents', path: path.join(d, f) });
  for (const r of ws.repos) {
    for (const f of REPO_FILES) if (stat(path.join(r.dir, f))?.isFile()) add({ level: 'repository', repo: r.name, path: path.join(r.dir, f) });
    for (const d of REPO_DIRS) {
      const n = textFiles(path.join(r.dir, d)).length;
      if (n) add({ level: 'repository', repo: r.name, path: path.join(r.dir, d), dir: n });
    }
    for (const p of instructionFiles(path.join(r.dir, '.github', 'instructions'))) add({ level: 'repository', repo: r.name, path: p });
    for (const f of nested(r.dir)) add({ level: 'repository', repo: r.name, path: path.join(r.dir, f) });
  }
  for (const p of textFiles(featureDir(ws.root))) add({ level: 'feature', path: p });
  const named = manifest.guidelines;
  for (const g of named === undefined ? [] : Array.isArray(named) ? named : [named]) {
    const s = String(g);
    const p = path.resolve(ws.root, s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s);
    const st = stat(p);
    if (!st) add({ level: 'feature', path: p, missing: true });
    else if (st.isDirectory()) for (const f of textFiles(p)) add({ level: 'feature', path: f });
    else add({ level: 'feature', path: p });
  }
  return out;
}

/** For fr check: what is wrong with the guidelines' setup. */
export function guidelineGaps(ws) {
  // only the names in the manifest: cheap, as fr check runs on every reload of the viewer
  const named = ws.manifest?.guidelines;
  return (named === undefined ? [] : Array.isArray(named) ? named : [named])
    .map((g) => String(g))
    .map((s) => path.resolve(ws.root, s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s))
    .filter((p) => !stat(p))
    .map((p) => `${p}: named in feature-review.toml (guidelines) but not there`);
}

/** The text fr guidelines prints. */
export function guidelinesText(ws, list = guidelines(ws), env = process.env) {
  const home = os.homedir();
  const short = (p) => (p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p);
  const out = [`guidelines for ${ws.name}: read them all; where they are silent, the codebase's precedent decides`];
  const level = (name, where, items) => {
    out.push('', `${name}  (${short(where)})`);
    if (!items.length) out.push('    none');
    for (const g of items) out.push(`    ${g.repo ? `${g.repo}  ` : ''}${short(g.path)}${g.dir ? `/  (${g.dir} file${g.dir === 1 ? '' : 's'})` : ''}${g.missing ? '  MISSING (named in feature-review.toml)' : ''}`);
  };
  level('organisation', orgDir(env), list.filter((g) => g.level === 'organisation'));
  level('agents', "the coding agents' own instructions, on this machine and above the worktrees", list.filter((g) => g.level === 'agents'));
  level('repository', 'AGENTS.md, CLAUDE.md, CONTRIBUTING.md, ADRs, … in each worktree', list.filter((g) => g.level === 'repository'));
  level('feature', `${featureDir(ws.root)}, and guidelines = [...] in feature-review.toml`, list.filter((g) => g.level === 'feature'));
  return out.join('\n');
}
