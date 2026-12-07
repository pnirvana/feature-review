// The last text typed and not sent in the browser's review (web/lasttext.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastText } from '../web/lasttext.mjs';

const fake = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};

test('one text, for the next field wherever it is; after a reload too; gone once sent or emptied', () => {
  const s = fake();
  const l = lastText(() => s);
  l.keep('first');
  l.keep('half a comm');
  assert.equal(l.get(), 'half a comm');
  assert.equal(lastText(() => s).get(), 'half a comm');
  l.keep('  ');
  assert.equal(l.get(), null);
  l.keep('again');
  l.sent();
  assert.equal(lastText(() => s).get(), null);
});

test('an edit comes back only in that edit; one that changed nothing leaves the last text alone', () => {
  const l = lastText(fake);
  l.keep('a comment');
  l.keep('saved', 'c1', 'saved');
  assert.equal(l.get(), 'a comment');
  l.keep('saved, changed', 'c1', 'saved');
  assert.deepEqual([l.get('c1'), l.get('c2'), l.get()], ['saved, changed', null, null]);
  l.sent();
  assert.equal(l.get('c1'), 'saved, changed');
});

test('without storage it is kept in the page', () => {
  const l = lastText(() => { throw new Error('blocked'); });
  l.keep('x');
  assert.equal(l.get(), 'x');
});
