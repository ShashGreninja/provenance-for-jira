// Question backlog, next-question choice, answer checks, report and ranking. Pure functions over one
// stored record, so the Jira panel, the Rovo agent and the tests all follow the same rules.
import {
  count, T, QUESTION_LIMIT, AREAS, SKILLS, AREA_LABEL, VERDICTS, OUTCOME, OUTCOME_LABEL, ANSWER_INJECTION, TEMPLATE, PERSONAL, TECH,
  RUBRIC, escapeRe, oneLine, short, similar, words,
} from './rules.js';
import { tokensOf } from './analyze.js';

const BUDGET = { ownership: 3, understanding: 2, design_reasoning: 3, job_fit: 2 };
const FIRST_LEVEL = { ownership: 2, understanding: 1, design_reasoning: 3, job_fit: 3 };
const DOUBTS = ['bulk_commit', 'short_history', 'other_authors'];
const WEAK = ['vague', 'partial', 'wrong', 'no_answer', 'off_topic'];

function bestFor(projects, i) {
  return projects.reduce((best, p) => ((p.scores[i] || 0) > (best ? best.scores[i] || 0 : -1) ? p : best), null);
}

export function buildBacklog(analyses, reqs) {
  const items = [];
  const add = (item) => {
    if (items.some((i) => i.question === item.question)) return;
    items.push({ id: `q${items.length + 1}`, evidence: [], ...item });
  };
  const projects = analyses.map((a) => a.project);
  analyses.forEach(({ project: p, material: m }, n) => {
    const drop = 5 * n;
    const on = (item) => add({ project: p.name, ...item });
    on({
      area: 'understanding', level: 1, kind: 'opener', priority: n ? 30 : 100,
      question: `In a few sentences, what does ${p.name} do, and which part of it did you build first?`,
      reason: 'Opening question: what the project does, and how it began.', evidence: [p.firstCommit].filter(Boolean),
      expect: p.firstCommit ? `The first commit was: ${p.firstCommit.label}.` : null,
    });
    for (const f of p.flags) {
      const q = {
        bulk_commit: `Most of ${p.name} arrived in one commit. How did the code come together before that, and why was it committed at once?`,
        short_history: `The history of ${p.name} covers only ${count(p.facts.activeDays, 'day')}. Where was it developed before that, and what did the first working version look like?`,
        other_authors: `Several accounts committed to ${p.name}. Which parts did you write yourself, and which did others write?`,
      }[f.kind];
      if (q) on({ area: 'ownership', level: 2, kind: `flag:${f.kind}`, priority: 80 - drop, question: q, reason: `The repository raised this: ${f.text}`, evidence: f.evidence });
    }
    m.moments.forEach((o, k) => {
      if (o.kind === 'removed') {
        on({
          area: 'ownership', level: 3, kind: 'history:removed', priority: 58 - drop - k, evidence: o.evidence,
          question: `An earlier version of ${p.name} had \`${o.name}\` in ${o.file}, and commit ${o.sha} removed it. What did it do, and why did you take it out?`,
          reason: 'The final code no longer shows this, so reading the repository today does not give the answer.',
          expect: `Commit ${o.sha} ("${o.subject}") removed ${o.name} from ${o.file}. A good answer says what it did and why it was dropped.`,
          diff: `${o.sha} ${o.subject}\nremoved: ${o.name} (from ${o.file})`,
        });
      } else {
        on({
          area: 'ownership', level: 2, kind: 'history:changed', priority: 60 - drop - k, evidence: o.evidence,
          question: `Commit ${o.sha} changed one line of ${o.file}; it now reads \`${o.after}\`. What did that line do before the change, and why did you change it?`,
          reason: 'The final code shows only the new line. The person who made the change remembers the old one.',
          expect: `The old line was \`${o.before}\` ("${o.subject}"). A correct answer recalls what it did and why it changed. Explaining only the new line is at most partly correct.`,
          diff: `${o.sha} ${o.subject}\n${o.file}\n- ${o.before}\n+ ${o.after}`, hidden: o.before,
        });
      }
    });
    if (!m.moments.length && m.commit) {
      on({
        area: 'ownership', level: 2, kind: 'commit', priority: 55 - drop, evidence: m.commit.evidence,
        question: `Commit ${m.commit.sha} in ${p.name} changed ${m.commit.files.join(' and ')}. What did that change add or fix, and why was it needed?`,
        reason: 'An author can explain why a specific change was made.', expect: `The commit message was: "${m.commit.subject}".`,
      });
    }
    m.central.forEach((d, k) => {
      const design = k % 2 === 1;
      on({
        area: design ? 'design_reasoning' : 'understanding', level: design ? 3 : 2, kind: 'code', priority: 70 - drop - k, evidence: d.evidence, code: d.code,
        question: design
          ? `Why did you structure \`${d.name}\` in ${d.file} the way it is, and what does that choice cost?`
          : `How does \`${d.name}\` in ${d.file} work, step by step?`,
        reason: `Other code in ${p.name} depends on this function.`,
      });
    });
    on({
      area: 'design_reasoning', level: 4, kind: 'adapt', priority: 47 - drop, evidence: [p.lastCommit].filter(Boolean),
      question: `If ${p.name} had to handle ten times more data or users, what would break first, and how would you change it?`,
      reason: 'Tests whether the candidate can adapt their own work.',
    });
    p.claims.forEach((c) => {
      const bad = c.status === 'contradicted';
      on({
        area: bad ? 'ownership' : 'understanding', level: 2, kind: 'claim', priority: (bad ? 62 : 45) - drop, evidence: c.evidence,
        question: bad ? `Your resume says "${short(c.claim)}" about ${p.name}. The repository does not show this. Can you explain?`
          : `Your resume says "${short(c.claim)}". Where in ${p.name} does that happen, and how does it work?`,
        reason: `Resume claim, ${c.status}: ${c.why}`, expect: c.why,
      });
    });
  });
  if (projects.length) {
    const order = reqs.map((r, i) => ({ ...r, i })).sort((a, b) => (a.priority === 'nice') - (b.priority === 'nice') || a.i - b.i);
    order.slice(0, 5).forEach((r, k) => {
      const p = bestFor(projects, r.i);
      const score = p.scores[r.i] || 0;
      const text = short(r.text, 120).replace(/\.?$/, '.');
      add({
        project: p.name, area: 'job_fit', level: score >= 2 ? 3 : 4, kind: 'job', priority: 60 - k, req: r.i, reqCap: score + 1, evidence: [p.lastCommit].filter(Boolean),
        question: score >= 2 ? `The job asks for: ${text} How does ${p.name} show this, and what would you do differently in production?`
          : `The job asks for: ${text} Which part of ${p.name} comes closest, and what would you change so that it fully meets it?`,
        reason: score >= 2 ? 'A job requirement this project covers.' : 'A job requirement the code shows only loosely.',
      });
    });
  }
  return items;
}

