import test from 'node:test';
import assert from 'node:assert/strict';
import { adfToText, claimLines, esc, reportPage, storageToText } from '../src/pages.js';
import { requirements } from '../src/core/analyze.js';

test('Confluence pages and Jira descriptions become text the parsers can read', () => {
  const jd = storageToText('<h2>Requirements</h2><ul><li><p>Strong Python &amp; SQL</p></li><li>Redis</li></ul><h2>Nice to have</h2><ul><li><p>Docker</p></li></ul>');
  assert.deepEqual(requirements(jd), [{ text: 'Strong Python & SQL', priority: 'must' }, { text: 'Redis', priority: 'must' }, { text: 'Docker', priority: 'nice' }]);
  const text = adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'inlineCard', attrs: { url: 'https://github.com/a/b' } }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Built X' }] }] }] }] });
  assert.equal(text, 'https://github.com/a/b\n- Built X\n');
});

test('resume lines are read with or without bullets', () => {
  const text = (t) => ({ type: 'text', text: t });
  const link = { type: 'inlineCard', attrs: { url: 'https://github.com/a/b' } };
  const br = { type: 'hardBreak' };
  const read = (...content) => claimLines(adfToText({ type: 'doc', content }));
  const p = (...content) => ({ type: 'paragraph', content });
  assert.deepEqual(read(p(text('Sample candidate.')), p(link), p(text('Built X')), p(text('Runs in Docker'))), ['Built X', 'Runs in Docker']);
  assert.deepEqual(read(p(link, br, text('Built X'), br, text('Runs in Docker'))), ['Built X', 'Runs in Docker']);
  assert.deepEqual(read({ type: 'codeBlock', content: [text('https://github.com/a/b\nBuilt X\nRuns in Docker')] }), ['Built X', 'Runs in Docker']);
  assert.deepEqual(read(p(link), p(text('Notes for the team')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('Built X'))] }] }), ['Built X']);
  assert.deepEqual(read(p(text('No links here'))), []);
});

test('candidate text cannot add markup or unsafe links to the report page', () => {
  assert.equal(esc('<b a="1">'), '&lt;b a=&quot;1&quot;&gt;');
  const rec = { turns: [{ turn: 1, question: 'Q?', answer: '<script>x</script>', verdict: 'vague', credited: 0, source: 'rule', reason: '<img>', notes: [], evidence: [{ label: 'x', url: 'javascript:alert(1)' }] }] };
  const s = { level: null, turns: [] };
  const html = reportPage({ key: 'H-1', url: 'https://x' }, rec, { label: 'Not settled', questions: 1, projects: [], jobFit: [], skills: { ownership: s, understanding: s, design_reasoning: s }, notes: { verified: [], contradicted: [], unclear: [] } });
  assert.ok(!/<script|<img|javascript:/.test(html));
});