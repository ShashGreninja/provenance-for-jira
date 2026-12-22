// Confluence storage-format pages and Jira comments. Everything from people or repositories is escaped.
import { count, AREA_LABEL, JUDGE_LABEL, levelText, SKILLS, VERDICT_LABEL } from './core/rules.js';

export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const link = (e) => (/^https:\/\/(github\.com|bitbucket\.org)\//.test(e.url || '') ? `<a href="${esc(e.url)}">${esc(e.label)}</a>` : esc(e.label));
const list = (rows, none) => (rows.length ? `<ul>${rows.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : `<p>${none}</p>`);
const table = (head, rows) => `<table><tbody><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

export function reportPage(issue, rec, r) {
  return [
    `<p>Candidate issue: <a href="${esc(issue.url)}">${esc(issue.key)}</a>. ${count(r.questions, 'question')} asked.</p>`,
    `<h2>Result: ${esc(r.label)}</h2>`,
    '<p>This result supports the hiring team. It is not a hiring decision. "Not settled" means more evidence is needed, and is not held against the candidate.</p>',
    table(['Project', 'Ownership', 'Why'], r.projects.map((p) => [link({ url: p.url, label: p.name }), esc(p.label), esc(p.why)])),
    '<h2>Skills</h2>',
    table(['Area', 'Level (of 4)', 'Based on answers'], SKILLS.map((a) => [AREA_LABEL[a], r.skills[a].level || (r.skills[a].asked ? 'Not shown' : 'Not asked'), r.skills[a].turns.join(', ') || '-'])),
    '<h2>Job requirements</h2>',
    r.jobFit.length ? table(['Requirement', 'Priority', 'Level (of 4)', 'Basis'], r.jobFit.map((j) => [esc(j.text), j.priority === 'nice' ? 'Nice to have' : 'Must have', j.level || '-', esc(j.how)])) : '<p>No job description was given.</p>',
    '<h2>Supported by evidence</h2>', list(r.notes.verified, 'Nothing yet.'),
    '<h2>Contradicted</h2>', list(r.notes.contradicted, 'Nothing.'),
    '<h2>Still unclear</h2>', list(r.notes.unclear, 'Nothing.'),
    '<h2>Answers and evidence</h2>',
    ...rec.turns.map((t) => `<h3>${t.turn}. ${esc(t.question)}</h3><blockquote><p>${esc(t.answer) || 'No notes were taken for this answer.'}</p></blockquote><p><strong>${VERDICT_LABEL[t.verdict]}</strong>, ${levelText(t).toLowerCase()}, judged by ${JUDGE_LABEL[t.source]}. ${esc(t.reason)} ${esc(t.notes.join(' '))}</p>${t.evidence.length ? `<p>Evidence: ${t.evidence.map(link).join(', ')}</p>` : ''}`),
  ].join('');
}

export function rankingPage(project, rows) {
  return `<p>Order for <strong>${esc(project)}</strong>, from interview evidence and job fit. Equal scores share a place. "Not settled" does not affect the order. Contradicted ownership is placed last. Fluency, answer length and number of projects are not used. This supports the hiring team and is not a hiring decision.</p>${
    table(['Place', 'Candidate', 'Ownership', 'Questions', 'Why'], rows.map((r) => [r.place, `<a href="${esc(r.url)}">${esc(r.key)}</a> ${esc(r.name)}`, esc(r.label), r.questions, esc(r.reason)]))}`;
}

export function summaryComment(r) {
  const text = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
  const strong = (t) => ({ type: 'paragraph', content: [{ type: 'text', text: t, marks: [{ type: 'strong' }] }] });
  const section = (title, rows) => (rows.length ? [strong(title), { type: 'bulletList', content: rows.slice(0, 6).map((x) => ({ type: 'listItem', content: [text(x)] })) }] : []);
  return {
    type: 'doc', version: 1,
    content: [strong(`Interview evidence: ${r.label} after ${count(r.questions, 'question')}`),
      ...section('Supported by evidence', r.notes.verified), ...section('Contradicted', r.notes.contradicted), ...section('Ask next', r.notes.unclear)],
  };
}

/** Confluence storage HTML to plain text that keeps headings and bullets. */
export function storageToText(html) {
  return String(html || '').replace(/<h\d[^>]*>/gi, '\n# ').replace(/<li[^>]*>/gi, '\n- ').replace(/<br\s*\/?>|<\/(p|h\d|ul|ol|tr|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&(#39|rsquo|lsquo);/g, "'").replace(/&ndash;|&mdash;/g, '-').replace(/&amp;/g, '&')
    .replace(/^(- |# )\s*\n+/gm, '$1').replace(/\n{3,}/g, '\n\n').trim();
}

/** Plain text of a Jira rich-text description. */
export function adfToText(node) {
  if (!node) return '';
  if (node.type === 'text') {
    const href = (node.marks || []).find((m) => m.type === 'link');
    return href && !node.text.includes('://') ? `${node.text} ${href.attrs.href}` : node.text;
  }
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'inlineCard' || node.type === 'blockCard') return (node.attrs && node.attrs.url) || '';
  const inner = (node.content || []).map(adfToText).join('');
  if (node.type === 'listItem') return `- ${inner.trim()}\n`;
  if (node.type === 'heading') return `# ${inner}\n`;
  return ['paragraph', 'codeBlock'].includes(node.type) ? `${inner}\n` : inner;
}

/** Resume lines in a description: the bullets, or without bullets the plain lines below the repository link. */
export function claimLines(description) {
  const all = description.split('\n').map((l) => l.trim()).filter(Boolean);
  const isLink = (l) => /https?:\/\//.test(l);
  const bullet = /^[-*\u2022]\s+/;
  const bullets = all.filter((l) => bullet.test(l) && !isLink(l));
  const below = all.some(isLink) ? all.slice(all.findIndex(isLink) + 1).filter((l) => !isLink(l) && !l.startsWith('# ')) : [];
  return (bullets.length ? bullets : below).map((l) => l.replace(bullet, '')).slice(0, 8);
}
