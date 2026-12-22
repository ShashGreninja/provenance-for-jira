// The interview transcript and the report as PDF files. Only text and links are drawn.
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb } from 'pdf-lib';
import { AREA_LABEL, JUDGE_LABEL, SKILLS, VERDICT_LABEL, count, levelText } from './core/rules.js';

const PAGE = [595.28, 841.89]; // A4
const M = 54;
const INK = rgb(0.09, 0.17, 0.3);
const GREY = rgb(0.38, 0.44, 0.52);
const BLUE = rgb(0, 0.32, 0.8);
const LINE = rgb(0.86, 0.88, 0.91);
const safeLink = (url) => (/^https:\/\//.test(url || '') ? url : null);

async function writer(footer) {
  const pdf = await PDFDocument.create();
  const [plain, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const drawable = new Set(plain.getCharacterSet());
  let lost = false;
  const clean = (t) => [...String(t == null ? '' : t).normalize('NFC').replace(/[\u2190-\u21ff]/g, '->').replace(/\t/g, ' ').replace(/[\u200b-\u200d\ufeff]/g, '')]
    .map((ch) => { if (ch === '\n' || drawable.has(ch.codePointAt(0))) return ch; lost = true; return '?'; }).join('');
  let page;
  let y;
  const turn = () => { page = pdf.addPage(PAGE); y = PAGE[1] - M; };
  turn();
  const room = (h) => { if (y - h < M + 14) turn(); };
  const wrap = (text, font, size, width) => {
    const out = [];
    for (const para of clean(text).split('\n')) {
      let line = '';
      for (let w of para.split(/\s+/).filter(Boolean)) {
        while (font.widthOfTextAtSize(w, size) > width) { // a long path or link
          let n = w.length - 1;
          while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n -= 1;
          if (line) { out.push(line); line = ''; }
          out.push(w.slice(0, n)); w = w.slice(n);
        }
        const next = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(next, size) > width) { out.push(line); line = w; } else line = next;
      }
      out.push(line);
    }
    return out;
  };
  const text = (value, { size = 10.5, strong = false, color = INK, indent = 0, after = 4, keep = 0, url = null } = {}) => {
    const font = strong ? bold : plain;
    const lines = wrap(value, font, size, PAGE[0] - 2 * M - indent);
    room(size * 1.4 * Math.min(lines.length, 2) + keep);
    for (const l of lines) {
      room(size * 1.4);
      y -= size * 1.4;
      page.drawText(l, { x: M + indent, y, size, font, color });
      if (url && l) {
        const note = pdf.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [M + indent, y - 2, M + indent + font.widthOfTextAtSize(l, size), y + size], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(encodeURI(decodeURI(url))) } });
        page.node.addAnnot(pdf.context.register(note));
      }
    }
    y -= after;
  };
  return {
    text,
    heading: (t) => { y -= 10; text(t, { size: 13, strong: true, after: 5, keep: 34 }); },
    rule: () => { room(12); y -= 5; page.drawLine({ start: { x: M, y }, end: { x: PAGE[0] - M, y }, thickness: 0.7, color: LINE }); y -= 5; },
    bullets: (rows, none) => { if (!rows.length) text(none, { color: GREY }); rows.forEach((r) => text(`\u2022 ${r}`, { indent: 8 })); },
    link: (e, indent = 0) => text(e.label, { size: 9, color: safeLink(e.url) ? BLUE : GREY, indent, after: 2, url: safeLink(e.url) }),
    table: (head, rows, widths) => {
      const full = PAGE[0] - 2 * M;
      const row = (cells, font) => {
        const wrapped = cells.map((c, i) => wrap(c, font, 9.5, full * widths[i] - 8));
        const h = Math.max(...wrapped.map((w) => w.length)) * 13 + 6;
        room(h);
        let x = M;
        wrapped.forEach((w, i) => { w.forEach((l, n) => page.drawText(l, { x, y: y - 12 - n * 13, size: 9.5, font, color: INK })); x += full * widths[i]; });
        y -= h;
        page.drawLine({ start: { x: M, y }, end: { x: PAGE[0] - M, y }, thickness: 0.5, color: LINE });
      };
      row(head, bold); rows.forEach((r) => row(r, plain)); y -= 6;
    },
    finish: async (title) => {
      if (lost) text('Some characters could not be printed in this PDF and show as "?". The Jira issue and the Confluence report have the full text.', { size: 8.5, color: GREY });
      const pages = pdf.getPages();
      pages.forEach((p, i) => p.drawText(clean(`${footer}   |   Page ${i + 1} of ${pages.length}`), { x: M, y: 30, size: 8, font: plain, color: GREY }));
      pdf.setTitle(clean(title));
      pdf.catalog.set(PDFName.of('Lang'), PDFString.of('en'));
      return pdf.save();
    },
  };
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const answered = (rec) => [...rec.turns.map((t) => ({ ...t, judged: true })), ...(rec.pending || [])];

