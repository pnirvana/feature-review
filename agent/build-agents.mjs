#!/usr/bin/env node
// agent/agents/*.md are Pi's definitions and the source. Copilot CLI, Claude Code and
// opencode share one other header: no Pi tool names or session settings. This writes
// theirs to agent/agents-portable/ (committed, so install.sh only links). Run it after a
// change in agent/agents; a test fails while the two differ.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from '../src/agentdef.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** → Map file name → text */
export function portableAgents(dir = path.join(HERE, 'agents')) {
  const out = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
    const { fm, body } = parseFrontmatter(fs.readFileSync(path.join(dir, f), 'utf8'));
    // (no field only one of them knows: Copilot warns about those)
    out.set(f, `---\nname: ${fm.name}\ndescription: ${fm.description}\n---\n\n<!-- built from agent/agents/${f} by agent/build-agents.mjs: edit that one -->\n\n${body.trim()}\n`);
  }
  return out;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const to = path.join(HERE, 'agents-portable');
  fs.mkdirSync(to, { recursive: true });
  for (const [f, text] of portableAgents()) fs.writeFileSync(path.join(to, f), text);
}
