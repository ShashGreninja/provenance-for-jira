// Turns the repository findings into questions a person can say out loud. Each question names what it is
// about, comes with a simpler wording and one follow-up, and has a fixed place in the interview (order).
import { count, similar, short, tokenLeak } from './rules.js';

// Names such as route.ts or index.js say nothing alone, so they keep their folder.
const base = (file) => file.split('/').slice(/(^|\/)(route|index|page|main|utils?|types|app|__init__|mod)\.\w+$/.test(file) ? -2 : -1).join('/');
const said = (doc) => (doc ? ` Its comment says: "${doc}".` : '');
const plain = (t) => (t ? t.replace(/`([^`]+)`/g, '\u201c$1\u201d') : t); // Jira shows backticks as they are

// What to ask about a requirement the repository does not show. The first match is used.
const GAPS = [
  [/\bdebug\w*|\btroubleshoot\w*|\bbugs?\b/i, (p) => [`What was the hardest bug you fixed in ${p}? How did you find the cause?`, 'Tell me about one bug: what did you see, and what was causing it?']],
  [/\bdatabases?\b|\bsql\b|\bschema\b|\bdata model/i, (p) => [`If ${p} had to save data for real users, which tables would you create, and how would they connect?`, 'What would you need to store, and what would you look it up by?']],
  [/\btest(s|ing|ed)?\b/i, (p) => [`Which part of ${p} would you test first, and what would that test check?`, 'What could break most easily, and how would you catch it?']],
  [/\bteam\b|\bcollaborat\w*|\bcommunicat\w*|\bmentor\w*|\bstakeholder/i, (p) => [`Tell me about a decision in ${p} where someone disagreed with you. What did you do?`, 'Has anyone reviewed your work or asked you to change it? What happened?']],
  [/\bsecur\w*|\bauthenticat\w*/i, (p) => [`What could someone misuse in ${p}, and how would you stop them?`, 'What should a stranger not be able to do in the app?']],
  [/\bperforman\w*|\blatency\b|\bscal\w*|\boptimi[sz]\w*/i, (p) => [`What is the slowest part of ${p}, and how do you know?`, 'Where does the user wait the longest?']],
  [/\bapis?\b|\brest\b|\bbackend\b|\bmicroservices?\b/i, (p) => [`Pick one request ${p} handles. What happens from the moment it arrives until the reply goes out?`, 'Choose one button in the app. What happens after it is clicked?']],
];

const HAVE = {
  database: (p, t) => [`${p} stores its data with ${t}. Which table or model was hardest to design, and why?`, `What does ${p} save, and how are those things connected?`],
  containers: (p, t) => [`How is ${p} packaged with ${t}, and what went wrong the first time you ran it that way?`, `What does ${t} do for this project?`],
  cloud: (p, t) => [`How does ${p} get from your laptop to ${t}? What went wrong the first time?`, `Which ${t} services does it use, and for what?`],
  authentication: (p, t) => [`How does ${p} know who is signed in, from login to the next request?`, 'What happens after someone logs in?'],
};
function jobQuestion(p, r, hit, variant) {
  if (hit && HAVE[hit.field]) return HAVE[hit.field](p.name, hit.label);
  if (hit) {
    const them = hit.label.includes(' and ') ? 'them' : 'it';
    const at = hit.file ? ` in ${hit.file}` : '';
    return [
      [`The role needs ${hit.label}, and ${p.name} uses ${them}${at}. What was hardest to get right there, and how did you solve it?`, `What did you use ${hit.label} for in ${p.name}, and what went wrong at first?`],
      [`If a new teammate took over the ${hit.label} part of ${p.name}${hit.file ? `, starting at ${hit.file}` : ''}, what would you warn them about?`, `What is easy to break in the ${hit.label} part?`],
      [`Where did ${hit.label} make ${p.name} harder to build, not easier?`, `What did you dislike about using ${hit.label} here?`],
    ][Math.min(variant, 2)];
  }
  const gap = GAPS.find(([re]) => re.test(r.text));
  if (gap) return gap[1](p.name);
  const text = short(r.text, 100).replace(/\.$/, '');
  return [`The role asks for "${text}", which I could not find in ${p.name}. What is the closest thing you have done, here or elsewhere?`, 'Give me one example of something similar you have done.'];
}

function claimQuestion(p, c) {
  const says = `Your resume says "${short(c.claim)}"`;
  const f = p.facts;
  if (c.kind === 'duration') {
    const when = f.activeDays === 1 ? `all ${count(f.commits, 'commit')} in ${p.name} were made on one day, ${f.firstDate}` : `the commits in ${p.name} only run from ${f.firstDate} to ${f.lastDate}`;
    return [`${says}, but ${when}. What explains the difference?`, 'How long did you work on it, and where was the code before the first commit?', 'What could you show me from the time before the first commit?'];
  }
  if (c.kind === 'tech') return [`${says}, but I could not find ${c.missing.join(' or ')} in the repository. Where did you use it?`, `Did you use ${c.missing[0]} in this project? What for?`, `What did you set up with ${c.missing[0]}, and where is that work now?`];
  if (c.kind === 'solo') return [`${says}, but ${f.commits - f.candidateCommits} of ${f.commits} commits in ${p.name} are by other people. Which parts are yours?`, 'What did you write, and what did the others write?', 'Which file is entirely your own work, and what does it do?'];
  return [`${says}, but the repository shows something different: ${c.why} Can you explain?`, 'What did you mean by that line on your resume?', 'What could you show me that backs it up?'];
}

function bestFor(projects, i) {
  return projects.reduce((best, p) => ((p.scores[i] || 0) > (best ? best.scores[i] || 0 : -1) ? p : best), null);
}

export function buildBacklog(analyses, reqs) {
  const items = [];
  const add = (item) => {
    if (items.some((i) => i.question === item.question)) return;
    items.push({ id: `q${items.length + 1}`, evidence: [], ...item, question: plain(item.question), simple: plain(item.simple), follow: plain(item.follow), topic: plain(item.topic) });
  };
  const projects = analyses.map((a) => a.project);
  analyses.forEach(({ project: p, material: m }, n) => {
    const on = (order, item) => add({ project: p.name, order: order + 6 * n, ...item });
    const bad = p.claims.filter((c) => c.status === 'contradicted');
    on(n ? 15 : 0, {
      area: 'understanding', level: 1, kind: 'opener', topic: p.name,
      question: `In a few sentences, what does ${p.name} do, and which part did you build first?`,
      simple: `Who is ${p.name} for, and what did you work on?`,
      follow: `Which file would you open first to show me how ${p.name} works, and what is in it?`,
      reason: 'Warm-up. Listen for details that fit this project only.', evidence: [p.firstCommit].filter(Boolean),
      expect: p.firstCommit ? `The first commit was: ${p.firstCommit.label}.` : null,
    });

    // What the repository contradicts comes first: it is the strongest evidence there is.
    bad.slice(0, 3).forEach((c, k) => {
      const [question, simple, follow] = claimQuestion(p, c);
      on([10, 45, 85][k], { area: 'ownership', level: 2, kind: 'claim', topic: `"${short(c.claim, 60)}"`, question, simple, follow, evidence: c.evidence, reason: `The resume and the repository disagree. ${c.why}`, expect: `${c.why} A good answer explains the gap openly. Admitting a mistake is a good answer too.` });
    });
    for (const f of p.flags) {
      if ((f.kind === 'short_history' && bad.some((c) => c.kind === 'duration')) || (f.kind === 'other_authors' && bad.some((c) => c.kind === 'solo'))) continue; // already asked above
      const q = {
        bulk_commit: [`Most of the code in ${p.name} arrived in one commit. How did you build it before that?`, 'Where were you working on the code before you uploaded it?', 'What did the version before that commit not do yet?'],
        short_history: [`${p.name} has commits on only ${count(p.facts.activeDays, 'day')}. What existed before the first commit, and how long did the work take?`, 'How long did you spend on it in total?', 'What could you show me from before the first commit?'],
        other_authors: [`Several people committed to ${p.name}. Which part is yours, and who built the rest?`, 'What did you write, and what did the others write?', 'Which file is entirely your own work, and what does it do?'],
      }[f.kind];
      if (q) on(bad.length ? 55 : 12, { area: 'ownership', level: 2, kind: `flag:${f.kind}`, topic: 'the project history', question: q[0], simple: q[1], follow: q[2], reason: `The repository raised this: ${f.text}`, evidence: f.evidence });
    }

    m.central.slice(0, 3).forEach((d, k) => {
      const topic = `\`${d.name}\` in ${base(d.file)}`;
      const share = { code: d.code, share: true, evidence: d.evidence, link: d.name, topic };
      const used = d.usedIn ? ` It is used in ${d.usedIn}.` : '';
      if (k === 1) {
        on(80, { ...share, area: 'understanding', level: 3, kind: 'code', question: `Suppose ${topic} gave a wrong result. What would the user see go wrong in ${p.name}?`, simple: `What depends on \`${d.name}\`?`, follow: `Where is the result of \`${d.name}\` used next?`, reason: `Tests whether they know how the parts connect.${said(d.doc)}${used}` });
        return;
      }
      on(k ? 100 : 20, { ...share, area: 'understanding', level: 2, kind: 'code', question: `Let's look at ${topic}. What goes in, what comes out, and what happens in between?`, simple: `What is \`${d.name}\` for? Give me one example of when it runs.`, follow: `Take one real example. What would \`${d.name}\` return for it, and which line decides that?`, reason: `A central piece of logic in ${p.name}.${said(d.doc)}${used} Show them the code below if it helps.` });
      if (!k) on(40, { ...share, area: 'design_reasoning', level: 3, kind: 'design', question: `Think about how you wrote ${topic}. What other way could you have done this, and why did you choose this one?`, simple: `What would you change about \`${d.name}\` today?`, follow: `Name one other way to do what \`${d.name}\` does. What would be worse about it?`, reason: 'Someone who made the choice can compare it with another option.' });
    });

    m.moments.slice(0, 2).forEach((o, k) => {
      const about = tokenLeak(o.before, '', o.subject) ? '' : ` ("${short(o.subject, 80)}")`;
      if (o.kind === 'removed') {
        on([30, 90][k], {
          area: 'ownership', level: 3, kind: 'history:removed', evidence: o.evidence, topic: `\`${o.name}\``,
          question: `An earlier version of ${p.name} had \`${o.name}\` in ${o.file}, and you later removed it. What was it for, and why did you take it out?`,
          simple: 'What did you try early on that you later threw away?', follow: `What replaced \`${o.name}\`?`,
          reason: 'The final code no longer shows this, so reading the repository today does not give the answer.',
          expect: `Commit ${o.sha} ("${o.subject}") removed ${o.name} from ${o.file}. A good answer says what it did and why it was dropped.`,
          diff: `${o.sha} ${o.subject}\nremoved: ${o.name} (from ${o.file})`,
        });
      } else {
        on([30, 90][k], {
          area: 'ownership', level: 2, kind: 'history:changed', evidence: o.evidence, topic: `\`${o.fn}\``, hidden: o.before,
          question: `At some point you changed how \`${o.fn}\` works in ${base(o.file)}${about}. What did it do before, and what made you change it?`,
          simple: `Do you remember fixing something in ${base(o.file)}? What was going wrong?`,
          follow: `What problem did you notice that led you to change \`${o.fn}\`?`,
          reason: 'The final code only shows the new version. The person who changed it knows the old one.',
          expect: `The old line was \`${o.before}\` and it became \`${o.after}\` ("${o.subject}"). The exact line does not matter. A good answer knows what was different and why it changed.`,
          diff: `${o.sha} ${o.subject}\n${o.file}\n- ${o.before}\n+ ${o.after}`,
        });
      }
    });
    if (m.moments.length < 2 && m.commit) {
      const c = m.commit;
      on(m.moments.length ? 90 : 30, {
        area: 'ownership', level: 2, kind: 'history:commit', evidence: c.evidence, topic: `"${short(c.subject, 60)}"`,
        question: `One of your commits is "${short(c.subject, 90)}". What were you trying to solve, and what did you build for it?`,
        simple: `What does this part of ${p.name} do for the user?`, follow: `What did not work the first time in "${short(c.subject, 60)}"?`,
        reason: 'The person who made a change can tell the story behind it.',
        expect: `It changed ${c.files.join(', ')}${c.names.length ? ` and added ${c.names.join(', ')}` : ''}. A good answer fits these.`,
      });
    }
    on(75, {
      area: 'design_reasoning', level: 4, kind: 'adapt', topic: p.name, evidence: [p.lastCommit].filter(Boolean),
      question: `If ten times more people used ${p.name} tomorrow, what would break first, and what would you change?`,
      simple: `What is the weakest part of ${p.name} today?`, follow: 'Which file would you change first for that, and how?',
      reason: 'Tests whether they can adapt their own work.',
    });
    on(200, {
      area: 'ownership', level: 2, kind: 'rescue', topic: p.name,
      question: `Pick the part of ${p.name} you know best. What does it do, and how did you build it?`,
      simple: 'Choose anything you built and tell me about it.', follow: 'Which file is that in, and what was hardest to get right?',
      reason: 'A fair chance: they choose the topic themselves.', evidence: [],
    });
  });

  if (projects.length) {
    const asked = projects.flatMap((p) => p.claims.filter((c) => c.kind === 'tech' && c.status === 'contradicted').flatMap((c) => c.missing));
    const order = reqs.map((r, i) => ({ ...r, i })).sort((a, b) => (a.priority === 'nice') - (b.priority === 'nice') || a.i - b.i)
      .filter((r) => !asked.some((t) => r.text.toLowerCase().includes(t.toLowerCase())));
    let shown = 0;
    order.slice(0, 5).forEach((r, k) => {
      const p = bestFor(projects, r.i);
      const hit = (p.reqHits || [])[r.i] || null;
      const [question, simple] = jobQuestion(p, r, hit, shown);
      if (hit && !HAVE[hit.field]) shown += 1;
      add({
        project: p.name, order: [50, 60, 70, 95, 97][k], area: 'job_fit', level: 2, kind: 'job', req: r.i, reqCap: Math.max(2, (p.scores[r.i] || 0) + 1), topic: short(r.text, 60),
        evidence: hit && hit.ev ? [hit.ev] : [], question, simple, follow: 'Give me one concrete example. What exactly did you do?',
        reason: `The job asks for: ${short(r.text, 120)}${hit ? '' : ' The repository does not show it.'}`,
      });
    });
  }
  return items.filter((i, k) => !items.slice(0, k).some((j) => i.kind !== 'rescue' && similar(i.question, j.question) > 0.9));
}

export { bestFor };
