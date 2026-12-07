// vi keys in the formatted Markdown field (web/virich.mjs): what of it needs no browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineChange, atfVi } from '../web/virich.mjs';

test('only the lines a command changed are touched', () => {
  const a = ['one', 'two', 'three'];
  assert.deepEqual(lineChange(a, a), { at: 3, del: 0, ins: [] });
  assert.deepEqual(lineChange(a, ['one', 'TWO', 'three']), { at: 1, del: 1, ins: ['TWO'] });
  assert.deepEqual(lineChange(a, ['one', 'three']), { at: 1, del: 1, ins: [] });
  assert.deepEqual(lineChange(a, ['one', '', 'two', 'three']), { at: 1, del: 0, ins: [''] });
  assert.deepEqual(lineChange(a, ['one two', 'three']), { at: 0, del: 2, ins: ['one two'] });
  assert.deepEqual(lineChange(['x', 'x'], ['x']), { at: 1, del: 1, ins: [] });
});

test('an atf-web without vi keys: the field works without them', async () => assert.equal(await atfVi(), null));
