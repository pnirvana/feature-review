// The agent the reviewer asks questions (the ask key, discovery §13): a coding agent in a
// herdr pane beside fr. fr sends it the question and where the reviewer is; the agent
// answers in its pane, and writes answers worth keeping into the annotation file
// (`explanations`), which fr shows when it reloads.
//
// fr talks to herdr only through its CLI. The agent is the one fr started for this feature,
// recorded by pane in <dir>/.feature-review/agent.json: fr never sends to an agent it did
// not start, whatever its name.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAs, promptArgs, opencodeTakesFlags } from './agentdef.mjs';

/** The instructions for answering, shipped with fr (the skill's reference file). */
export const ANSWERING = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'agent', 'skill', 'feature-review', 'references', 'answering.md');

/** fr itself, for the agent's `fr check` where fr is not on its PATH. */
export const FR_BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'fr.mjs');

export const agentFile = (root) => path.join(root, '.feature-review', 'agent.json');
export const cursorFile = (root) => path.join(root, '.feature-review', 'cursor.json');

export function herdrBin(env = process.env) {
  if (env.HERDR_BIN_PATH) return env.HERDR_BIN_PATH;
  const local = path.join(os.homedir(), '.local/bin/herdr');
  return fs.existsSync(local) ? local : 'herdr';
}

/** Runs herdr; → its parsed `.result`, or throws with herdr's own message. */
export function herdrCli(env = process.env) {
  return (args, { timeout = 15_000 } = {}) =>
    new Promise((resolve, reject) =>
      execFile(herdrBin(env), args, { timeout, env }, (e, out, errOut) => {
        let json = null;
        try {
          json = JSON.parse(out);
        } catch {}
        if (e || !json) {
          const msg = json?.error?.message ?? (String(errOut || '').trim().split('\n').pop() || e?.message || 'no answer');
          return reject(new Error(`herdr ${args.slice(0, 2).join(' ')}: ${msg}`));
        }
        resolve(json.result ?? json);
      }),
    );
}

