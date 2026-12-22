// The agent's Mermaid figures in the browser's review (web/figures.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withFigureSettings } from '../web/figures.mjs';

const SETTING = '%%{init: {"flowchart": {"wrappingWidth": 400}}}%%';

test('a Mermaid figure gets the wider wrap; other blocks and text are left as they are', () => {
  const text = 'Before:\n\n```mermaid\nflowchart LR\n  a["RefundController.refund()"] --> b\n```\n\n```java\nint x;\n```\n';
  assert.equal(withFigureSettings(text), `Before:\n\n\`\`\`mermaid\n${SETTING}\nflowchart LR\n  a["RefundController.refund()"] --> b\n\`\`\`\n\n\`\`\`java\nint x;\n\`\`\`\n`);
  assert.equal(withFigureSettings('no figure, a mermaid mentioned'), 'no figure, a mermaid mentioned');
  assert.equal(withFigureSettings(null), '');
});

test('a figure with settings of its own, or several figures', () => {
  const own = '```mermaid\n%%{init: {"theme": "base"}}%%\nflowchart LR\n  a --> b\n```';
  assert.equal(withFigureSettings(own), own);
  const front = '```mermaid\n---\nconfig:\n  flowchart:\n    wrappingWidth: 300\n---\nflowchart LR\n  a --> b\n```';
  assert.equal(withFigureSettings(front), front);
  const two = '```mermaid\nsequenceDiagram\n  A->>B: hi\n```\n\n~~~mermaid\nflowchart TD\n  a --> b\n~~~';
  assert.equal(withFigureSettings(two).split(SETTING).length, 3);
});
