import assert from 'node:assert/strict';
import test from 'node:test';
import { campaignHTML } from './text.mjs';

const layers = { level: 'layer', levels: 'layers', name: (n) => `layer ${n}` };

test('campaign prose renders paragraphs, inline Lean and Lean blocks in the editor’s words', () => {
  const html = campaignHTML('Use `p ∧ q` on {canvasLevel:2}.\n\nAll {canvasLevels}:\n\n```lean\ntheorem t : 1 = 1 -- note\n```', layers);
  assert.equal(html, '<p>Use <code class="lean-code">p <span class="lean-operator">∧</span> q</code> on layer 2.</p>'
    + '<p>All layers:</p>'
    + '<pre class="lean-example"><code class="lean-code"><span class="lean-keyword">theorem</span> t <span class="lean-operator">:</span> '
    + '<span class="lean-number">1</span> <span class="lean-operator">=</span> <span class="lean-number">1</span> <span class="lean-comment">-- note</span></code></pre>');
  assert.equal(campaignHTML('<b>{canvasLevel}</b>', layers), '<p>&lt;b&gt;layer&lt;/b&gt;</p>');
});
