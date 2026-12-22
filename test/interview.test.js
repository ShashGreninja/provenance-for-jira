import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildBacklog } from '../src/core/questions.js';
import {
  addCheck, dropWaiting, end, importTranscript, judgeWaiting, keep, questionGuide, record, reopen, report, skip, suggest, waitingGuide,
} from '../src/core/interview.js';
import { exchanges, guessCandidate, parseTranscript } from '../src/core/transcript.js';
import { parseChecks } from '../src/core/rules.js';
import { reportPdf, transcriptPdf } from '../src/pdf.js';

const ev = (label) => ({ type: 'commit', label, url: 'https://github.com/a/planner/commit/1234567' });
const project = {
  name: 'Planner', url: 'https://github.com/a/planner', tech: ['React'], languages: ['typescript'], scores: [3, 0], defs: ['evaluate', 'hour_score'], othersOnly: {},
  reqHits: [{ label: 'TypeScript', field: null, file: 'web/plan.ts', ev: ev('web/plan.ts L1') }, null],
  facts: { commits: 60, activeDays: 1, spanDays: 0.2, firstDate: '2026-10-11', lastDate: '2026-10-11', contributors: 1, candidateCommits: 60, handleMatched: true },
  flags: [{ kind: 'short_history', text: 'Commits exist on only 1 day.', evidence: [ev('1234567 Start')] }],
  claims: [
    { claim: 'Developed over two months', status: 'contradicted', kind: 'duration', why: 'About 60 days claimed.', evidence: [ev('1234567 Start')] },
    { claim: 'Runs in Docker containers', status: 'contradicted', kind: 'tech', missing: ['Docker'], why: 'No file uses Docker.', evidence: [] },
  ],
  firstCommit: ev('1234567 Start'), lastCommit: ev('7654321 End'),
};
const fn = (name, file) => ({ name, file, code: `def ${name}(hours):\n    return hours`, doc: null, usedIn: 'api/main.py', evidence: [ev(`${file} L1`)] });
const material = { central: [fn('evaluate', 'api/planner.py'), fn('hour_score', 'api/score.py')], moments: [], commit: { sha: 'abc1234', subject: 'Plan safest outdoor windows for parents', files: ['api/planner.py'], names: ['evaluate'], evidence: [ev('abc1234 Plan')] } };
const reqs = [{ text: 'Strong TypeScript skills', priority: 'must' }, { text: 'Experience with Docker', priority: 'nice' }];
const fresh = () => ({ projects: [project], reqs, items: buildBacklog([{ project, material }], reqs), turns: [] });
const click = (rec, verdict, answer = '') => record(rec, { questionId: suggest(rec).id, answer, proposal: { source: 'interviewer', verdict } });

test('contradictions are asked first and nothing is asked twice', () => {
  let rec = fresh();
  const asked = [];
  while (suggest(rec).question) { asked.push(suggest(rec)); rec = click(rec, 'correct'); }
  assert.match(asked[1].question, /two months.*all 60 commits.*one day/);
  assert.ok(asked.slice(0, 6).some((q) => /Docker/.test(q.question)));
  assert.equal(asked.filter((q) => /Docker/.test(q.question)).length, 1); // the resume line covers the job requirement
  assert.equal(new Set(asked.map((q) => q.question)).size, asked.length);
  assert.ok(asked.every((q) => q.simple && !/\bthis\?|doing this\b/.test(q.question)));
  assert.equal(report(rec).outcome, 'confirmed');
});

test('someone who is lost gets to choose the topic, then a hint to stop', () => {
  let rec = click(click(fresh(), 'no_answer'), 'no_answer');
  assert.equal(suggest(rec).kind, 'rescue');
  rec = click(click(rec, 'no_answer'), 'no_answer');
  assert.match(suggest(rec).advice, /end the interview/);
  assert.equal(report(rec).label, 'Ownership not shown');
  assert.equal(report(rec).outcome, 'not_settled');
});

test('a weak answer gets one follow-up that names its subject; no answer gets a new topic', () => {
  const rec = click(click(fresh(), 'correct'), 'vague');
  assert.equal(suggest(rec).kind, 'follow_up');
  assert.match(suggest(rec).question, /before the first commit/);
  assert.notEqual(suggest(click(rec, 'vague')).kind, 'follow_up');
  assert.notEqual(suggest(click(click(fresh(), 'correct'), 'no_answer')).kind, 'follow_up');
});