const confident = (t) => t.confidence == null || t.confidence >= T.minConfidence;
const conflict = (t) => t.matchesCode === 'no' && t.verdict === 'wrong';
const isHistory = (t) => String(t.kind).startsWith('history:') || Boolean(t.historyRoot);
const isGood = (t, sure = true) => t.verdict === 'correct' && t.credited >= 2 && t.matchesCode !== 'no' && (!sure || confident(t));
const isBad = (t) => t.area !== 'job_fit' && confident(t) && (t.source !== 'rule' || t.verdict === 'no_answer')
  && (conflict(t) || ['vague', 'no_answer', 'off_topic'].includes(t.verdict));

const inArea = (turns, area) => turns.filter((t) => t.area === area);
const bestLevel = (turns, area) => Math.max(0, ...inArea(turns, area).map((t) => t.credited));

export function bounds(turns, area) {
  const lo = bestLevel(turns, area);
  let hi = 4;
  inArea(turns, area).forEach((t) => {
    if (!t.injection && confident(t) && (t.source !== 'rule' || t.verdict === 'no_answer') && t.credited < t.level) hi = Math.min(hi, t.level - 1);
  });
  return [lo, Math.max(lo, hi)];
}

function followUpFor(rec) {
  const { turns } = rec;
  const last = turns[turns.length - 1];
  if (!last || !WEAK.includes(last.verdict) || !last.followUp || last.injection) return null;
  const root = last.root || last.itemId;
  if (turns.filter((t) => t.root === root).length >= T.deeperFollowUps) return null;
  if (turns.some((t) => similar(last.followUp, t.question) >= 0.6)) return null;
  if (turns.length >= QUESTION_LIMIT - 1 && AREAS.some((a) => !inArea(turns, a).length)) return null;
  const item = rec.items.find((i) => i.id === root) || {};
  return {
    ...item, id: `f${turns.length + 1}`, root, area: last.area, level: last.level, project: last.project, kind: 'follow_up',
    historyRoot: isHistory(last), question: last.followUp, evidence: item.evidence || [],
    reason: `Follow-up: answer ${last.turn} was ${last.verdict.replace('_', ' ')}, so the same point is asked more precisely.`,
  };
}

