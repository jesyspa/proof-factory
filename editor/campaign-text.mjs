export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const canvasLevel = 'floor';
export const canvasLevels = 'floors';
export const canvasFloorName = (level) => Number(level) === 0 ? 'ground floor' : `${canvasLevel} ${level}`;

const keywords = new Set(['def', 'theorem', 'fun', 'match', 'nomatch', 'with', 'let', 'in', 'if', 'then', 'else', 'where', 'inductive', 'structure', 'namespace', 'end', 'sorry']);
const sorts = new Set(['Prop', 'Type', 'Sort']);
const operators = /^[→←↔∀∃¬∧∨λ:=|+*≤<]$/u;

export function leanHTML(source) {
  return source.split(/(--[^\n]*|[\p{L}_][\p{L}\p{N}_'.]*|\d+|=>|[→←↔∀∃¬∧∨λ:=|+*≤<])/u).map((token, i) => {
    const kind = i % 2 && (keywords.has(token) ? 'keyword' : sorts.has(token) ? 'sort'
      : token.startsWith('--') ? 'comment' : token === '=>' || operators.test(token) ? 'operator'
      : /^\d+$/.test(token) ? 'number' : token.includes('.') ? 'name' : '');
    return kind ? `<span class="lean-${kind}">${esc(token)}</span>` : esc(token);
  }).join('');
}

const inline = (text) => text.split(/`([^`\n]+)`/g).map((part, i) => i % 2
  ? `<code class="lean-code">${leanHTML(part)}</code>` : esc(part).replace(/\n/g, ' ')).join('');

export function campaignHTML(source) {
  const text = source.replace(/\{canvasLevel(?::(\d+)|(s))?\}/g, (_, number, plural) =>
    number ? canvasFloorName(number) : plural ? canvasLevels : canvasLevel);
  return text.split(/^```lean[ \t]*\n([\s\S]*?)\n```[ \t]*$/gm).map((part, i) => i % 2
    ? `<pre class="lean-example"><code class="lean-code">${leanHTML(part)}</code></pre>`
    : part.trim().split(/\n[ \t]*\n+/).filter(Boolean).map((p) => `<p>${inline(p)}</p>`).join('')).join('');
}
