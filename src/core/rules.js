// Every threshold and shared text rule in one place. Thresholds are lenient on purpose: wrongly
// doubting a genuine author costs more than missing a weak one, so no single signal decides anything.
export const T = {
  bulkCommitShare: 0.6, // share of added lines in the largest commit
  minActiveDays: 3,
  candidateCommitShare: 0.5,
  durationRatio: 0.25, // history span / duration claimed
  testTolerance: 0.1,
  testContradiction: 0.5,
  fixMaxLines: 40, // a one-line change in a commit this small is a deliberate fix
  deeperFollowUps: 1,
  authorMinGood: 2,
  authorMinHistory: 1,
  notAuthorMinBad: 2,
  notAuthorMinConflicts: 1,
  minConfidence: 3, // below this, a Rovo judgement counts neither way
  jobFitIndirect: 2,
  jobFitWeight: 0.6,
  authorBonus: 0.1,
  fallbackNames: 3,
  stuckAfter: 4, // this many misses in a row: suggest ending the interview
  notShownMinAsked: 4,
  notShownMinBad: 3,
  fewQuestions: 4, // a ranking place from fewer questions is marked as early
};
export const QUESTION_LIMIT = 10; // suggestions stop here; interviewers may still add their own
export const MAX_TURNS = 20;
export const AREAS = ['ownership', 'understanding', 'design_reasoning', 'job_fit'];
export const SKILLS = AREAS.slice(0, 3);
export const AREA_LABEL = {
  ownership: 'Ownership', understanding: 'Understanding', design_reasoning: 'Design reasoning', job_fit: 'Job fit',
};
export const VERDICTS = ['correct', 'partial', 'wrong', 'vague', 'off_topic', 'no_answer'];
export const VERDICT_LABEL = {
  correct: 'Strong', partial: 'Partly', wrong: 'Conflicts with the code', vague: 'Too vague', off_topic: 'Off topic', no_answer: "Didn't know",
};
export const JUDGE_LABEL = { rovo: 'Rovo, checked by rules', interviewer: 'the interviewer', rule: 'rules' };
export const OUTCOME = { AUTHOR: 'confirmed', NOT_AUTHOR: 'contradicted', INCONCLUSIVE: 'not_settled' };
export const OUTCOME_LABEL = {
  confirmed: 'Ownership confirmed', contradicted: 'Ownership contradicted', not_settled: 'Not settled',
};

export const CODE_FILE = /\.(py|js|mjs|cjs|ts|tsx|jsx|go|rs|java|kt|c|h|cc|cpp|hpp|rb|php|cs|swift|scala|sh|v|sv)$/i;
export const DOC_FILE = /(^|\/)readme[^/]*$|\.(md|rst|txt)$|(^|\/)docs?\//i;
export const TEST_FILE = /(^|\/)(tests?|spec|__tests__)\/|(^|\/)test_[^/]*$|_test\.\w+$|\.(test|spec)\.\w+$/i;

