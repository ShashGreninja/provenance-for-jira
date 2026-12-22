// Reads a meeting transcript and finds which answer belongs to which question. No model is involved.
import { PERSONAL, oneLine, words } from './rules.js';

const CLOCK = String.raw`[\[(]?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?[\])]?`;
const TIME_ONLY = new RegExp(`^${CLOCK}(?:\\s*(?:-->|-)\\s*${CLOCK})?(?:\\s+\\S+:\\S+)*$`);
const NAME = String.raw`[\p{L}][\p{L}\p{M}\d .,'’()_-]{0,48}?`;
const INLINE = new RegExp(`^(?:${CLOCK}\\s*[-–]?\\s*)?(${NAME})\\s*(?:${CLOCK}\\s*)?:\\s+(.+)$`, 'u');
const HEAD = new RegExp(`^(?:(${NAME})\\s*[-–|,]?\\s*${CLOCK}|${CLOCK}\\s*[-–|,]?\\s*(${NAME}))$`, 'u');

const ASKS = /\?|\b(?:tell me|walk me|talk me|explain|describe|pick (?:a|one|the)|let'?s look|show me|name one|think about|give me)\b/i;
const OPENS = /^(?:(?:so|okay|ok|and|alright|right|great|cool|now|yeah|um|uh)[\s,.]+)*(?:what|how|why|where|which|who|when|can|could|did|do|does|have|is|are|was|were|suppose|if)\b/i;
// Automatic transcripts often drop the question mark: "so in a few sentences what does it do".
const MIDWAY = /\b(?:what|how|why|which|where|when|who)\s+(?:do|does|did|is|are|was|were|would|could|can|should|made|part|parts|else|other|happens?|goes)\b/i;
const LOGISTICS = /can you hear|hear me|see my screen|how are you|how(?:'s| is) it going|nice to meet|good (?:morning|afternoon|evening)|ready to|shall we|any questions for (?:me|us)|do you have any questions|thanks? (?:you )?for|joining/i;
export const CLARIFY = /\bwhat (?:do|did) you mean\b|\bwdym\b|\bnot sure what you mean\b|\b(?:some|more) context\b|\b(?:can|could) you (?:repeat|rephrase|clarify|say that again)\b|\b(?:do not|don'?t) (?:understand|get) the question\b|\bsorry,? (?:what|say)\b/i;

/** Speakers and what they said, in order. Understands Zoom, Meet, Teams, WebVTT and plain "Name: text". */
export function parseTranscript(text) {
  const rows = String(text || '').replace(/\r/g, '').split('\n')
    .map((l) => l.replace(/<v\s+([^>]+)>/gi, '$1: ').replace(/<\/?[a-z][^>]*>/gi, '').replace(/\*\*/g, '').replace(/^(?:- |# )/, '').trim())
    .filter((l) => l && !/^WEBVTT/i.test(l) && !/^\d+$/.test(l) && !TIME_ONLY.test(l));
  const tidy = (n) => n.replace(/\s+/g, ' ').replace(/[\s,.-]+$/, '').trim();
  const fits = (n) => n && n.split(' ').length <= 5;
  const seen = new Map();
  const parsed = rows.map((l) => {
    const head = HEAD.exec(l);
    const m = head || INLINE.exec(l);
    const name = m ? tidy(head ? head[1] || head[2] : m[1]) : '';
    if (!fits(name)) return { l };
    seen.set(name, (seen.get(name) || 0) + 1);
    return { l, name, rest: head ? '' : m[2] };
  });
  // "The reason is: ..." also looks like a name. A real speaker comes back, unless the text is very short.
  const real = new Set([...seen].filter(([, n]) => n >= 2 || seen.size <= 2).map(([n]) => n));
  const lines = [];
  for (const p of parsed) {
    if (p.name && real.has(p.name)) {
      const last = lines[lines.length - 1];
      if (last && last.who === p.name) last.text = `${last.text} ${p.rest}`.trim(); else lines.push({ who: p.name, text: p.rest });
    } else if (lines.length) lines[lines.length - 1].text = `${lines[lines.length - 1].text} ${p.l}`.trim();
  }
  const said = lines.filter((l) => l.text);
  const speakers = [...new Set(said.map((l) => l.who))].map((name) => {
    const own = said.filter((l) => l.who === name);
    return { name, turns: own.length, asked: own.filter((l) => isQuestion(l.text)).length };
  });
  return { speakers, lines: said };
}

const isQuestion = (t) => ASKS.test(t) || OPENS.test(t) || MIDWAY.test(t);

/** The candidate: a name that fits the issue or git handle, a clear label, or the one who asks least. */
export function guessCandidate(speakers, hints) {
  const known = words(hints.join(' '));
  return (speakers.find((s) => /^(?:candidate|interviewee|a|answer)$/i.test(s.name))
    || speakers.find((s) => words(s.name).some((w) => known.includes(w)))
    || [...speakers].sort((a, b) => a.asked / a.turns - b.asked / b.turns || b.turns - a.turns)[0] || {}).name || null;
}

/** How well a spoken question fits a prepared one: people shorten and reword, so shared key words count. */
export function fit(spoken, prepared) {
  const [a, b] = [new Set(words(spoken)), new Set(words(prepared))];
  const both = [...a].filter((t) => b.has(t)).length;
  return both >= 3 || (both >= 2 && b.size <= 4) ? both / Math.min(a.size, b.size) : 0;
}

export function exchanges(lines, candidate) {
  const out = [];
  const dropped = { personal: 0 };
  let cur = null;
  const close = () => {
    if (!cur || !cur.answer || !isQuestion(cur.question)) return;
    if (PERSONAL.test(cur.question)) dropped.personal += 1;
    else if (!(LOGISTICS.test(cur.question) && cur.question.length < 160)) out.push({ question: oneLine(cur.question, 600), answer: cur.answer.trim().slice(0, 3000) });
  };
  for (const { who, text } of lines) {
    if (who === candidate) { if (cur) cur.answer = `${cur.answer} ${text}`.trim(); continue; }
    if (!cur) cur = { question: text, answer: '' };
    else if (!cur.answer) cur.question += ` ${text}`;
    else if (CLARIFY.test(cur.answer) && cur.answer.split(/\s+/).length <= 14) cur = { question: `${cur.question} ${text}`, answer: '' }; // they asked what was meant
    else if (isQuestion(text)) { close(); cur = { question: text, answer: '' }; }
    // Anything else is "right, okay" while the candidate goes on.
  }
  close();
  return { list: out, dropped };
}