/** The next question for this record, or {question: null, reason}. Never changes the record. */
export function suggest(rec) {
  const { turns, items } = rec;
  if (turns.length >= QUESTION_LIMIT) return { question: null, reason: `The limit of ${QUESTION_LIMIT} questions is reached.` };
  const follow = followUpFor(rec);
  if (follow) return follow;
  const used = new Set(turns.map((t) => t.itemId));
  const left = items.filter((i) => !used.has(i.id) && !turns.some((t) => similar(i.question, t.question) >= 0.6));
  if (!left.length) return { question: null, reason: 'No prepared question is left.' };
  if (!turns.length) return left.find((i) => i.kind === 'opener') || left[0];
  const open = AREAS.filter((a) => !inArea(turns, a).length && left.some((i) => i.area === a));
  const historyAsked = turns.some(isHistory);
  const near = new Set(rec.projects.map((p) => p.name).filter((name) => {
    const on = turns.filter((t) => t.project === name);
    return on.length < 4 && on.filter((t) => isGood(t)).length === T.authorMinGood - 1 && !on.some(conflict);
  }));
  const tight = QUESTION_LIMIT - turns.length <= open.length;
  const key = (i) => {
    const asked = inArea(turns, i.area).length;
    const [lo, hi] = bounds(turns, i.area);
    const target = asked ? (lo < hi ? Math.max(1, Math.floor((lo + 1 + hi) / 2)) : hi) : FIRST_LEVEL[i.area];
    return [
      open.includes(i.area) ? 0 : (asked && lo === hi ? 2 : 1), near.has(i.project) ? 0 : 1, asked - BUDGET[i.area],
      !historyAsked && String(i.kind).startsWith('history:') ? 0 : 1,
      Math.abs(i.level - target) + (i.level < target ? 0.5 : 0), -i.priority, Number(i.id.slice(1)),
    ];
  };
  const less = (a, b) => { const n = a.findIndex((v, k) => v !== b[k]); return n >= 0 && a[n] < b[n]; };
  const best = left.filter((i) => !tight || open.includes(i.area)).map((i) => [key(i), i]).reduce((a, b) => (less(b[0], a[0]) ? b : a))[1];
  const [lo, hi] = bounds(turns, best.area);
  const label = AREA_LABEL[best.area].toLowerCase();
  const note = inArea(turns, best.area).length ? `Level in ${label} is between ${lo} and ${hi} so far.` : `Nothing asked on ${label} yet.`;
  return { ...best, reason: `${best.reason} ${note}` };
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
    if (max > 0) { req = overlap.indexOf(max); reqCap = ((bestFor(rec.projects, req) || { scores: [] }).scores[req] || 0) + 1; }
  }
  return { id: `h${rec.turns.length + 1}`, area: a, level: level ? level[0] : 1, project: name, kind: 'interviewer', question, evidence: [], reason: "The interviewer's own question.", req, reqCap };
}

