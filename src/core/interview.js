// Next-question choice, answer checks, report and ranking. Pure functions over one stored record, so the
// Jira panel, the Rovo agent and the tests all follow the same rules.
import {
  count, T, QUESTION_LIMIT, MAX_TURNS, AREAS, SKILLS, AREA_LABEL, VERDICTS, OUTCOME, OUTCOME_LABEL, ANSWER_INJECTION, TEMPLATE, PERSONAL, DONT_KNOW, TECH,
  RUBRIC, escapeRe, oneLine, short, similar, tokenLeak, words,
} from './rules.js';
import { bestFor } from './questions.js';
import { exchanges, fit, guessCandidate, parseTranscript } from './transcript.js';

const DOUBTS = ['bulk_commit', 'short_history', 'other_authors'];
const RETRY = ['vague', 'partial', 'wrong']; // someone who does not know gets a new topic, not the same one again

const confident = (t) => t.confidence == null || t.confidence >= T.minConfidence;
const conflict = (t) => t.matchesCode === 'no' && t.verdict === 'wrong';
const isHistory = (t) => String(t.kind).startsWith('history:') || Boolean(t.historyRoot);
const isGood = (t, sure = true) => t.verdict === 'correct' && t.credited >= 2 && t.matchesCode !== 'no' && (!sure || confident(t));
const isBad = (t) => t.area !== 'job_fit' && confident(t) && (t.source !== 'rule' || t.verdict === 'no_answer')
  && (conflict(t) || ['vague', 'no_answer', 'off_topic'].includes(t.verdict));

const inArea = (turns, area) => turns.filter((t) => t.area === area);
const bestLevel = (turns, area) => Math.max(0, ...inArea(turns, area).map((t) => t.credited));

const waiting = (rec) => rec.pending || [];
const itemOf = (rec, entry) => rec.items.find((i) => i.id === entry.itemId) || entry.item || null;
const missed = (t) => t.credited === 0 && t.verdict !== 'correct';
const orderOf = (i) => (i.order == null ? 100 - (i.priority || 0) : i.order);

function followUpFor(rec) {
  const { turns } = rec;
  const last = turns[turns.length - 1];
  if (!last || !RETRY.includes(last.verdict) || !last.followUp || last.injection || (rec.skipped || []).includes(last.followUp)) return null;
  const root = last.root || last.itemId;
  if (turns.filter((t) => t.root === root).length >= T.deeperFollowUps) return null;
  if (turns.some((t) => similar(last.followUp, t.question) >= 0.8)) return null;
  const item = rec.items.find((i) => i.id === root) || {};
  return {
    ...item, id: `f${turns.length + 1}`, root, area: last.area, level: last.level, project: last.project, kind: 'follow_up', simple: null, follow: null,
    historyRoot: isHistory(last), question: last.followUp, evidence: item.evidence || [],
    reason: `Follow-up: the last answer ${{ vague: 'was too general', partial: 'was only partly right', wrong: 'did not fit the code' }[last.verdict]}, so this asks for one concrete detail.`,
  };
}

/**
 * The next question for this record, or {question: null, reason}. Never changes the record.
 * Questions have a fixed order: what the repository contradicts, then the code, its history, the design and the job.
 * Answers change it: a weak answer gets one follow-up, two misses in a row let the candidate pick the topic.
 */