test('"I do not know" is never stored as a conflict with the code', () => {
  assert.equal(click(fresh(), 'wrong', 'i dont remember').turns[0].verdict, 'no_answer');
  assert.equal(click(fresh(), 'wrong', 'oh thats what you meant... no clue').turns[0].verdict, 'no_answer');
  const t = click(fresh(), 'wrong', 'It stores everything in Redis').turns[0];
  assert.deepEqual([t.verdict, t.matchesCode], ['wrong', 'no']);
});

test('skip, end and reopen', () => {
  let rec = fresh();
  const first = suggest(rec).question;
  rec = skip(rec, first);
  assert.notEqual(suggest(rec).question, first);
  rec = end(click(rec, 'correct'), 5);
  assert.equal(suggest(rec).question, null);
  assert.throws(() => record(rec, { question: 'How does evaluate work?', answer: 'x' }), /ended/);
  assert.ok(report(rec).ended);
  assert.ok(suggest(reopen(rec)).question);
});

const SAID = [
  ['Asha Rao', 'Hi Ravi, can you hear me?'], ['Ravi K', 'Yes, all good.'],
  ['Asha Rao', 'Great. So in a few sentences, what does Planner do and which part did you build first'],
  ['Ravi K', 'It tells parents when it is safe to play outside. I built the evaluate function first.'],
  ['Asha Rao', 'Okay, right.'], ['Ravi K', 'It scores every hour.'],
  ['Asha Rao', 'Your resume says two months but all the commits are from one day. What explains the difference?'],
  ['Ravi K', 'Sorry, what do you mean?'],
  ['Asha Rao', 'How long did you work on it before the first commit?'],
  ['Ravi K', 'About a week, in another folder. Two months was wrong.'],
  ['Asha Rao', 'Which college did you go to?'], ['Ravi K', 'A small one.'],
  ['Asha Rao', 'Why did you choose FastAPI over Flask for the backend?'], ['Ravi K', 'The reason is: async calls to the weather service.'],
  ['Asha Rao', 'Do you have any questions for me?'], ['Ravi K', 'No, thank you.'],
];
const FORMATS = {
  plain: SAID.map(([n, t]) => `${n}: ${t}`).join('\n'),
  zoom: `WEBVTT\n\n${SAID.map(([n, t], i) => `${i + 1}\n00:0${i % 10}:01.000 --> 00:0${i % 10}:04.000\n${n}: ${t}`).join('\n\n')}`,
  teams: SAID.map(([n, t], i) => `${n}   0:${10 + i}\n${t}`).join('\n\n'),
  meet: `Interview - Transcript\n00:00:00\n\n${SAID.map(([n, t]) => `${n}: ${t}`).join('\n')}\n00:05:00`,
  stamped: SAID.map(([n, t], i) => `[00:0${i % 10}:12] ${n}: ${t}`).join('\n'),
};

for (const [name, text] of Object.entries(FORMATS)) {
  test(`transcript import: ${name}`, () => {
    const { speakers, lines } = parseTranscript(text);
    assert.deepEqual(speakers.map((s) => s.name), ['Asha Rao', 'Ravi K']);
    assert.equal(guessCandidate(speakers, []), 'Ravi K');
    const { list, dropped } = exchanges(lines, 'Ravi K');
    assert.equal(list.length, 3);
    assert.equal(dropped.personal, 1);
    assert.match(list[0].answer, /safe to play outside.*scores every hour/);
    assert.match(list[1].answer, /About a week/); // the request to explain is not an answer
    assert.match(list[2].answer, /The reason is: async/);
  });
}

test('a transcript fills live judgements and queues the rest for one judging step', () => {
  let rec = click(fresh(), 'correct'); // the opener, judged live without notes
  const { rec: next, summary } = importTranscript(rec, FORMATS.plain, { hints: ['Sample: Ravi'] });
  assert.deepEqual([summary.candidate, summary.filled, summary.added, summary.personal], ['Ravi K', 1, 2, 1]);
  assert.match(next.turns[0].answer, /safe to play outside/);
  assert.equal(next.turns[0].verdict, 'correct');
  assert.deepEqual(next.pending.map((p) => Boolean(p.itemId)), [true, false]); // one suggested question, one of their own
  assert.equal(importTranscript(next, FORMATS.plain, {}).rec.pending.length, 2); // importing again does not double it
  rec = next;
  for (const g of waitingGuide(rec)) rec = judgeWaiting(rec, g.id, { source: 'rovo', verdict: 'partial', level: 1, matchesCode: 'yes', confidence: 4, reason: 'ok' });
  assert.equal(rec.turns.length, 3);
  assert.equal(report(rec).waiting, 0);
  assert.throws(() => judgeWaiting(rec, 'p1', { source: 'rovo', verdict: 'correct', level: 2 }), /already judged/);
  assert.equal(importTranscript(fresh(), FORMATS.plain, { candidate: 'Asha Rao' }).summary.candidate, 'Asha Rao');
  assert.throws(() => importTranscript(fresh(), 'just some text\nwithout names', {}), /speakers/);
});