/** The question an answer belongs to: the suggestion, a prepared question, or the interviewer's own. */
export function resolveItem(rec, { questionId, question }) {
  const next = suggest(rec);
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

function defaultFollowUp(item, verdict) {
  const p = item.project;
  if (WEAK.includes(verdict)) {
    if (item.area === 'ownership') return `Which change in ${p} did you make for this yourself, and what problem did it solve?`;
    if (item.area === 'job_fit' || item.level >= 4) return `Which file of ${p} would you change first for this, and what exactly would you change in it?`;
    if (item.area === 'design_reasoning') return 'What other way of doing this did you consider, and why did you not use it?';
    return item.level <= 1 ? `Name one part of ${p} that you built yourself. Which file is it in, and what does it do, step by step?` : `Which function or file in ${p} does this, and what does it do step by step?`;
  }
  return null;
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
  const human = proposal && proposal.source === 'interviewer';
  let verdict = proposal && VERDICTS.includes(proposal.verdict) ? proposal.verdict : null;
  let level = Math.max(0, Math.min(4, Math.trunc(Number(proposal && proposal.level)) || 0));
  let confidence = proposal && !human ? Number(proposal.confidence) : null;
  if (!(confidence >= 1 && confidence <= 5)) confidence = null;
  let matchesCode = proposal && ['yes', 'no', 'unclear'].includes(proposal.matchesCode) ? proposal.matchesCode : 'unclear';
  let source = verdict ? proposal.source : 'rule';
  let reason = oneLine(proposal && proposal.reason, 400);

  if (!clean) {
    [verdict, level, source, confidence, matchesCode] = [injection ? 'off_topic' : 'no_answer', 0, 'rule', null, 'unclear'];
    reason = injection ? 'The answer only holds text aimed at the evaluator.' : 'No answer was given.';
  } else if (TEMPLATE.test(clean)) {
    [verdict, level, source, confidence, matchesCode] = ['vague', 0, 'rule', null, 'unclear'];
    reason = 'This is placeholder text, not an answer, so it is not judged.';
  } else if (!verdict) {
    const enough = specific.length >= T.fallbackNames;
    [verdict, level] = enough ? ['partial', 1] : ['vague', 0];
    reason = `Checked by rules only: the answer names ${count(specific.length, 'specific part')} of the code. An interviewer or Rovo should judge it.`;
  }
  let credited = ['correct', 'partial'].includes(verdict) ? Math.min(level, item.level + (verdict === 'correct' ? 1 : 0)) : 0;
  if (source === 'rovo') {
    if (credited && !specific.length) {
      if (item.area === 'job_fit') credited = Math.min(credited, 2);
      else {
        [verdict, credited, confidence, source] = ['vague', 0, null, 'rule'];
        notes.push("No level credited: the answer names nothing specific to this code beyond the question's own words.");
      }
    }
    const serious = conflicts.filter((c) => c.files || ['understanding', 'ownership'].includes(item.area));
    if (serious.length && verdict !== 'wrong') [verdict, credited, matchesCode, confidence, source] = ['wrong', 0, 'no', null, 'rovo'];
  } else if (human && verdict === 'wrong' && matchesCode === 'unclear' && conflicts.length) matchesCode = 'no';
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
    quote: at >= 0 ? flat.slice(at, at + quoted.length) : short(flat, 90), followUp: followUp || defaultFollowUp(item, verdict),
    evidence: [...item.evidence.slice(0, 2), ...conflicts.flatMap((c) => c.evidence)].slice(0, 3),
  };
}

/** A follow-up must not hand over the old line that a history question asks the candidate to recall. */
export function givesAway(item, followUp) {
  if (!item.hidden || !followUp) return false;
  const asked = new Set(tokensOf(item.question));
  const said = new Set(tokensOf(followUp));
  return tokensOf(item.hidden).some((t) => !asked.has(t) && said.has(t) && (/\w{3,}/.test(t) || /^\d/.test(t)));
}

export function record(rec, input) {
  if (rec.turns.length >= QUESTION_LIMIT) throw new Error(`The limit of ${QUESTION_LIMIT} questions is reached.`);
  const turn = judge(rec, resolveItem(rec, input), input.answer, input.proposal);
  return { ...rec, turns: [...rec.turns, turn] };
}

/** A person corrects the judgement of an earlier answer. */
export function revise(rec, number, { verdict, level, reason, by }) {
  if (!VERDICTS.includes(verdict)) throw new Error('Unknown judgement.');
  return {
    ...rec,
    turns: rec.turns.map((t) => {
      if (t.turn !== number) return t;
      let credited = ['correct', 'partial'].includes(verdict) ? Math.max(0, Math.min(4, Number(level) || 0, t.level + (verdict === 'correct' ? 1 : 0))) : 0;
      if (t.reqCap != null) credited = Math.min(credited, t.reqCap);
      return { ...t, verdict, credited, source: 'interviewer', confidence: null, matchesCode: verdict === 'wrong' ? 'no' : 'unclear', reason: oneLine(reason, 400) || 'Changed by the interviewer.', changedBy: by || null };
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
  return { outcome: OUTCOME.INCONCLUSIVE, turns: turnsOf(on), why };
}

export function report(rec) {
  const { turns, reqs } = rec;
  const projects = rec.projects.map((p) => ({ name: p.name, url: p.url, ...projectOutcome(p, turns) }));
  const all = projects.map((p) => p.outcome);
  const outcome = [OUTCOME.NOT_AUTHOR, OUTCOME.AUTHOR].find((o) => all.includes(o)) || OUTCOME.INCONCLUSIVE;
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
      return { ...r, level: Math.min(score, best.credited), how: `shown in ${p.name}`, turns: [best.turn] };
    }
    return { ...r, level: null, how: 'not covered yet', turns: [] };
  });
  const verified = [
    ...rec.projects.flatMap((p) => p.claims.filter((c) => c.status === 'verified').map((c) => `${p.name}: "${short(c.claim, 90)}". ${c.why}`)),
    ...turns.filter((t) => isGood(t)).map((t) => `Answer ${t.turn}: ${short(t.reason || t.quote, 140)}`)];
  const contradicted = [
    ...rec.projects.flatMap((p) => p.claims.filter((c) => c.status === 'contradicted').map((c) => `${p.name}: "${short(c.claim, 90)}". ${c.why}`)),
    ...turns.filter(conflict).map((t) => `Answer ${t.turn}: ${short(t.reason || t.quote, 140)}`)];
  const unclear = [
    ...projects.filter((p) => p.outcome === OUTCOME.INCONCLUSIVE).map((p) => `Ownership of ${p.name}: ${p.why}`),
    ...AREAS.filter((a) => !inArea(turns, a).length && (a !== 'job_fit' || reqs.length)).map((a) => `${AREA_LABEL[a]}: not asked yet.`),
    ...turns.filter((t) => !confident(t)).map((t) => `Answer ${t.turn}: the judgement is unsure and needs a human look.`)];
  return { outcome, label: OUTCOME_LABEL[outcome], projects, skills, jobFit, notes: { verified, contradicted, unclear }, questions: turns.length };
}