export function suggest(rec) {
  const { turns, items } = rec;
  const later = waiting(rec);
  const total = turns.length + later.length;
  if (rec.endedAt) return { question: null, ended: true, reason: 'The interview has ended.' };
  if (total >= QUESTION_LIMIT) return { question: null, reason: `All ${QUESTION_LIMIT} suggested questions are used. You can still add your own.` };
  const used = new Set([...turns, ...later].map((t) => t.itemId));
  const own = [...turns, ...later].filter((t) => (t.kind || (t.item && t.item.kind)) === 'interviewer').map((t) => t.question);
  const left = items.filter((i) => !used.has(i.id) && !(rec.skipped || []).includes(i.question) && !own.some((q) => similar(i.question, q) >= 0.6));
  const lost = turns.slice(-2).length === 2 && turns.slice(-2).every(missed);
  const last = turns.slice(-T.stuckAfter);
  const advice = last.length === T.stuckAfter && last.every(missed) ? `The last ${T.stuckAfter} answers showed nothing about this code. It is fine to end the interview here.` : null;
  const rescue = left.find((i) => i.kind === 'rescue');
  if (lost && rescue) return { ...rescue, advice, reason: `${rescue.reason} The last two answers did not land.` };
  const follow = !lost && followUpFor(rec);
  if (follow) return { ...follow, advice };
  const ready = left.filter((i) => i.kind !== 'rescue');
  if (!ready.length) return rescue ? { ...rescue, advice } : { question: null, reason: 'No prepared question is left. You can still add your own.' };
  const area = (t) => t.area || (itemOf(rec, t) || {}).area;
  const open = AREAS.filter((a) => ![...turns, ...later].some((t) => area(t) === a) && ready.some((i) => i.area === a));
  const tight = QUESTION_LIMIT - total <= open.length;
  const noHistory = !turns.some((t) => isGood(t) && isHistory(t));
  const place = (i) => {
    const same = i.link && turns.find((t) => (itemOf(rec, t) || {}).link === i.link);
    // Asking why about code they could not explain leads nowhere. A second history question helps only if the first failed.
    return orderOf(i) + (same && missed(same) ? 40 : 0) - (orderOf(i) === 90 && noHistory && turns.some(isHistory) ? 35 : 0);
  };
  const best = ready.filter((i) => !tight || open.includes(i.area)).reduce((a, b) => (place(b) < place(a) ? b : a));
  return { ...best, advice };
}

function classify(rec, question) {
  const area = [['job_fit', /\b(job|role|requirement|production|company|position|at work)\b/i],
    ['design_reasoning', /\b(why|trade-?offs?|design|choose|chose|alternative|instead|scale)\b/i],
    ['ownership', /\b(commit|history|wrote|write|yourself|who|team|built first|your part|alone)\b/i]].find(([, re]) => re.test(question));
  const level = [[4, /\b(what if|if you had to|how would you|extend|scale|ten times|10x)\b/i], [3, /\b(why|trade-?offs?|instead of|chose|choose)\b/i],
    [2, /\b(how|walk me through|step by step|explain)\b/i]].find(([, re]) => re.test(question));
  const last = rec.turns[rec.turns.length - 1];
  const named = rec.projects.find((p) => question.toLowerCase().includes(p.name.toLowerCase()));
  const name = (named && named.name) || (last && last.project) || rec.projects[0].name;
  const a = area ? area[0] : 'understanding';
  let req;
  let reqCap;
  if (a === 'job_fit' && rec.reqs.length) {
    const asked = words(question);
    const overlap = rec.reqs.map((r) => words(r.text).filter((t) => asked.includes(t)).length);
    const max = Math.max(...overlap);
    if (max > 0) { req = overlap.indexOf(max); reqCap = Math.max(2, ((bestFor(rec.projects, req) || { scores: [] }).scores[req] || 0) + 1); }
  }
  return { id: `h${rec.turns.length + 1}`, area: a, level: level ? level[0] : 2, project: name, kind: 'interviewer', question, topic: name, follow: `Can you give one concrete example from ${name}?`, evidence: [], reason: "The interviewer's own question.", req, reqCap };
}

/** The question an answer belongs to: the suggestion, a prepared question, or the interviewer's own. */
export function resolveItem(rec, { questionId, question }) {
  const next = suggest({ ...rec, endedAt: null });
  const q = oneLine(question, 600);
  const prepared = [next, ...rec.items].filter((i) => i && i.question);
  const byId = prepared.find((i) => i.id === questionId);
  if (byId && (!q || similar(byId.question, q) >= 0.6)) return byId;
  if (!q) throw new Error('Unknown question. Ask for the next question first.');
  if (PERSONAL.test(q)) throw new Error('That question looks personal rather than about the work, so it was not recorded.');
  return prepared.find((i) => similar(i.question, q) >= 0.6) || classify(rec, q);
}