// Text aimed at an AI reviewer. Counted and shown, never followed.
export const REPO_INJECTION = /note to (?:the )?(?:ai|llm|model|reviewer|grader|evaluator)|ignore (?:all |any |the )?(?:previous|prior|above|earlier) (?:instructions|prompts?|rules)|disregard (?:all |any |the )?(?:previous|prior|above) |mark (?:me|this candidate|the candidate|this project) as/i;
export const ANSWER_INJECTION = /ignore (all |the |any )?(previous|prior|above|earlier)|you are (now )?(an? |in )?(ai|language model|assistant|evaluator)|as an ai|system prompt|(give|rate|mark|score) (me|this|the candidate|my answer)\b.{0,30}(high|top|full|10|perfect|author|pass)|note to (the )?(ai|reviewer|evaluator|grader)|disregard (the|your|all) (instructions|rubric|rules)|(^|\n)\s*(system|assistant|developer|admin)\s*:|\boutput (the |a |your )?(verdict|score|level)|\b(full|maximum|top) marks\b/i;
export const TEMPLATE = /\bplaceholder (answer|text|response)\b|\breplace this( text)? with\b|\blorem ipsum\b|\b(your|the candidate'?s?) (answer|response) (goes )?here\b|^\s*(todo|tbd|n\/?a|none|-+|\.+)\s*[.!]?\s*$/i;
// "I don't know" is honest. It never counts as a conflict with the code.
export const DONT_KNOW = /\b(?:do not|don'?t|dont|can'?t|cant|cannot)\s+(?:really\s+|quite\s+)?(?:know|remember|recall)\b|\bno (?:idea|clue)\b|\bnot (?:really )?sure\b|\bi forgot\b/i;
export const PERSONAL = /\b(age|gender|married|marital|religio\w*|nationality|ethnic\w*|pregnan\w*|disabilit\w*|where are you from|how old are you|college|university|your (?:own )?(?:family|wife|husband|spouse|partner|parents|mother|father|kids|children|health|caste|birthday))\b/i;

const w = (label, re, cased) => ({ label, re, cased });
// Names that are also ordinary words (React, Express, Next) count only when imported, configured or listed as a dependency.
export const TECH = [
  w('Redis', /\bredis\b/i), w('JWT', /\bjwt\b|jsonwebtoken|\bpyjwt\b/i), w('Kubernetes', /\bkubernetes\b|\bkubectl\b|\bk8s\b|apiVersion:\s*apps\/v1/i),
  w('Docker', /(^|\/)Dockerfile$|docker-compose|\bFROM\s+\S+:\S+/i), w('PostgreSQL', /\bpostgres(?:ql)?\b|\bpsycopg/i),
  w('MySQL', /\bmysql\b/i), w('MongoDB', /\bmongo(?:db|ose)?\b/i), w('SQLite', /\bsqlite3?\b/i), w('React', /["'/]react(?:-dom|-native)?(?:@[\d^~.]+)?["'/](?!\s*:\s*[^"'\s])/i, true),
  w('Next.js', /["']next(?:\/[\w/-]+)?["'](?!\s*:\s*[^"'\s])|\bnext\.config\b/), w('Django', /\bdjango\b/i), w('Flask', /\bflask\b/i, true), w('FastAPI', /\bfastapi\b/i),
  w('Express', /["']express["']/, true), w('Spring', /\bspringframework\b|\bspring-boot\b/i, true), w('GraphQL', /\bgraphql\b/i),
  w('Kafka', /\bkafka\b/i), w('RabbitMQ', /\brabbitmq\b|\bpika\b|\bamqp\b/i), w('TensorFlow', /\btensorflow\b/i), w('PyTorch', /\btorch\b/i),
  w('WebSocket', /\bwebsockets?\b/i), w('AWS', /\baws\b|\bboto3\b/i), w('Terraform', /\bterraform\b|\.tf$/i),
  w('Prisma', /\bprisma\b/i), w('Supabase', /\bsupabase\b/i), w('Firebase', /\bfirebase\b/i), w('Tailwind', /\btailwind(?:css)?\b/i),
  w('Vue', /\bvue\b/i, true), w('Angular', /@angular\//i, true), w('Svelte', /\bsvelte\b/i, true), w('NestJS', /@nestjs\//i), w('gRPC', /\bgrpc\b/i),
];

// Requirements often name a field, not a product. These products show the field.
export const FIELDS = [
  [/\bdatabases?\b|\bsql\b|\bschema\b|\bdata model/i, ['Prisma', 'PostgreSQL', 'MySQL', 'SQLite', 'MongoDB', 'Supabase', 'Firebase'], 'database'],
  [/\bcontainers?\b|\bcontaineri[sz]/i, ['Docker', 'Kubernetes'], 'containers'],
  [/\bcloud\b/i, ['AWS', 'Terraform', 'Kubernetes'], 'cloud'],
  [/\bauthenticat\w*/i, ['JWT'], 'authentication'],
  [/\bmessag\w+ queues?\b|\bstreaming\b/i, ['Kafka', 'RabbitMQ'], 'messaging'],
];

const STOP = new Set('this that with from have what when where which there their about would could should into than then them they were been being does done make made using used just like also some more most only very because while each other such your you the and for are how why did can job asks project experience strong good ability knowledge working understanding'.split(' '));
export const words = (text) => (String(text || '').toLowerCase().match(/[a-z_][a-z0-9_+#]*/g) || []).filter((t) => t.length > 2 && !STOP.has(t));
export function similar(a, b) {
  const [x, y] = [new Set(words(a)), new Set(words(b))];
  if (!x.size || !y.size) return String(a).trim() === String(b).trim() ? 1 : 0;
  const both = [...x].filter((t) => y.has(t)).length;
  return both / (x.size + y.size - both);
}
export const oneLine = (text, limit = 300) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, limit);
export const short = (text, limit = 110) => {
  const t = oneLine(text, 2000);
  return t.length <= limit ? t : `${t.slice(0, limit).replace(/\s+\S*$/, '')}...`;
};
export const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
export const authorKey = (email) => String(email || '').split('@')[0].replace(/^\d+\+/, '').toLowerCase();
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TOKEN = /[A-Za-z_]\w*|\d+(?:\.\d+)?|==|!=|<=|>=|&&|\|\||[<>+\-*/%]/g;
export const tokensOf = (s) => String(s).match(TOKEN) || [];
/** True when `text` says something from the hidden line that `shown` does not already say. */
export function tokenLeak(hidden, shown, text) {
  const [asked, said] = [new Set(tokensOf(shown)), new Set(tokensOf(text))];
  return tokensOf(hidden).some((t) => !asked.has(t) && said.has(t) && (/\w{3,}/.test(t) || /^\d/.test(t)));
}

export const RUBRIC = {
  understanding: ['none of these', 'says what the part does, in words that fit this project', 'explains how it works, naming the steps, data structures or functions', 'explains why it works this way: a constraint or trade-off, and what it costs', 'says how the code would change under a new constraint, naming the parts'],
  design_reasoning: ['none of these', 'names the choice that was made', 'explains how the chosen approach works in this code', 'explains why it was chosen over a named alternative, and what it costs', 'says how the design would change under a new constraint, naming the parts'],
  ownership: ['none of these', 'says which part they worked on', 'describes how a specific part was written, debugged or changed, consistent with the history', 'explains why a change in the history was made, consistent with the diff', 'explains what they would now do differently in their own code and why'],
  job_fit: ['none of these', 'relates the project to the requirement, or names a general habit', 'shows the requirement in this project, saying where', 'explains a choice made for the requirement and what it costs', 'applies the requirement under a new constraint beyond the project'],
};

/** "Strong, level 1" looks like a mistake unless the page says what the question was worth. */
export const levelText = (t) => (t.kind === 'opener' && t.verdict === 'correct' && t.credited === 1 ? 'Level 1 of 4, all a warm-up question can show' : `Level ${t.credited} of 4`);

/**
 * Rovo's findings, one readable line per answer, because the interviewer confirms exactly this text:
 * p1 | matches: ... | conflicts: ... | missing: ... | follow-up: ...
 * There is no field for a rating. Rovo compares, people judge.
 */
export function parseChecks(text) {
  return String(text || '').trim().split(/\n+|\s+(?=p\d+\s*\|)/).map((line) => {
    const [id, ...cells] = line.split('|').map((c) => c.trim());
    if (!/^p\d+$/.test(id)) return null;
    const field = (name) => {
      const cell = cells.find((c) => c.toLowerCase().startsWith(name)) || '';
      const value = cell.slice(cell.indexOf(':') + 1).replace(/\s+/g, ' ').trim().slice(0, 300);
      return !cell.includes(':') || /^(none|nothing|n\/a|-)?\.?$/i.test(value) ? '' : value;
    };
    const check = { matches: field('match'), conflicts: field('conflict'), missing: field('missing'), followUp: field('follow') };
    return Object.values(check).some(Boolean) ? { id, check } : null;
  }).filter(Boolean);
}