export async function transcriptPdf(issue, rec, now) {
  const w = await writer(`${issue.key} interview transcript`);
  w.text('Interview transcript', { size: 19, strong: true, after: 6 });
  w.text(`${issue.key}: ${issue.name}`, { size: 12, after: 2 });
  w.text(`${count(answered(rec).length, 'question')}. ${rec.endedAt ? `Interview ended ${day(rec.endedAt)}.` : 'Interview still open.'} Created ${day(now)}.`, { color: GREY, after: 2 });
  w.rule();
  answered(rec).forEach((t, i) => {
    w.text(`${i + 1}. ${t.question}`, { strong: true, size: 11, keep: 34 });
    w.text(t.answer || 'No notes were taken for this answer.', { indent: 12, color: t.answer ? INK : GREY });
    if (t.judged) {
      w.text(`${VERDICT_LABEL[t.verdict]}, ${levelText(t).toLowerCase()}. Judged by ${JUDGE_LABEL[t.source]}.`, { indent: 12, size: 9, color: GREY, after: 2 });
      if (t.reason) w.text(t.reason, { indent: 12, size: 9, color: GREY, after: 2 });
      t.notes.forEach((n) => w.text(n, { indent: 12, size: 9, color: GREY, after: 2 }));
      t.evidence.forEach((e) => w.link(e, 12));
    } else w.text('Not judged yet.', { indent: 12, size: 9, color: GREY });
    w.rule();
  });
  if (!answered(rec).length) w.text('No questions were recorded.', { color: GREY });
  return w.finish(`${issue.key} interview transcript`);
}

export async function reportPdf(issue, rec, r, now) {
  const w = await writer(`${issue.key} interview report`);
  w.text('Interview report', { size: 19, strong: true, after: 6 });
  w.text(`${issue.key}: ${issue.name}`, { size: 12, after: 2 });
  w.text(`${count(r.questions, 'judged answer')}. Created ${day(now)}.`, { color: GREY, after: 2 });
  w.rule();
  w.text(r.label, { size: 14, strong: true, after: 3 });
  r.projects.forEach((p) => w.text(`${p.name}: ${p.why}`));
  w.text('This supports the hiring team. It is not a hiring decision.', { size: 9, color: GREY });
  w.heading('Skills');
  w.table(['Area', 'Level', 'Questions asked'], SKILLS.map((a) => [AREA_LABEL[a], r.skills[a].level ? `${r.skills[a].level} of 4` : r.skills[a].asked ? 'Not shown' : 'Not asked', String(r.skills[a].asked)]), [0.45, 0.3, 0.25]);
  if (r.jobFit.length) {
    w.heading('Job requirements');
    w.table(['Requirement', 'Priority', 'Level', 'Basis'], r.jobFit.map((j) => [j.text, j.priority === 'nice' ? 'Nice to have' : 'Must have', j.level ? `${j.level} of 4` : '-', j.how]), [0.44, 0.17, 0.12, 0.27]);
  }
  w.heading('Supported by evidence'); w.bullets(r.notes.verified, 'Nothing yet.');
  w.heading('Contradicted'); w.bullets(r.notes.contradicted, 'Nothing.');
  w.heading('Still unclear'); w.bullets(r.notes.unclear, 'Nothing.');
  w.heading('What the repositories show');
  rec.projects.forEach((p) => {
    w.text(p.name, { strong: true, after: 2 });
    w.link({ label: p.url, url: p.url });
    w.text(`${count(p.facts.commits, 'commit')} on ${count(p.facts.activeDays, 'day')}, ${p.facts.firstDate} to ${p.facts.lastDate}. ${count(p.facts.contributors, 'contributor')}${p.facts.handleMatched ? `, ${count(p.facts.candidateCommits, 'commit')} by the candidate` : ''}.`);
    p.flags.forEach((f) => { w.text(f.text, { after: 1 }); f.evidence.slice(0, 2).forEach((e) => w.link(e)); });
  });
  return w.finish(`${issue.key} interview report`);
}