test('notes can wait for a judgement, also after the interview ends', () => {
  let rec = fresh();
  rec = keep(rec, { questionId: suggest(rec).id, answer: 'plans outdoor time, evaluate came first' });
  rec = keep(rec, { questionId: suggest(rec).id, answer: 'a week in another folder' });
  assert.equal(new Set(rec.pending.map((p) => p.id)).size, 2);
  assert.notEqual(suggest(rec).id, rec.pending[0].itemId);
  rec = judgeWaiting(end(rec, 1), 'p1', { source: 'interviewer', verdict: 'correct' });
  assert.equal(rec.turns.length, 1);
  assert.equal(dropWaiting(rec, 'p2').pending.length, 0);
});

test('both PDFs are created, also with long, foreign and unusual text', async () => {
  let rec = click(fresh(), 'correct', 'It plans outdoor time \u2192 evaluate scores each hour. \u0928\u092e\u0938\u094d\u0924\u0947');
  rec = click(rec, 'vague', `${'very long answer '.repeat(400)}https://example.com/${'x'.repeat(300)}`);
  rec = importTranscript(click(rec, 'no_answer'), FORMATS.plain, {}).rec;
  const issue = { key: 'HIRE-9', name: 'Sample candidate: Full-stack Engineer' };
  const files = { transcript: await transcriptPdf(issue, rec, 1.8e12), report: await reportPdf(issue, rec, report(rec), 1.8e12) };
  for (const [name, bytes] of Object.entries(files)) {
    assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-');
    if (process.env.PDF_DIR) fs.writeFileSync(`${process.env.PDF_DIR}/${name}.pdf`, bytes);
  }
  await transcriptPdf(issue, fresh(), 1.8e12); // nothing asked yet
});

test('Rovo findings are stored beside an answer, and only a person rates it', () => {
  const [one, two] = parseChecks('p1 | matches: names evaluate | conflicts: none | missing: what it returns | follow-up: What does evaluate return?\np2 | matches: none | conflicts: says Redis | missing: none | follow-up: none');
  assert.deepEqual(one, { id: 'p1', check: { matches: 'names evaluate', conflicts: '', missing: 'what it returns', followUp: 'What does evaluate return?' } });
  assert.equal(two.check.conflicts, 'says Redis');
  assert.deepEqual(parseChecks('p1 | correct | level 4'), []); // a rating has nowhere to go
  let rec = keep(fresh(), { questionId: suggest(fresh()).id, answer: 'it plans outdoor time' });
  rec = addCheck(rec, 'p1', one.check);
  assert.equal(rec.turns.length, 0);
  assert.equal(report(rec).questions, 0);
  rec = judgeWaiting(rec, 'p1', { source: 'interviewer', verdict: 'vague' });
  assert.deepEqual([rec.turns[0].source, rec.turns[0].verdict, rec.turns[0].check.missing], ['interviewer', 'vague', 'what it returns']);
  assert.equal(suggest(rec).question, 'What does evaluate return?'); // Rovo's follow-up is used
  assert.throws(() => addCheck(rec, 'p1', one.check), /already judged/);
  const missed = addCheck(keep(fresh(), { questionId: suggest(fresh()).id, answer: 'It stores every score in Redis.' }), 'p1', one.check);
  assert.match(missed.pending[0].check.conflicts, /mentions Redis, but no code in Planner uses it/); // Rovo said none
  const seen = JSON.stringify([waitingGuide(keep(fresh(), { questionId: suggest(fresh()).id, answer: 'x y z' })), questionGuide(fresh(), suggest(fresh()))]);
  assert.doesNotMatch(seen, /"(levels|aimedAtLevel|verdict|level|advice)"/);
});

test('openly correcting the resume is a good answer, but no proof of ownership', () => {
  let rec = click(fresh(), 'correct');
  rec = keep(rec, { questionId: suggest(rec).id, answer: 'Honestly it was a one day hackathon. Two months is wrong, I should fix the resume.' });
  rec = judgeWaiting(rec, 'p1', { source: 'rovo', verdict: 'correct', level: 2, matchesCode: 'yes', confidence: 5, reason: 'admits it' });
  assert.deepEqual([rec.turns[1].verdict, rec.turns[1].credited], ['correct', 1]);
  assert.notEqual(suggest(rec).kind, 'follow_up');
});
