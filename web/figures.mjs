// The agent's figures (```mermaid blocks), as atf-web draws them (atf.render.markdown), with
// one setting of fr's own: a flowchart's labels wrap at 400px, not Mermaid's 200, which in
// atf-web's monospace font breaks a Java name in two ("RefundControlle / r"). A figure that
// sets its own (a %%{init …}%% directive or a --- front matter) is left as it is.

const FENCE = /^([ \t]*)(`{3,}|~{3,})[ \t]*mermaid\b[^\n]*\n([\s\S]*?)^\1\2[ \t]*$/gm;
const SETTING = '%%{init: {"flowchart": {"wrappingWidth": 400}}}%%';

/** Markdown with each Mermaid figure given fr's setting, unless it has its own. */
export function withFigureSettings(text) {
  const s = String(text ?? '');
  if (!/mermaid/.test(s)) return s;
  return s.replace(FENCE, (block, indent, fence, body) => {
    const first = body.split('\n').find((l) => l.trim()) ?? '';
    if (/^\s*(%%\{|---\s*$)/.test(first)) return block;
    return block.replace(body, `${indent}${SETTING}\n${body}`);
  });
}