/** Rank candidates from their reports. Fluency, answer length and number of projects are not inputs. */
export function rank(entries) {
  const rows = entries.map(({ key, name, rec }) => {
    const r = report(rec);
    const weight = (j) => (j.priority === 'nice' ? 1 : 2);
    const total = r.jobFit.reduce((n, j) => n + 4 * weight(j), 0);
    const fit = total ? r.jobFit.reduce((n, j) => n + (j.level || 0) * weight(j), 0) / total : 0;
    const skills = SKILLS.reduce((n, a) => n + (r.skills[a].level || 0), 0) / 12;
    const score = total ? T.jobFitWeight * fit + (1 - T.jobFitWeight) * skills : skills;
    return { key, name, r, fit, skills, score, sort: score + (r.outcome === OUTCOME.AUTHOR ? T.authorBonus : 0), last: r.outcome === OUTCOME.NOT_AUTHOR };
  });
  const order = (a, b) => a.last - b.last || Math.round((b.sort - a.sort) * 1e4) || a.key.localeCompare(b.key, 'en', { numeric: true });
  rows.sort(order);
  return rows.map((x, i) => {
    const musts = x.r.jobFit.filter((j) => j.priority !== 'nice');
    const shown = SKILLS.filter((a) => x.r.skills[a].level).map((a) => `${AREA_LABEL[a].toLowerCase()} at level ${x.r.skills[a].level}`);
    const early = x.r.questions < T.fewQuestions ? ` Early result: only ${count(x.r.questions, 'question')} so far.` : '';
    const base = `${musts.length ? `Shows ${musts.filter((j) => (j.level || 0) >= 2).length} of ${count(musts.length, 'must-have')}. ` : ''}${shown.length ? `Skills shown: ${shown.join(', ')}.` : 'No skills shown yet.'}${early}`;
    let reason = `Ownership confirmed. ${base}`;
    if (x.last) reason = `Answers and repository contradict the claimed ownership, so placed last. ${base}`;
    else if (x.r.outcome === OUTCOME.INCONCLUSIVE) {
      const better = 1 + rows.filter((o) => o !== x && order(o, { ...x, sort: x.score + T.authorBonus }) < 0).length;
      reason = `Ownership not settled, and not held against the candidate. ${better < i + 1 ? `Confirming it would move them to #${better}, so a follow-up matters.` : 'Confirming it would not change this place.'} ${base}`;
    }
    return { place: i + 1, key: x.key, name: x.name, outcome: x.r.outcome, label: x.r.label, score: Math.round(x.score * 100), questions: x.r.questions, reason };
  });
}

/** What the Rovo agent needs to judge the answer to one question. */
export function judgingGuide(rec, item) {
  if (!item.question) return { done: true, message: item.reason };
  return {
    questionId: item.id, question: item.question, whyThisQuestion: item.reason, area: item.area, aimedAtLevel: item.level, project: item.project,
    questionNumber: rec.turns.length + 1, questionLimit: QUESTION_LIMIT, levels: RUBRIC[item.area],
    interviewerOnly: { reference: item.expect || null, change: item.diff || null, code: item.code || null, evidence: item.evidence },
  };
}
