// Drafts: what was typed in the browser's review and not sent (web/drafts.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drafts } from '../web/drafts.mjs';

const fake = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

test('a draft is kept by place; nothing typed, or the text as it was, is none', () => {
  const s = fake();
  const d = drafts(() => s);
  assert.equal(d.set('a', 'half a comm'), true);
  assert.equal(d.set('b', 'other'), true);
  assert.equal(drafts(() => s).get('a'), 'half a comm', 'after a reload too');
  assert.equal(d.set('a', '  '), false);
  assert.equal(d.get('a'), null);
  assert.equal(d.set('b', 'saved text\n', 'saved text'), false, 'an edit that changes nothing');
  assert.equal(d.get('b'), null);
});

test('old ones go, and those beyond a hundred; a storage that fails loses nothing else', () => {
  const s = fake();
  let t = 1e12;
  const d = drafts(() => s, () => t);
  for (let i = 0; i < 105; i++) t++, d.set(`k${i}`, 'x');
  assert.deepEqual([d.get('k0'), d.get('k4'), d.get('k5'), d.get('k104')], [null, null, 'x', 'x']);
  t += 31 * 864e5;
  assert.equal(d.get('k104'), null);
  const none = drafts(() => { throw new Error('blocked'); });
  assert.equal(none.set('a', 'x'), false);
  assert.equal(none.get('a'), null);
  s.setItem('fr-web:drafts', 'not json');
  assert.equal(d.get('a'), null);
});

test('a field is followed: kept when it closes, not while it is sent, gone once sent', async () => {
  const s = fake();
  const d = drafts(() => s);
  const node = Object.assign(new EventTarget(), { isConnected: true });
  let text = 'one';
  const f = d.follow(node, 'k', () => text);
  node.dispatchEvent(new Event('input'));
  node.isConnected = false; // taken from the page before it was kept
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(d.get('k'), 'one');
  text = 'two';
  f.hold();
  assert.equal(d.get('k'), 'two', 'kept in case sending fails');
  f.resume();
  text = 'three';
  assert.equal(f.flush(), true);
  f.done();
  node.dispatchEvent(new Event('keyup'));
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(d.get('k'), null);
});
