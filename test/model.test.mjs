// The review as data for the atf-web workspace (src/model.mjs, web/server.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeSample, sampleAnnotations } from './fixture.mjs';
import { reviewModel } from '../src/model.mjs';
import { update, setMarks, addComment } from '../src/state.mjs';
import routes from '../web/server.mjs';

let top;
let dir;
before(() => {
  top = fs.mkdtempSync(path.join(os.tmpdir(), 'fr-model-'));
  dir = makeSample(top);
  fs.mkdirSync(path.join(dir, '.feature-review'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.feature-review', 'annotations.json'), JSON.stringify(sampleAnnotations(), null, 2));
});
after(() => fs.rmSync(top, { recursive: true, force: true }));

test('the model: files with hunk ids, groups with their parts resolved, notes under their lines, as plain JSON', async () => {
  const m = await reviewModel(dir);
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'nothing but JSON');
  assert.equal(m.repos.length, 2);
  const hunks = m.files.flatMap((f) => f.hunks);
  assert.ok(hunks.length && hunks.every((h) => /^[\w.-]+:H\d+$/.test(h.id) && h.lines.length));
  // groups: in the file's order, their units known; the rest not grouped
  const ann = sampleAnnotations();
  assert.deepEqual(m.groups.map((g) => g.gid), ann.groups.map((g) => g.id));
  assert.ok(m.groups.every((g) => g.parts.every((p) => p.res && 'ok' in p.res)));
  assert.equal(m.order.length, hunks.length + m.files.filter((f) => !f.hunks.length).length);
  // every citation carries its resolution
  const f0 = m.ann.findings[0];
  assert.equal(f0.ref.$res.ok, true);
  assert.ok(f0.ref.$res.units.length);
  // the finding is a note under its line, pointing back at it
  const all = Object.values(m.callouts).flat();
  const c = all.find((x) => x.anchor?.kind === 'finding' && x.anchor.i === 0);
  assert.ok(c, JSON.stringify(all.map((x) => x.key)));
  assert.equal(c.to, f0.ref.$res.to);
  assert.ok(!('src' in c));
  assert.equal(typeof m.check.errors.length, 'number');
});

test('the reviewer state: marks, and comments where their line is now', async () => {
  let m = await reviewModel(dir);
  const h = m.files.find((f) => f.hunks.length).hunks[0];
  const f = m.files.find((x) => x.hunks.includes(h));
  const line = h.lines.find(([t]) => t === '+');
  update(dir, (st) => {
    setMarks(st, [h.key], true);
    addComment(st, { repo: f.repo, file: f.file, side: 'new', line: line[3], quote: line[1], hunk: h.key }, 'why here?');
  });
  m = await reviewModel(dir);
  assert.deepEqual(m.state.marks, [h.key]);
  assert.deepEqual(m.state.comments.map((c) => [c.text, c.loc.line, c.loc.outdated]), [['why here?', line[3], false]]);
});

test('the server part: only the folders of projects ATF knows', async () => {
  const known = { root: path.join(dir, '.atf'), dir };
  const r = routes({
    projects: () => [known],
    project: (root) => {
      if (root !== known.root) throw new Error('unknown project');
      return known;
    },
    log: () => {},
  });
  assert.deepEqual(await r['GET reviews'](), { [known.root]: true });
  const got = await r['GET review']({ root: known.root });
  assert.equal(got.model.name, path.basename(dir));
  assert.match((await r['GET stamp']({ root: known.root })).stamp, /^\d/);
  assert.throws(() => r['GET stamp']({ root: '/etc/.atf' }), /unknown project/);
});
