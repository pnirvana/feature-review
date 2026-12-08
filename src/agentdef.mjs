// The definition of the agent the ask key starts (agent/agents/feature-review-ask.md):
// Markdown with frontmatter (name, description, tools, model, thinking, skills) whose body
// is the agent's system prompt, as pi's subagent extension and ATF read them. Adapted from
// ATF's adapters/herdr/lib/agents.mjs.
//
// Found, later ones winning: fr's own (agent/agents, so it works without install.sh), the
// user's (~/.pi/agent/agents), the nearest project's (.pi/agents above the feature).
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OWN_AGENTS = path.join(HERE, '..', 'agent', 'agents');
export const OWN_SKILL = path.join(HERE, '..', 'agent', 'skill', 'feature-review');
const piDir = (env) => env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent');

/** Frontmatter as flat key: value (lists in [a, b] or a, b), comments skipped; the body. */
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { fm: {}, body: text };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2].trim();
    if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    else v = v.replace(/^["']|["']$/g, '');
    fm[kv[1]] = v;
  }
  return { fm, body: m[2] };
}

const list = (t) => (Array.isArray(t) ? t : typeof t === 'string' ? t.split(',') : []).map((x) => String(x).trim()).filter(Boolean);

function fromDir(dir, name) {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  } catch {
    return null;
  }
  for (const f of files) {
    try {
      const file = path.join(dir, f);
      const { fm, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
      if (fm.name !== name) continue;
      return { name, model: str(fm.model), thinking: str(fm.thinking), tools: list(fm.tools), skills: list(fm.skills), prompt: body.trim() || null, file };
    } catch {}
  }
  return null;
}
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

function nearest(from, rel) {
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    const c = path.join(d, rel);
    if (fs.existsSync(c)) return c;
    if (path.dirname(d) === d) return null;
  }
}

/** The definition named `name`, as seen from the feature directory; null if none. */
export function findDefinition(name, root, { env = process.env, own = OWN_AGENTS } = {}) {
  const dirs = [own, path.join(piDir(env), 'agents'), nearest(root, path.join('.pi', 'agents'))].filter(Boolean);
  let found = null;
  for (const d of dirs) found = fromDir(d, name) ?? found;
  return found;
}

/** Where the other harnesses keep agent definitions (NAME.md, Copilot also NAME.agent.md): the user's, a project's. */
const HARNESS_AGENTS = {
  copilot: { user: (env, home) => [path.join(env.COPILOT_HOME || path.join(home, '.copilot'), 'agents')], project: ['.github/agents'] },
  claude: { user: (env, home) => [path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'agents')], project: ['.claude/agents'] },
  opencode: {
    user: (env, home) => ['agents', 'agent'].map((d) => path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', d)),
    project: ['.opencode/agents', '.opencode/agent'],
  },
};

/** The file of the definition `name` that the harness itself finds from root (install.sh links fr's); null: none. */
export function harnessDefinition(kind, name, root, env = process.env) {
  const where = HARNESS_AGENTS[kind];
  if (!where || !name) return null;
  const dirs = [...where.project.map((d) => nearest(root, d)).filter(Boolean), ...where.user(env, env.HOME || os.homedir())];
  for (const d of dirs) for (const f of [`${name}.agent.md`, `${name}.md`]) if (fs.existsSync(path.join(d, f))) return path.join(d, f);
  return null;
}

/** How each kind takes its first prompt on the command line and stays open for the next. */
export const promptArgs = (kind, prompt) => (kind === 'copilot' ? ['-i', prompt] : kind === 'opencode' ? ['--prompt', prompt] : [prompt]);

/**
 * Whether opencode's full interface takes --agent and --model (1.x). From 2.0 only its
 * smaller one does, `opencode mini`. Asked of its --help, through the login shell the agent
 * is started with; no answer: true (starting it then shows why).
 */
export function opencodeTakesFlags(env = process.env) {
  return new Promise((resolve) =>
    execFile(env.SHELL || '/bin/sh', ['-lc', 'exec opencode --help'], { env, timeout: 15_000 }, (e, out, err) => {
      const help = `${out ?? ''}${err ?? ''}`;
      resolve(/--agent\b/.test(help) || !/--standalone\b/.test(help));
    }),
  );
}

/**
 * How `kind` runs as the definition `name`: → {name, args, model, preface}. Copilot,
 * Claude and opencode find it themselves when it is installed (--agent; its own model,
 * unless fr's agent.model is set). Else definitionArgs; a kind that takes no
 * instructions on its command line gets them as `preface`, before the first prompt.
 * flags: false for an opencode whose full interface has no --agent and --model
 * (opencodeTakesFlags): `mini` then, where one is needed. Throws when there is no such definition.
 */
export function runAs(kind, name, root, { model = null, promptDir, env = process.env, flags = true } = {}) {
  const own = (args) => (args.length && kind === 'opencode' && !flags ? ['mini', ...args] : args);
  const modelArgs = model ? ['--model', model] : [];
  if (!name) return { name: null, args: own(modelArgs), model, preface: null };
  if (harnessDefinition(kind, name, root, env)) return { name, args: own([...modelArgs, '--agent', name]), model, preface: null };
  const def = findDefinition(name, root, { env });
  if (!def) throw new Error(`no agent definition "${name}" (${HARNESS_AGENTS[kind] ? `${kind}'s agents, ` : ''}fr's agent/agents, ~/.pi/agent/agents, .pi/agents): check agent.definition`);
  const d = definitionArgs(kind, def, { model, promptDir, env });
  return { name: def.name, args: own(d.args), model: d.model, preface: kind === 'pi' || kind === 'claude' ? null : def.prompt };
}

/**
 * The agent's arguments for a definition, by agent kind. Pi: --model, --thinking,
 * --tools, --append-system-prompt (the body, in a file in promptDir), --skill for a
 * skill Pi does not have installed. Claude: --model, --append-system-prompt (text).
 * Other kinds: only fr's agent.model (the definition's is named as Pi names it). model:
 * fr's agent.model, winning over the definition's. → {args, model}
 */
export function definitionArgs(kind, def, { model = null, promptDir, env = process.env } = {}) {
  const m = model || def?.model || null;
  if (kind === 'pi') {
    const args = [];
    if (m) args.push('--model', m);
    if (def?.thinking) args.push('--thinking', def.thinking);
    if (def?.tools?.length) args.push('--tools', def.tools.join(','));
    if (def?.prompt) {
      fs.mkdirSync(promptDir, { recursive: true });
      const tag = crypto.createHash('sha1').update(def.file ?? def.name).digest('hex').slice(0, 8);
      const file = path.join(promptDir, `${def.name.replace(/[^\w.-]/g, '_')}-${tag}.md`);
      fs.writeFileSync(file, def.prompt, { mode: 0o600 });
      args.push('--append-system-prompt', file);
    }
    for (const s of def?.skills ?? []) if (s === 'feature-review' && !fs.existsSync(path.join(piDir(env), 'skills', s))) args.push('--skill', OWN_SKILL);
    return { args, model: m };
  }
  if (kind === 'claude') return { args: [...(m ? ['--model', m] : []), ...(def?.prompt ? ['--append-system-prompt', def.prompt] : [])], model: m };
  return { args: model ? ['--model', model] : [], model };
}
