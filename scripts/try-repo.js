// Development check: node scripts/try-repo.js <repository url> <git name> [resume line ...]
// Prints the interview a strong candidate and a candidate who knows nothing would get.
import { fetchRepository } from '../src/core/git.js';
import { analyzeProject, requirements } from '../src/core/analyze.js';
import { buildBacklog } from '../src/core/questions.js';
import { record, report, suggest } from '../src/core/interview.js';

const [url, handle = '', ...claims] = process.argv.slice(2);
const started = Date.now();
const repo = await fetchRepository(url);
const reqs = requirements('Requirements:\n- Strong TypeScript and React skills\n- Experience designing relational databases\n- Ability to debug problems in a codebase you did not write alone\nNice to have:\n- Experience with Next.js\n- Experience with Docker');
const a = analyzeProject(repo, { handles: [handle], claims, reqs });
const { defs, othersOnly, ...p } = a.project;
console.log(`${Date.now() - started} ms, ${Math.round(process.memoryUsage().rss / 1048576)} MB, ${p.facts.candidateCommits}/${p.facts.commits} commits, tech: ${p.tech.join(', ')}`);
p.claims.forEach((c) => console.log(`${c.status}: ${c.claim}`));
const items = buildBacklog([a], reqs);
for (const [who, verdict] of [['STRONG', 'correct'], ['KNOWS NOTHING', 'no_answer']]) {
  let rec = { projects: [a.project], reqs, items, turns: [] };
  console.log(`\n== ${who}`);
  for (let q = suggest(rec); q.question; q = suggest(rec)) {
    console.log(`${rec.turns.length + 1}. [${q.area}] ${q.question}\n     simpler: ${q.simple}${q.advice ? `\n     advice: ${q.advice}` : ''}`);
    rec = record(rec, { questionId: q.id, answer: '', proposal: { source: 'interviewer', verdict } });
  }
  const r = report(rec);
  console.log(`-> ${r.label}: ${r.projects[0].why}`);
}
console.log('stored bytes', JSON.stringify({ p: a.project, items }).length);