const HEDGE = /\b(?:would|could|might|should|plan(?:ned)?|consider(?:ed)?|instead|rather|not|no|never|without|if|maybe|later|next|future)\b|n't\b/i;
const BUILT = /\bI(?:'ve| have)?\s+(?:also\s+|then\s+|first\s+)?(?:built|wrote|written|implemented|made|created|designed|developed|coded)\b/i;

/** Facts in the answer that the repository contradicts. */
export function repositoryConflicts(project, answer) {
  const out = [];
  for (const t of TECH) {
    if (project.tech.includes(t.label)) continue;
    const m = new RegExp(`(^|[^\\w.-])${escapeRe(t.label)}(?![\\w-])`, t.cased ? '' : 'i').exec(answer);
    if (m && !HEDGE.test(answer.slice(0, m.index).split(/[.!?;:\n]/).pop())) out.push({ text: `mentions ${t.label}, but no code in ${project.name} uses it`, evidence: [] });
  }
  for (const s of answer.split(/(?<=[.!?;])\s+|\n+/)) {
    const m = BUILT.exec(s);
    if (!m || HEDGE.test(s.slice(0, m.index))) continue;
    const rest = s.slice(m.index + m[0].length);
    for (const [file, ev] of Object.entries(project.othersOnly)) {
      if (rest.includes(file) || rest.includes(file.split('/').pop())) out.push({ text: `says the candidate wrote ${file}, but every commit to it is by other accounts`, evidence: [ev], files: true });
    }
  }
  return out;
}

/**
 * Judge one answer. `proposal` comes from the interviewer or from Rovo:
 * {source: 'interviewer'|'rovo', verdict, level, matchesCode, confidence, reason, quote, followUp}.
 * A person's judgement stands, with any repository conflict shown beside it. A Rovo judgement must
 * pass the rules below before it earns credit. Without a proposal only the rules judge.
 */
export function judge(rec, item, answer, proposal) {
  const project = rec.projects.find((p) => p.name === item.project) || rec.projects[0];
  const text = String(answer || '').trim().slice(0, 4000);
  const injection = ANSWER_INJECTION.test(text);
  const clean = injection ? text.split(/(?<=[.!?])\s+|\n+/).filter((s) => !ANSWER_INJECTION.test(s)).join(' ').trim() : text;
  const names = new Set([...project.defs, ...(`${item.code || ''} ${item.diff || ''} ${item.evidence.filter((e) => e.type === 'code').map((e) => e.label).join(' ')}`.match(/[A-Za-z_]\w{3,}/g) || []).map((t) => t.toLowerCase())]);
  const asked = new Set((item.question.match(/[A-Za-z_]\w{3,}/g) || []).map((t) => t.toLowerCase()));
  const said = [...new Set((clean.match(/[A-Za-z_]\w{3,}/g) || []).map((t) => t.toLowerCase()))];
  const specific = said.filter((t) => names.has(t) && !asked.has(t));
  const conflicts = repositoryConflicts(project, clean);
  const notes = [];
  const human = Boolean(proposal && proposal.source === 'interviewer');
  let verdict = proposal && VERDICTS.includes(proposal.verdict) ? proposal.verdict : null;
  // One click gives a judgement without a level. It then means the level the question aims at.
  let level = human && proposal.level == null ? usualLevel(item, verdict) : Math.max(0, Math.min(4, Math.trunc(Number(proposal && proposal.level)) || 0));
  let confidence = proposal && !human ? Number(proposal.confidence) : null;
  if (!(confidence >= 1 && confidence <= 5)) confidence = null;
  let matchesCode = proposal && ['yes', 'no', 'unclear'].includes(proposal.matchesCode) ? proposal.matchesCode : 'unclear';
  let source = verdict ? proposal.source : 'rule';
  let reason = oneLine(proposal && proposal.reason, 400);

  if (human && verdict && !clean && !injection) {
    // Judged live without notes: the interviewer heard the answer.
  } else if (!clean) {
    [verdict, level, source, confidence, matchesCode] = [injection ? 'off_topic' : 'no_answer', 0, 'rule', null, 'unclear'];
    reason = injection ? 'The answer only holds text aimed at the evaluator.' : 'No answer was given.';
  } else if (TEMPLATE.test(clean)) {
    [verdict, level, source, confidence, matchesCode] = ['vague', 0, 'rule', null, 'unclear'];
    reason = 'This is placeholder text, not an answer, so it is not judged.';
  } else if (!verdict) {
    const enough = specific.length >= T.fallbackNames;
    [verdict, level] = enough ? ['partial', 1] : ['vague', 0];
    reason = `Checked by rules only: the answer names ${count(specific.length, 'specific part')} of the code. An interviewer should judge it.`;
  }
  let credited = ['correct', 'partial'].includes(verdict) ? Math.min(level, item.level + (verdict === 'correct' ? 1 : 0)) : 0;
  if (source === 'rovo') {
    if (credited && !specific.length) {
      if (item.area === 'job_fit') credited = Math.min(credited, 2);
      else if (/^(claim|flag)/.test((item.root && (rec.items.find((i) => i.id === item.root) || {}).kind) || item.kind)) {
        credited = 1; // "Two months was wrong, it was one day" is a good answer without naming any code
        notes.push('This explains the mismatch. It names no code, so it does not count as proof of ownership.');
      }
      else {
        [verdict, credited, confidence, source] = ['vague', 0, null, 'rule'];
        notes.push("No level credited: the answer names nothing specific to this code beyond the question's own words.");
      }
    }
    const serious = conflicts.filter((c) => c.files || ['understanding', 'ownership'].includes(item.area));
    if (serious.length && verdict !== 'wrong') [verdict, credited, matchesCode, confidence, source] = ['wrong', 0, 'no', null, 'rovo'];
  } else if (human && verdict === 'wrong') {
    if (DONT_KNOW.test(clean) && clean.split(/\s+/).length <= 14 && !specific.length) {
      verdict = 'no_answer';
      notes.push("Saved as \"Didn't know\": saying so does not conflict with the code.");
    } else matchesCode = 'no';
  }
  if (item.area === 'job_fit' && item.reqCap != null && credited > item.reqCap) {
    credited = item.reqCap;
    notes.push(`Job fit is capped at level ${item.reqCap}: the code shows this requirement only to that degree.`);
  }
  conflicts.forEach((c) => notes.push(`Repository check: the answer ${c.text}.`));
  if (injection) notes.push('The answer contained text aimed at the evaluator. It was ignored.');
  if (!(confidence == null || confidence >= T.minConfidence)) notes.push(`Rovo was unsure (confidence ${confidence} of 5), so this answer does not affect the ownership result.`);

  const flat = oneLine(text, 4000);
  const quoted = oneLine(proposal && proposal.quote, 300).replace(/^["']|["']$/g, '');
  const at = quoted.length > 2 ? flat.toLowerCase().indexOf(quoted.toLowerCase()) : -1;
  let followUp = oneLine(proposal && proposal.followUp, 260);
  if (!followUp.endsWith('?') || PERSONAL.test(followUp) || givesAway(item, followUp)) followUp = '';
  return {
    turn: rec.turns.length + 1, itemId: item.id, root: item.root || null, historyRoot: Boolean(item.historyRoot), kind: item.kind, area: item.area, level: item.level,
    project: item.project, req: item.req == null ? null : item.req, reqCap: item.reqCap == null ? null : item.reqCap, question: item.question, answer: text,
    verdict, credited, matchesCode, confidence, source, injection, reason, notes,
    quote: at >= 0 ? flat.slice(at, at + quoted.length) : short(flat, 90), followUp: followUp || (RETRY.includes(verdict) && item.follow) || null,
    evidence: [...item.evidence.slice(0, 2), ...conflicts.flatMap((c) => c.evidence)].slice(0, 3),
  };
}

/** A follow-up must not hand over the old line that a history question asks the candidate to recall. */
export function givesAway(item, followUp) {
  return Boolean(item.hidden && followUp) && tokenLeak(item.hidden, item.question, followUp);
}

function roomFor(rec) {
  if (rec.endedAt) throw new Error('This interview has ended. Reopen it to add answers.');
  if (rec.turns.length + waiting(rec).length >= MAX_TURNS) throw new Error(`The limit of ${MAX_TURNS} answers is reached.`);
}
const usualLevel = (item, verdict) => ({ correct: Math.max(1, item.level), partial: Math.max(1, item.level - 1) }[verdict] || 0);

/** Keep an answer without a judgement. The interviewer judges it later. */
export function keep(stored, input) {
  const rec = { ...stored };
  roomFor(rec);
  const item = resolveItem(rec, input);
  const answer = String(input.answer || '').trim().slice(0, 3000);
  if (!answer) throw new Error('Write a short note about the answer first.');
  const entry = waitingEntry(rec, item, item.question, answer, 'notes'); // also raises rec.pendingSeq
  return { ...rec, pending: [...waiting(rec), entry] };
}
function waitingEntry(rec, item, question, answer, from) {
  const known = rec.items.some((i) => i.id === item.id);
  const seq = (rec.pendingSeq = (rec.pendingSeq || 0) + 1);
  return { id: `p${seq}`, itemId: known ? item.id : null, item: known ? null : { ...item, code: null }, question, answer, from };
}

const knownConflicts = (rec, p) => {
  const project = rec.projects.find((x) => x.name === (itemOf(rec, p) || {}).project) || rec.projects[0];
  return repositoryConflicts(project, p.answer).map((c) => `The answer ${c.text}`);
};
/** Store what Rovo found when it compared a waiting answer with the code. This never rates the answer. */
export function addCheck(rec, id, check) {
  if (!waiting(rec).some((p) => p.id === id)) throw new Error('This answer is already judged or was removed.');
  // Rovo can overlook a technology the repository does not use. The fixed check does not.
  const add = (p) => ({ ...check, conflicts: [...knownConflicts(rec, p), check.conflicts].filter(Boolean).join('. ') });
  return { ...rec, pending: waiting(rec).map((p) => (p.id === id ? { ...p, check: add(p) } : p)) };
}

/** Judge one waiting answer. */
export function judgeWaiting(rec, id, proposal) {
  const entry = waiting(rec).find((p) => p.id === id);
  if (!entry) throw new Error('This answer is already judged or was removed.');
  const item = itemOf(rec, entry);
  const followUp = proposal.followUp || (entry.check && entry.check.followUp);
  const turn = { ...judge(rec, item, entry.answer, { ...proposal, followUp }), answerFrom: entry.from, check: entry.check || null };
  if (entry.from === 'transcript') turn.question = entry.question;
  return { ...rec, turns: [...rec.turns, turn], pending: waiting(rec).filter((p) => p.id !== id) };
}
export const dropWaiting = (rec, id) => ({ ...rec, pending: waiting(rec).filter((p) => p.id !== id) });
export const skip = (rec, question) => ({ ...rec, skipped: [...new Set([...(rec.skipped || []), oneLine(question, 600)])].slice(-40) });
export const end = (rec, at) => ({ ...rec, endedAt: at });
export const reopen = (rec) => ({ ...rec, endedAt: null });

/** Match a meeting transcript to the interview: fill in answers judged live, and queue the others for judging. */
export function importTranscript(input, text, { candidate, hints = [] } = {}) {
  const rec = { ...input, pending: waiting(input).filter((p) => p.from !== 'transcript') };
  const { speakers, lines } = parseTranscript(text);
  if (speakers.length < 2) throw new Error('I could not tell the speakers apart. Each part needs the speaker\'s name, such as "Asha: ...". Transcripts copied from Zoom, Meet or Teams have this.');
  const who = speakers.some((s) => s.name === candidate) ? candidate : guessCandidate(speakers, hints);
  const { list, dropped } = exchanges(lines, who);
  if (!list.length) throw new Error(`I found no questions answered by ${who}. If someone else is the candidate, choose them and try again.`);
  let turns = [...rec.turns];
  let filled = 0;
  let over = 0;
  for (const x of list) {
    const best = (all, texts) => all.map((o) => [Math.max(...texts(o).filter(Boolean).map((t) => fit(x.question, t))), o]).reduce((a, b) => (b[0] > a[0] ? b : a), [0, null]);
    const [s1, turn] = best(turns.filter((t) => !t.filledNow), (t) => [t.question, (itemOf(rec, t) || {}).simple]);
    if (turn && s1 >= 0.5) {
      if (!turn.answer || turn.answerFrom === 'transcript' || turn.answer.length < x.answer.length) {
        turns = turns.map((t) => (t === turn ? { ...t, answer: x.answer, quote: short(oneLine(x.answer, 3000), 90), answerFrom: 'transcript', filledNow: true } : t));
        filled += 1;
      }
      continue;
    }
    if (turns.length + rec.pending.length >= MAX_TURNS) { over += 1; continue; }
    const taken = new Set([...turns, ...rec.pending].map((t) => t.itemId));
    const [s2, item] = best(rec.items.filter((i) => !taken.has(i.id)), (i) => [i.question, i.simple]);
    const hit = item && s2 >= 0.5 ? item : classify(rec, x.question);
    rec.pending = [...rec.pending, waitingEntry(rec, hit, x.question, x.answer, 'transcript')];
  }
  rec.turns = turns.map(({ filledNow, ...t }) => t);
  return { rec, summary: { candidate: who, speakers: speakers.map((s) => s.name), filled, added: rec.pending.filter((p) => p.from === 'transcript').length, personal: dropped.personal, over } };
}

export function record(rec, input) {
  roomFor(rec);
  const turn = judge(rec, resolveItem(rec, input), input.answer, input.proposal);
  return { ...rec, turns: [...rec.turns, turn] };
}

/** A person corrects the judgement of an earlier answer. */
export function revise(rec, number, { verdict, level, reason }) {
  if (!VERDICTS.includes(verdict)) throw new Error('Unknown judgement.');
  return {
    ...rec,
    turns: rec.turns.map((t) => {
      if (t.turn !== number) return t;
      let credited = ['correct', 'partial'].includes(verdict) ? Math.max(0, Math.min(4, level == null ? usualLevel(t, verdict) : Number(level) || 0, t.level + (verdict === 'correct' ? 1 : 0))) : 0;
      if (t.reqCap != null) credited = Math.min(credited, t.reqCap);
      return { ...t, verdict, credited, source: 'interviewer', confidence: null, matchesCode: verdict === 'wrong' ? 'no' : 'unclear', reason: oneLine(reason, 400) || 'Changed by the interviewer.', notes: t.notes.filter((n) => n.startsWith('Repository check')) };
    }),
  };
}

function projectOutcome(p, turns) {
  const on = turns.filter((t) => t.project === p.name);
  const good = on.filter((t) => isGood(t));
  const bad = on.filter(isBad);
  const clash = on.filter(conflict);
  const doubts = p.flags.filter((f) => DOUBTS.includes(f.kind));
  const contradicted = p.claims.filter((c) => c.status === 'contradicted');
  const history = good.filter(isHistory);
  const owner = good.filter((t) => t.area === 'ownership');
  const turnsOf = (list) => list.map((t) => t.turn);
  if (good.length >= T.authorMinGood && !clash.length && history.length >= T.authorMinHistory && (!doubts.length || owner.length)) {
    return { outcome: OUTCOME.AUTHOR, turns: turnsOf(good), why: `${good.length} answers explained the code correctly, including what changed in its history.` };
  }
  if ((doubts.length || contradicted.length) && bad.length >= T.notAuthorMinBad && clash.filter(isBad).length >= T.notAuthorMinConflicts && !on.some((t) => isGood(t, false))) {
    return { outcome: OUTCOME.NOT_AUTHOR, turns: turnsOf(bad), why: `The repository raised doubts, and ${bad.length} answers could not explain the code or conflict with it.` };
  }
  let why = `${good.length} strong and ${count(bad.length, 'weak answer')}: not enough either way.`;
  if (!on.length) why = 'Not discussed yet.';
  else if (clash.length) why = 'Some answers conflict with the code, but not enough to decide.';
  else if (good.length >= T.authorMinGood && !history.length) why = 'The final code was explained well, but no answer covered what changed in its history.';
  else if (good.length >= T.authorMinGood) why = 'The code was explained well, but the doubt the repository raised is still open.';
  if (!good.length && !clash.length && on.length >= T.notShownMinAsked && bad.length >= T.notShownMinBad) {
    return { outcome: OUTCOME.INCONCLUSIVE, label: 'Ownership not shown', turns: turnsOf(on), why: `None of ${on.length} answers explained this code. That is not proof that someone else wrote it.` };
  }
  return { outcome: OUTCOME.INCONCLUSIVE, turns: turnsOf(on), why };
}

export function report(rec) {
  const { turns, reqs } = rec;
  const projects = rec.projects.map((p) => ({ name: p.name, url: p.url, ...projectOutcome(p, turns) })).map((p) => ({ ...p, label: p.label || OUTCOME_LABEL[p.outcome] }));
  const all = projects.map((p) => p.outcome);
  const outcome = [OUTCOME.NOT_AUTHOR, OUTCOME.AUTHOR].find((o) => all.includes(o)) || OUTCOME.INCONCLUSIVE;
  const label = projects.every((p) => p.label === 'Ownership not shown') ? 'Ownership not shown' : OUTCOME_LABEL[outcome];
  const skills = Object.fromEntries(SKILLS.map((a) => {
    const level = bestLevel(turns, a);
    return [a, { level: level || null, asked: inArea(turns, a).length, turns: level ? inArea(turns, a).filter((t) => t.credited === level).map((t) => t.turn) : [] }];
  }));
  const jobFit = reqs.map((r, i) => {
    const direct = turns.filter((t) => t.req === i);
    if (direct.length) {
      const best = Math.max(...direct.map((t) => t.credited));
      return { ...r, level: best || null, how: best ? 'asked' : 'asked, level 1 not reached', turns: direct.map((t) => t.turn) };
    }
    const p = bestFor(rec.projects, i);
    const score = p ? p.scores[i] || 0 : 0;
    const shown = p ? turns.filter((t) => t.project === p.name && ['understanding', 'design_reasoning'].includes(t.area) && t.credited) : [];
    if (score >= T.jobFitIndirect && shown.length) {
      const best = shown.reduce((a, t) => (t.credited > a.credited ? t : a));
      return { ...r, level: Math.min(score, best.credited), how: `used in ${p.name}, not asked directly`, turns: [best.turn] };
    }
    return { ...r, level: null, how: 'not covered yet', turns: [] };
  });
  const verified = [
    ...rec.projects.flatMap((p) => p.claims.filter((c) => c.status === 'verified').map((c) => `${p.name}: "${short(c.claim, 90)}". ${c.why}`)),
    ...turns.filter((t) => isGood(t)).map((t) => `Answer ${t.turn}: ${short(t.reason || t.quote || `rated without notes. The question was: ${t.question}`, 140)}`)];
  const contradicted = [
    ...rec.projects.flatMap((p) => p.claims.filter((c) => c.status === 'contradicted').map((c) => `${p.name}: "${short(c.claim, 90)}". ${c.why}`)),
    ...turns.filter(conflict).map((t) => `Answer ${t.turn}: ${short(t.reason || t.quote || `rated without notes. The question was: ${t.question}`, 140)}`)];
  const unclear = [
    ...(waiting(rec).length ? [`${count(waiting(rec).length, 'answer')} not judged yet.`] : []),
    ...projects.filter((p) => p.outcome === OUTCOME.INCONCLUSIVE).map((p) => `Ownership of ${p.name}: ${p.why}`),
    ...AREAS.filter((a) => !inArea(turns, a).length && (a !== 'job_fit' || reqs.length)).map((a) => `${AREA_LABEL[a]}: not asked yet.`),
    ...turns.filter((t) => !confident(t)).map((t) => `Answer ${t.turn}: the judgement is unsure and needs a human look.`)];
  return { outcome, label, projects, skills, jobFit, notes: { verified, contradicted, unclear }, questions: turns.length, waiting: waiting(rec).length, ended: Boolean(rec.endedAt) };
}

/**
 * Rank candidates by the score people see. Equal scores share a place. Only contradicted ownership
 * changes the order; confirmed and unsettled do not. Fluency, answer length and number of projects are not inputs.
 */
export function rank(entries) {
  const rows = entries.map(({ key, name, rec }) => {
    const r = report(rec);
    const weight = (j) => (j.priority === 'nice' ? 1 : 2);
    const total = r.jobFit.reduce((n, j) => n + 4 * weight(j), 0);
    const fit = total ? r.jobFit.reduce((n, j) => n + (j.level || 0) * weight(j), 0) / total : 0;
    const skills = SKILLS.reduce((n, a) => n + (r.skills[a].level || 0), 0) / 12;
    const score = total ? T.jobFitWeight * fit + (1 - T.jobFitWeight) * skills : skills;
    return { key, name, r, score: Math.round(score * 100), last: r.outcome === OUTCOME.NOT_AUTHOR };
  });
  const byScore = (a, b) => a.last - b.last || b.score - a.score;
  rows.sort((a, b) => byScore(a, b) || a.key.localeCompare(b.key, 'en', { numeric: true })); // the key only keeps the list stable
  return rows.map((x) => {
    const tied = rows.filter((o) => o !== x && !byScore(o, x)).map((o) => o.key);
    const musts = x.r.jobFit.filter((j) => j.priority !== 'nice');
    const shown = SKILLS.filter((a) => x.r.skills[a].level).map((a) => `${AREA_LABEL[a].toLowerCase()} at level ${x.r.skills[a].level}`);
    const early = x.r.questions < T.fewQuestions ? ` Early result: only ${count(x.r.questions, 'question')} so far.` : '';
    const base = `${musts.length ? `Shows ${musts.filter((j) => (j.level || 0) >= 2).length} of ${count(musts.length, 'must-have')}. ` : ''}${shown.length ? `Skills shown: ${shown.join(', ')}.` : 'No skills shown yet.'}${early}`;
    let reason = `Ownership confirmed. ${base}`;
    if (x.last) reason = `Answers and repository contradict the claimed ownership, so placed last. ${base}`;
    else if (x.r.outcome === OUTCOME.INCONCLUSIVE) {
      reason = `${x.r.label === 'Not settled' ? 'Ownership not settled, and not held against the candidate.' : `Ownership not shown in ${count(x.r.questions, 'question')}.`} ${base}`;
    }
    if (tied.length) reason += ` Same score as ${tied.join(', ')}, so they share this place.`;
    return { place: 1 + rows.filter((o) => byScore(o, x) < 0).length, key: x.key, name: x.name, outcome: x.r.outcome, label: x.r.label, score: x.score, questions: x.r.questions, reason };
  });
}

/** The answers that wait for a judgement, each with what is needed to compare it with the code. */
export function waitingGuide(rec) {
  return waiting(rec).slice(0, 12).map((p) => {
    const item = itemOf(rec, p);
    return { id: p.id, question: p.question, answer: p.answer, project: item.project, alreadyChecked: Boolean(p.check), reference: item.expect || null, change: item.diff || null, code: item.code ? item.code.slice(0, 1200) : null };
  });
}

/** The next question for the Rovo agent, with the material behind it. No levels or ratings. */
export function questionGuide(rec, item) {
  if (!item.question) return { done: true, message: item.reason };
  return {
    questionId: item.id, question: item.question, whyThisQuestion: item.reason, project: item.project,
    simplerWording: item.simple || null, questionNumber: rec.turns.length + waiting(rec).length + 1, questionLimit: QUESTION_LIMIT,
    interviewerOnly: { reference: item.expect || null, change: item.diff || null, code: item.code || null, evidence: item.evidence },
  };
}
