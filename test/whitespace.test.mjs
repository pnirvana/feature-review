// Whitespace changes hidden (W): what counts as one, a hunk without them, the terminal's rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lineKey, whitespaceOnly, withoutWhitespace, nearChanges, hiddenText, GAP } from '../web/whitespace.mjs';
import { loadWorkspace } from '../src/workspace.mjs';
import { readState, addComment } from '../src/state.mjs';
import { buildRows } from '../src/rows.mjs';
import { plain } from '../src/md/term.mjs';

const same = (a, b, file = 'A.java') => lineKey(a, file) === lineKey(b, file);
/** Lines numbered as parsePatch does. */
const L = (...spec) => {
  let [o, n] = [1, 1];
  return spec.map((x) => [x[0], x.slice(1), x[0] === '+' ? null : o++, x[0] === '-' ? null : n++]);
};
const signs = (ls) => ls.map(([t, s]) => `${t}${s}`);

test('what is only whitespace, and what is not', () => {
  assert.ok(same('  foo( a,b ){', '\tfoo(a, b) {'));
  assert.ok(same('x = 1;\r', 'x = 1;'));
  assert.ok(!same('return a;', 'returna;'));
  assert.ok(!same('a - -b', 'a--b'));
  assert.ok(!same('log("a b");', 'log("a  b");')); // inside a string it is text
  assert.ok(!same('log("a, b");', 'log("a,b");'));
  assert.ok(same('log( "it\\"s  x" );', 'log("it\\"s  x");'));
  assert.ok(!same('a: b', 'a:b', 'x.yaml'));
  assert.ok(!same('  a: b', 'a: b', 'x.yaml'));
  assert.ok(!same('A=b', 'A = b', 'run.sh'));
  assert.ok(same('  A=b  c', 'A=b c', 'run.sh'));
  assert.ok(!whitespaceOnly(L('-log("a b");', '+log("a  b");'), 'A.java'));
});

test('a hunk without them: real changes stay, the rest become unchanged lines with both numbers', () => {
  const lines = L(' {', '-a();\r', '-b(1);\r', '-c();\r', '+a();', '+b(2);', '+c();', '+d();', ' }');
  const r = withoutWhitespace(lines, 'A.java');
  assert.deepEqual(signs(r.lines), [' {', ' a();', '-b(1);\r', '+b(2);', ' c();', '+d();', ' }']);
  assert.deepEqual(r.lines[4].slice(2), [4, 4]);
  assert.equal(hiddenText(r), '2 lines changed only in line endings (CRLF → LF)');
  assert.equal(r.none, false);
  const plainDiff = L('-a', '+b');
  assert.equal(withoutWhitespace(plainDiff, 'A.java').lines, plainDiff); // nothing to hide: as it is
  assert.equal(withoutWhitespace(L('-a();', '+  a();', '+'), 'A.java').none, true);
});

test('a large block, its line endings changed and lines added and removed in it', () => {
  const old = Array.from({ length: 6000 }, (_, i) => (i % 3 ? `call${i}();` : '}'));
  const now = old.flatMap((s, i) => (i === 10 ? [] : i === 3000 ? ['added();', s] : i === 5900 ? ['changed();'] : [s]));
  const t0 = Date.now();
  const r = withoutWhitespace(L(...old.map((s) => `-${s}\r`), ...now.map((s) => `+${s}`)), 'A.java');
  assert.deepEqual(signs(r.lines.filter(([t]) => t !== ' ')), ['-call10();\r', '+added();', '-call5900();\r', '+changed();']);
  assert.ok(Date.now() - t0 < 2000);
  const near = nearChanges(r.lines, ([, , , n]) => n === 100);
  assert.equal(near.filter(([t]) => t === GAP).length, 5);
  assert.ok(near.length < 45);
  assert.ok(near.some(([, , , n]) => n === 100));
});

test('the terminal: CRLF → LF across a file shows its one real change; a comment elsewhere in it stays in place', async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fr-space-')));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'pipe' });
  try {
    const body = Array.from({ length: 80 }, (_, i) => `  call${i + 1}();`);
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(dir, 'A.java'), body.join('\r\n') + '\r\n');
    fs.writeFileSync(path.join(dir, 'B.java'), 'one();\r\ntwo();\r\n');
    git('add', '-A');
    git('commit', '-qm', 'base');
    git('switch', '-qc', 'feature');
    body[39] = '  other();';
    fs.writeFileSync(path.join(dir, 'A.java'), body.join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'B.java'), 'one();\ntwo();\n');
    const ws = await loadWorkspace(dir);
    const st = readState(dir);
    const [a] = ws.repos[0].files;
    addComment(st, { repo: a.repo, file: a.file, hunk: a.hunks[0].key, side: 'old', line: 10, code: '  call10();\r', text: 'about ten' });
    for (const layout of ['unified', 'split']) {
      const rows = (noSpace) => buildRows(ws, st, { width: 140, layout, tint: false, noSpace });
      const code = (rs) => rs.filter((r) => r.kind === 'code' && r.fid.includes('A.java'));
      assert.ok(code(rows(false)).length >= 80);
      assert.ok(!rows(false).some((r) => /\r/.test(plain(r.segs)))); // the terminal would obey it
      const hidden = rows(true);
      assert.ok(code(hidden).length < 20);
      const text = hidden.map((r) => plain(r.segs));
      assert.ok(text.some((s) => /79 lines changed only in line endings \(CRLF → LF\): hidden/.test(s)));
      assert.ok(text.some((s) => /call40/.test(s)) && text.some((s) => /other\(\)/.test(s)));
      // the comment right under its line
      const at = hidden.findIndex((r) => r.comment);
      assert.match(plain(hidden.slice(0, at).findLast((r) => r.kind === 'code').segs), /call10\(\)/);
      // B.java changes in nothing else: folded, as WHITESPACE ONLY
      assert.ok(!text.some((s) => /one\(\)/.test(s)));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
