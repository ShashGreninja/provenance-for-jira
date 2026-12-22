// Development check: node scripts/try-repo.js <repository url> <git handle>
import { fetchRepository } from '../src/core/git.js';
import { analyzeProject, requirements } from '../src/core/analyze.js';
import { buildBacklog } from '../src/core/interview.js';

const [url, handle = ''] = process.argv.slice(2);
const started = Date.now();
const repo = await fetchRepository(url);
const read = Date.now() - started;
const reqs = requirements('Requirements:\n- Strong TypeScript or Rust skills\n- Experience with cloud services\nNice to have:\n- Docker');
const a = analyzeProject(repo, { handles: [handle], claims: ['Built the whole project from scratch', 'Uses React and Docker'], reqs });
const { defs, othersOnly, ...p } = a.project;
console.log(JSON.stringify({ readMs: read, totalMs: Date.now() - started, memoryMB: Math.round(process.memoryUsage().rss / 1048576), files: Object.keys(repo.files).length, facts: p.facts, tech: p.tech, scores: p.scores, flags: p.flags.map((f) => f.text), claims: p.claims.map((c) => `${c.status}: ${c.why}`) }, null, 1));
const items = buildBacklog([a], reqs);
items.forEach((i) => console.log(`${i.id} ${i.area}/${i.level} ${i.question}`));
console.log('stored bytes', JSON.stringify({ p: a.project, items }).length);