/** A name no agent in herdr has yet: fr-<feature>, else fr-<feature>-2, -3, … */
export function freeName(root, taken) {
  const base = `fr-${path.basename(path.resolve(root)).replace(/[^\w.-]+/g, '-')}`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

function readRecord(root) {
  try {
    return JSON.parse(fs.readFileSync(agentFile(root), 'utf8'));
  } catch {
    return null;
  }
}

/** What an agent was started with: changed settings start another one (a record from before this was kept: only its kind tells). */
const runOf = ({ kind, definition, model, args }) => JSON.stringify([kind, definition || null, model || null, args]);
const sameRun = (rec, want) => (rec.run ? rec.run === runOf(want) : (rec.kind ?? 'pi') === want.kind);

/** The agent fr started for this feature, if its pane still runs it (same pane, same name). */
export async function findAgent(root, herdr) {
  const rec = readRecord(root);
  if (!rec?.pane || !rec?.name) return null;
  const a = await herdr(['agent', 'get', rec.pane]).catch(() => null);
  const agent = a?.agent ?? a;
  if (!agent || agent.pane_id !== rec.pane || (agent.name && agent.name !== rec.name)) return null;
  return { ...rec, status: agent.agent_status ?? null };
}

/**
 * Starts the agent in a new pane beside fr's (to the right), named so it clashes with no
 * other agent, and records it. kind: herdr's agent kind (pi, claude, …); definition: the
 * agent definition it runs as (agentdef.mjs; null: none); model: wins over the
 * definition's; args: extra arguments, last.
 */
export async function startAgent({ root, herdr, env = process.env, kind = 'pi', definition = 'feature-review-ask', model = null, args = [], takesFlags = opencodeTakesFlags }) {
  const flags = kind !== 'opencode' || (await takesFlags(env));
  const d = runAs(kind, definition, root, { model, env, flags, promptDir: path.join(root, '.feature-review', 'agent-prompts') });
  const run = runOf({ kind, definition, model, args });
  args = [...d.args, ...args];
  const list = await herdr(['agent', 'list']).catch(() => ({ agents: [] }));
  const name = freeName(root, new Set((list?.agents ?? []).map((a) => a.name).filter(Boolean)));
  const at = env.HERDR_PANE_ID;
  const split = await herdr(['pane', 'split', ...(at ? ['--pane', at] : ['--current']), '--direction', 'right', '--cwd', root, '--no-focus']);
  const pane = split?.pane?.pane_id;
  if (!pane) throw new Error('herdr opened no pane');
  try {
    await herdr(['agent', 'start', name, '--kind', kind, '--pane', pane, ...(args.length ? ['--', ...args] : [])], { timeout: 60_000 });
  } catch (e) {
    await herdr(['pane', 'close', pane]).catch(() => {});
    throw e;
  }
  await herdr(['pane', 'rename', pane, name]).catch(() => {});
  const rec = { name, pane, kind, definition: d.name, model: d.model, run, started: new Date().toISOString() };
  fs.mkdirSync(path.dirname(agentFile(root)), { recursive: true });
  fs.writeFileSync(agentFile(root), JSON.stringify(rec, null, 2) + '\n');
  return { ...rec, fresh: true, preface: d.preface };
}

/** Where the reviewer is, in words, for the prompt: from feedbackTarget() in the viewer. */
export function placeText(t) {
  if (!t) return 'about the whole change';
  if (t.overview) {
    const o = t.overview;
    const at = `in fr's overview, tab ${o.tab}${o.title ? `, on the entry: ${o.title}` : ' (on the tab as a whole)'}`;
    const row = o.at && o.at !== o.title ? `\nthe row under the cursor ("this"): ${o.at}` : '';
    return `${at}${row}${o.text ? `\nwhat the reviewer reads there:\n${o.text}` : ''}`;
  }
  const lines = [];
  if (t.repo && t.file) lines.push(`at ${t.repo}/${t.file}${t.line ? `:${t.line.side === 'old' ? '-' : '+'}${t.line.n} (${t.line.side === 'old' ? 'a removed line, at the base' : 'the new side'})` : ''}`);
  else if (t.repo) lines.push(`in ${t.repo}`);
  if (t.hunk) lines.push(`hunk ${t.hunk}`);
  if (t.group) lines.push(`group "${t.group}"`);
  if (t.quote != null) lines.push(`the line: ${t.quote.trim()}`);
  else if (t.text) lines.push(`what the reviewer reads there:\n${t.text}`);
  if (t.tab) lines.push(`in the overview, tab ${t.tab}`);
  return lines.join('\n');
}

/** The prompt for one question; the first one also says who the agent is and what to read. */
export function questionPrompt({ root, question, target, first, id = null }) {
  const where = target ? placeText(target) : 'about the whole change (asked from the overview, Questions tab)';
  const shows = target?.overview ? 'in the overview, under what they asked about' : target?.line ? 'under the line' : target?.text || target?.group ? 'under the text they asked on' : "in the overview's Questions tab";
  const intro = first
    ? [
        `[fr] You answer the questions of a human reviewing the feature in ${root} with fr (feature review).`,
        `Read ${ANSWERING} first: how to answer, and when and how to add an answer to ${path.join(root, '.feature-review', 'annotations.json')}.`,
        `Where the reviewer's cursor is now: ${cursorFile(root)} (updated as they move).`,
        `fr is \`fr\`, or \`node ${FR_BIN}\` where that is not on your PATH.`,
        'When the reviewer asks you to make something a review comment: `fr comment` (Markdown), as that file says; to change or delete one you wrote: `fr comment --edit <id>` / `--delete <id>` (`--list` shows the ids), never a second comment.',
        '',
      ]
    : ['[fr] A question from the reviewer.', ''];
  const keep = id
    ? [
        '',
        `Answer in your pane, and always add the answer to \`explanations\` in ${path.join(root, '.feature-review', 'annotations.json')}, with "asked": "${id}", the question word for word${target?.line ? ', and a ref to the lines it is about' : ''}: the reviewer reads it there (fr shows it ${shows}), and their question shows as waiting until it is.`,
      ]
    : [];
  return [...intro, `Where: ${where}`, '', 'Question:', question.trim(), ...keep].join('\n');
}

/** The first prompt, after the definition's instructions where the agent takes them no other way. */
const withPreface = (preface, prompt) => (preface ? `${preface}\n\n---\n\n${prompt}` : prompt);

/**
 * Asks: finds the agent (or starts it) and submits the question. → {name, pane, started}.
 * herdr: herdrCli() (tests pass a fake).
 */
export async function askAgent({ root, question, target, id = null, herdr = herdrCli(), env = process.env, kind = 'pi', definition = 'feature-review-ask', model = null, args = [], takesFlags = opencodeTakesFlags }) {
  let agent = await findAgent(root, herdr);
  if (agent && !sameRun(agent, { kind, definition, model, args })) agent = null;
  const started = !agent;
  if (!agent) agent = await startAgent({ root, herdr, env, kind, definition, model, args, takesFlags });
  if (agent.status === 'blocked') throw new Error(`${agent.name} waits for an answer in its pane: answer it there first`);
  await herdr(['agent', 'prompt', agent.pane, withPreface(agent.preface, questionPrompt({ root, question, target, first: started, id }))]);
  return { name: agent.name, pane: agent.pane, started, definition: agent.definition ?? null, model: agent.model ?? null, kind: agent.kind ?? kind };
}

/** In herdr? (the ask key needs it.) */
export const inHerdr = (env = process.env) => Boolean(env.HERDR_PANE_ID || env.HERDR_ENV);

/** Writes where the reviewer is, for the agent ("this line"); never fails the viewer. */
export function writeCursor(root, target) {
  try {
    const dir = path.dirname(cursorFile(root));
    if (!fs.existsSync(dir)) return;
    const tmp = `${cursorFile(root)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ at: new Date().toISOString(), ...target }, null, 2) + '\n');
    fs.renameSync(tmp, cursorFile(root));
  } catch {}
}

// ---------- the same agent in an atf-web session (the Review workspace, docs/web.md) ----------
// In atf-web there is no fr pane to split: the workspace's server part starts the agent as a
// session of atf-web's session daemon (atf.sessions, ATF docs/workspaces.md) and types the
// questions into it. The session is recorded like the herdr pane: fr types only into the
// session it started for this feature.

export const sessionFile = (root) => path.join(root, '.feature-review', 'agent-session.json');

/** The agent's command line in a session: its CLI (named as herdr names the kind), the definition's arguments, then the first prompt. */
export function sessionArgv({ root, kind = 'pi', definition = 'feature-review-ask', model = null, args = [], prompt, env = process.env, flags = true }) {
  const d = runAs(kind, definition, root, { model, env, flags, promptDir: path.join(root, '.feature-review', 'agent-prompts') });
  // through a login shell: the agent's CLI on the PATH the user's shell has
  return { argv: [env.SHELL || '/bin/sh', '-lc', 'exec "$@"', 'fr-ask', kind, ...d.args, ...args, ...promptArgs(kind, withPreface(d.preface, prompt))], definition: d.name, model: d.model };
}

/**
 * Where atf-web starts the agent for a review: in the project (atfRoot's folder) when the
 * review is in it, else in the home folder, of no project (ATF since its teams release: a
 * review added from elsewhere). → {root, dir} for atf.sessions.start.
 */
export function sessionPlace(root, atfRoot, env = process.env) {
  const real = (p) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  const inside = (base) => {
    const rel = path.relative(real(base), real(root));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)) ? rel : null;
  };
  const rel = atfRoot ? inside(path.dirname(atfRoot)) : null;
  if (rel != null) return { root: atfRoot, dir: rel };
  const home = inside(env.HOME || os.homedir());
  if (home != null) return { root: null, dir: home };
  throw new Error(`${root} is neither in the plan's project nor in your home folder: atf-web cannot start the agent there (fr ${root} can)`);
}

/**
 * Asks through atf-web's sessions: the session recorded for this feature if it still runs,
 * else a new one with the question as its first prompt. sessions: the workspace's
 * atf.sessions; atfRoot: the project's .atf folder (where atf-web starts it). → {name, id,
 * started, definition, model, kind}.
 */
export async function askSession({ root, atfRoot, sessions, question, target, id = null, env = process.env, kind = 'pi', definition = 'feature-review-ask', model = null, args = [], submitDelay = 1000, takesFlags = opencodeTakesFlags }) {
  let rec = null;
  try {
    rec = JSON.parse(fs.readFileSync(sessionFile(root), 'utf8'));
  } catch {}
  const live = rec?.id ? sessions.get(rec.id) : null;
  if (live && !live.exited && sameRun(rec, { kind, definition, model, args })) {
    const prompt = questionPrompt({ root, question, target, first: false, id });
    if ((rec.kind ?? kind) === 'pi') await sessions.input(rec.id, prompt);
    else {
      // opencode drops an ⏎ that comes 200 ms after the paste (atf.sessions.input's own): it
      // stayed in the field, not sent. One ⏎, later; never a second: it could confirm a dialog
      await sessions.input(rec.id, prompt, { submit: false });
      await new Promise((r) => setTimeout(r, submitDelay));
      await sessions.input(rec.id, '\r', { paste: false, submit: false });
    }
    return { name: rec.name, id: rec.id, started: false, definition: rec.definition ?? null, model: rec.model ?? null, kind: rec.kind ?? kind };
  }
  const flags = kind !== 'opencode' || (await takesFlags(env));
  const { argv, definition: defName, model: m } = sessionArgv({ root, kind, definition, model, args, env, flags, prompt: questionPrompt({ root, question, target, first: true, id }) });
  const name = `fr-ask ${path.basename(path.resolve(root))}`;
  const s = await sessions.start({ name, argv, ...sessionPlace(root, atfRoot, env) });
  const out = { name: s.name ?? name, id: s.id, kind, definition: defName, model: m, run: runOf({ kind, definition, model, args }), started: new Date().toISOString() };
  fs.mkdirSync(path.dirname(sessionFile(root)), { recursive: true });
  fs.writeFileSync(sessionFile(root), JSON.stringify(out, null, 2) + '\n');
  return { ...out, started: true };
}
