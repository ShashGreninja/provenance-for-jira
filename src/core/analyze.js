// Checks one repository against what the candidate claims. Rule-based: the same input gives the same result.
import {
  T, TECH, FIELDS, CODE_FILE, DOC_FILE, TEST_FILE, REPO_INJECTION, authorKey, count, escapeRe, short, tokensOf, words,
} from './rules.js';

const DEF = /^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:lic)?\s+)?(?:static\s+)?(?:async\s+)?(?:def|function|class|func|fn|module)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w{2,})|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_]\w{2,})\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>)/;
const defOf = (line) => { const m = DEF.exec(line); return m && (m[1] || m[2]); };
const COMMENT = /^\s*(#|\/\/|\/\*|\*|--|<!--)/;
const DULL = /^\s*("""|'''|["'`])|version/i;

const commitUrl = (r, sha) => `${r.web}/${r.host === 'bitbucket.org' ? 'commits' : 'commit'}/${sha}`;
const codeUrl = (r, file, a, b) => {
  const p = file.split('/').map(encodeURIComponent).join('/');
  return r.host === 'bitbucket.org' ? `${r.web}/src/${r.head}/${p}#lines-${a}:${b}` : `${r.web}/blob/${r.head}/${p}#L${a}-L${b}`;
};
export const commitEv = (r, c) => ({ type: 'commit', label: `${c.sha.slice(0, 7)} ${short(c.subject, 70)}`, url: commitUrl(r, c.sha) });
export const codeEv = (r, file, a, b = a) => ({ type: 'code', label: `${file} L${a}${b > a ? `-${b}` : ''}`, url: codeUrl(r, file, a, b) });

/** Requirements from a job description: bullets, with "nice to have" headings lowering the priority. */
export function requirements(text) {
  const lines = String(text || '').split('\n');
  const NICE = /nice|good to have|bonus|preferred|optional|desirable/i;
  const REQ = /requirement|qualification|what you|skills|must|nice to have|good to have|you have|preferred/i;
  const BULLET = /^\s*(?:[-*\u2022]|\d+[.)])\s+(\S.*)$/;
  const heading = (l) => {
    const t = l.trim();
    if (!t || BULLET.test(l)) return null;
    return /^#+\s/.test(t) || (/:$/.test(t) && t.length < 80) || (t.length < 50 && REQ.test(t)) ? t : null;
  };
  const collect = (all) => {
    const out = [];
    let inside = all;
    let priority = 'must';
    for (const l of lines) {
      const h = heading(l);
      if (h) {
        if (!all) inside = REQ.test(h);
        priority = NICE.test(h) ? 'nice' : 'must';
      } else if (inside) {
        const b = BULLET.exec(l);
        if (b) out.push({ text: short(b[1], 240), priority });
      }
    }
    return out;
  };
  const found = collect(false);
  return (found.length ? found : collect(true)).slice(0, 12);
}

function historyFacts(repo, handles) {
  const real = repo.commits.filter((c) => !c.merge);
  const total = real.reduce((n, c) => n + c.added, 0) || 1;
  const largest = real.reduce((a, c) => (!a || c.added > a.added ? c : a), null);
  // One person often commits under several e-mails. Commits that share an e-mail or a name count as one person.
  const person = new Map();
  let people = 0;
  real.forEach((c) => {
    const keys = [`e:${authorKey(c.email)}`, `n:${c.name.trim().toLowerCase()}`];
    const known = [...new Set(keys.map((k) => person.get(k)).filter((v) => v !== undefined))];
    const id = known.length ? known[0] : (people += 1);
    if (known.length > 1) person.forEach((v, k) => { if (known.includes(v)) person.set(k, id); });
    keys.forEach((k) => person.set(k, id));
  });
  const who = (c) => person.get(`e:${authorKey(c.email)}`);
  // A handle may be an e-mail, its local part, or the name used in the commits.
  const named = new Set(real.filter((c) => handles.some((h) => h === authorKey(c.email) || h === c.email.toLowerCase() || h === c.name.trim().toLowerCase())).map(who));
  const isMine = (c) => named.has(who(c));
  const mine = real.filter(isMine);
  const times = real.map((c) => c.timestamp);
  return {
    real, isMine, mine, largest,
    first: real[0], last: real[real.length - 1],
    facts: {
      commits: real.length, activeDays: new Set(real.map((c) => c.date)).size,
      spanDays: real.length ? Math.round((Math.max(...times) - Math.min(...times)) / 8640) / 10 : 0,
      firstDate: real.length ? real[0].date : null, lastDate: real.length ? real[real.length - 1].date : null,
      largestShare: largest ? Math.round((largest.added / total) * 100) / 100 : 0,
      contributors: new Set(real.map(who)).size, handleKnown: handles.length > 0, handleMatched: mine.length > 0,
      candidateCommits: mine.length, truncated: repo.truncated,
    },
  };
}

function historyFlags(repo, h) {
  const { facts: f } = h;
  const flags = [];
  if (!f.commits) return flags;
  if (!f.truncated && f.largestShare > T.bulkCommitShare) {
    flags.push({ kind: 'bulk_commit', text: `${Math.round(f.largestShare * 100)}% of all added lines arrived in one commit.`, evidence: [commitEv(repo, h.largest)] });
  }
  if (!f.truncated && f.activeDays < T.minActiveDays) {
    flags.push({ kind: 'short_history', text: `Commits exist on only ${count(f.activeDays, 'day')}, ${f.firstDate === f.lastDate ? f.firstDate : `${f.firstDate} to ${f.lastDate}`}.`, evidence: [commitEv(repo, h.first), commitEv(repo, h.last)] });
  }
  if (f.handleKnown && f.handleMatched && f.candidateCommits / f.commits < T.candidateCommitShare) {
    const others = h.real.filter((c) => !h.isMine(c));
    flags.push({ kind: 'other_authors', text: `${f.candidateCommits} of ${f.commits} commits are by the candidate. Merges are not counted.`, evidence: others.slice(-2).map((c) => commitEv(repo, c)) });
  }
  if (f.handleKnown && !f.handleMatched) {
    // Usually a different git e-mail, so this is a note for the interviewer and never a doubt.
    flags.push({ kind: 'handle_unmatched', text: 'No commit matches the git name or e-mail given. The candidate may commit under another one.', evidence: [commitEv(repo, h.last)] });
  }
  return flags;
}

function injectionFlags(repo) {
  const hits = [];
  for (const [file, lines] of Object.entries(repo.files)) {
    const n = lines.findIndex((l) => REPO_INJECTION.test(l));
    if (n >= 0) hits.push(codeEv(repo, file, n + 1));
    if (hits.length >= 5) break;
  }
  return hits.length ? [{ kind: 'injection', text: 'The repository contains text addressed to an AI reviewer. It is ignored for judging.', evidence: hits }] : [];
}

// The strongest proof first: a dependency list, then code, then other files. An ignore list proves nothing.
const MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|Cargo\.toml|go\.mod|pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json)$/;
const NO_PROOF = /(^|\/)\.[\w-]*ignore$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/;
const strength = (file) => (MANIFEST.test(file) ? 0 : CODE_FILE.test(file) ? 1 : 2);
/** The file using a technology that the candidate worked on most, so the question points at real work. */
function busiest(repo, re, touched) {
  const uses = Object.entries(repo.files).filter(([f]) => CODE_FILE.test(f) && !TEST_FILE.test(f) && !LIBRARY_FILE.test(f))
    .map(([file, lines]) => ({ file, line: lines.findIndex((l) => re.test(l)) + 1, size: lines.length })).filter((u) => u.line);
  return uses.sort((a, b) => (touched.get(b.file) || 0) - (touched.get(a.file) || 0) || b.size - a.size)[0] || null;
}
function searchCode(repo, re) {
  const files = Object.entries(repo.files).filter(([f]) => MANIFEST.test(f) || (!DOC_FILE.test(f) && !NO_PROOF.test(f)));
  for (const [file, lines] of files.sort(([a], [b]) => strength(a) - strength(b))) {
    if (re.test(file)) return { file, line: 1 };
    const n = lines.findIndex((l) => re.test(l));
    if (n >= 0) return { file, line: n + 1 };
  }
  return null;
}

const SOLO = /\b(?:from scratch|single-handedly|on my own|by myself|solo|the (?:complete|entire|whole)\b|all of the)\b/i;
const DURATION = /\bover (?:the course of )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|several)\s+(day|week|month|year)s?\b/i;
const NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, 'a few': 3, several: 3 };
const DAYS = { day: 1, week: 7, month: 30, year: 365 };
const TESTS = /\b(\d{1,5})\s+(?:[\w-]+\s+){0,3}?tests?\b/i;
const TEST_DEF = /^\s*(?:async\s+)?def test_|^\s*(?:it|test)\s*\(|^\s*func Test|#\[test\]|@Test\b/;

function checkClaim(text, repo, h) {
  const { facts: f } = h;
  const ends = f.commits ? [commitEv(repo, h.first), commitEv(repo, h.last)] : [];
  let m = TESTS.exec(text);
  if (m) {
    const claimed = Number(m[1]);
    const where = [];
    let counted = 0;
    for (const [file, lines] of Object.entries(repo.files)) {
      const n = lines.filter((l) => TEST_DEF.test(l)).length;
      if (n) { counted += n; where.push(codeEv(repo, file, 1)); }
    }
    if (Math.abs(counted - claimed) <= Math.max(1, Math.round(claimed * T.testTolerance))) return ['verified', `${claimed} tests claimed, ${counted} found in the code.`, where.slice(0, 2)];
    if (counted < claimed * T.testContradiction) return ['contradicted', `${claimed} tests claimed, only ${counted} found in the code.`, where.length ? where.slice(0, 2) : ends.slice(-1), { kind: 'tests' }];
    return ['unclear', `${claimed} tests claimed, ${counted} found. Counting can miss some, so ask.`, where.slice(0, 2)];
  }
  if (SOLO.test(text) && f.handleMatched && f.candidateCommits / f.commits < T.candidateCommitShare) {
    return ['contradicted', `The claim says it was built alone, but ${f.commits - f.candidateCommits} of ${f.commits} commits are by other accounts.`, h.real.filter((c) => !h.isMine(c)).slice(-2).map((c) => commitEv(repo, c)), { kind: 'solo' }];
  }
  m = DURATION.exec(text);
  if (m && f.commits && !f.truncated) {
    const days = (Number(m[1]) || NUM[m[1].toLowerCase()] || 1) * DAYS[m[2].toLowerCase()];
    return f.spanDays / days < T.durationRatio
      ? ['contradicted', `About ${days} days of work claimed, but the history spans ${f.spanDays < 1 ? 'less than a day' : count(f.spanDays, 'day')}.`, ends, { kind: 'duration' }]
      : ['verified', `The history spans ${f.spanDays} days, which fits the claim.`, ends];
  }
  const named = TECH.filter((t) => new RegExp(`(^|[^\\w])${escapeRe(t.label)}($|[^\\w])`, t.cased ? '' : 'i').test(text));
  if (named.length) {
    const hits = named.map((t) => [t.label, searchCode(repo, t.re)]);
    const missing = hits.filter(([, hit]) => !hit).map(([l]) => l);
    if (missing.length) return ['contradicted', `No file outside the documentation uses ${missing.join(', ')}.`, ends.slice(-1), { kind: 'tech', missing }];
    return ['verified', `${named.map((t) => t.label).join(', ')} found in the code. Ask about the candidate's own part.`, hits.slice(0, 3).map(([, hit]) => codeEv(repo, hit.file, hit.line))];
  }
  return ['unclear', 'The repository alone cannot settle this. Ask about it.', []];
}

/** True when what the change removed can still be read near the same name in the final file. */
function visibleInFinal(lines, before, after) {
  const [a, b] = [tokensOf(before), tokensOf(after)];
  const gone = a.map((t, n) => [t, n]).filter(([t]) => !b.includes(t));
  if (!gone.length) return true;
  const all = tokensOf((lines || []).join('\n'));
  return gone.every(([t, n]) => {
    const at = all.flatMap((x, k) => (x === t ? [k] : []));
    return at.length && (n === 0 || at.some((k) => all.slice(Math.max(0, k - 3), k).includes(a[n - 1])));
  });
}

const withoutText = (s) => s.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
const CHATTER = /\b(console\.|print\s*\(|log(?:ger|ging)?\.|raise\b|throw\b|getenv|process\.env|className|href=|https?:)/i;
function changeScore(before, after) {
  if (withoutText(before) === withoutText(after) || CHATTER.test(`${before} ${after}`)) return 0;
  const [a, b] = [tokensOf(before), tokensOf(after)];
  const diff = [...b.filter((t) => !a.includes(t)), ...a.filter((t) => !b.includes(t))];
  if (!diff.length || diff.length > 8 || a.every((t) => b.includes(t))) return 0;
  return 1 + (diff.some((t) => /^\d/.test(t)) ? 2 : 0) + (diff.some((t) => /^(==|!=|<=|>=|<|>|&&|\|\||\+|-)$/.test(t)) ? 2 : 0);
}

/** What the history shows that the final code no longer does: removed functions and one-line fixes. */
const PLAIN = /^(home|main|page|index|handler|default|component|helper|patch|delete|dashboard|test\w*|example\w*)$/i; // names every project has
export function historyMoments(repo, h, enclosing) {
  const mine = (c) => !h.facts.handleMatched || h.isMine(c);
  const final = new Set();
  for (const [file, lines] of Object.entries(repo.files)) if (CODE_FILE.test(file)) lines.forEach((l) => { const d = defOf(l); if (d) final.add(d.toLowerCase()); });
  const defined = new Map();
  const removed = new Map();
  const changed = [];
  const seen = new Set();
  for (const c of h.real) {
    const small = c.added + c.deleted <= T.fixMaxLines;
    for (const [file, hunks] of Object.entries(c.files)) {
      if (!CODE_FILE.test(file)) continue;
      const existed = seen.has(file);
      seen.add(file);
      for (const hunk of hunks) {
        for (const l of hunk.removed) {
          const d = defOf(l);
          if (d && d.length > 4 && !PLAIN.test(d) && !LOOKS.test(d) && defined.has(d) && !final.has(d.toLowerCase()) && !hunk.added.some(defOf)) removed.set(d, { c, file });
        }
        for (const l of hunk.added) {
          const d = defOf(l);
          if (d) { if (!defined.has(d)) defined.set(d, c); removed.delete(d); }
        }
        if (!existed || !small || !mine(c) || TEST_FILE.test(file) || hunk.removed.length !== 1 || hunk.added.length !== 1) continue;
        const [before, after] = [hunk.removed[0].trim(), hunk.added[0].trim()];
        if ([before, after].some((l) => l.length < 8 || l.length > 140 || COMMENT.test(l) || /^<|className=|^import\b|^from\b/.test(l)) || DULL.test(`${before} ${after}`)) continue;
        const score = tokensOf(after).length >= 3 ? changeScore(before, after) : 0;
        if (score && !visibleInFinal(repo.files[file], before, after)) {
          const line = (repo.files[file] || []).findIndex((l) => l.trim() === after) + 1;
          const fn = line ? enclosing(file, line) : null;
          if (fn) changed.push({ kind: 'changed', c, file, before, after, score, line, fn });
        }
      }
    }
  }
  const gone = [...removed].filter(([name, r]) => mine(r.c) && !/^test|Test$/.test(name) && !TEST_FILE.test(r.file))
    .map(([name, r]) => ({ kind: 'removed', name, ...r, addedIn: defined.get(name) }));
  changed.sort((x, y) => y.score - x.score || (y.line > 0) - (x.line > 0) || y.c.timestamp - x.c.timestamp || x.file.localeCompare(y.file));
  const second = changed.find((m) => m.c !== changed[0].c); // two questions about one commit would overlap
  return [...changed.slice(0, 1), ...(second ? [second] : []), ...gone.slice(0, 1)];
}

/** Functions that hold real decisions and that other code relies on, with a short excerpt each. */
const LIBRARY_FILE = /(^|\/)(ui|migrations|generated|scripts|vendor|public|mocks?|fixtures?)\/|(^|\/)(seed|mock|demo|fixture)[^/]*$|\.config\.|\.d\.ts$/i;
const LOOKS = /icon|logo|svg|badge|button|card|spinner|skeleton|avatar|divider|layout|footer|header|navbar|modal|tooltip|provider|label$|text$|message$|^format|^to[A-Z]|title$|class(?:name)?$/i; // display pieces: little to explain
const DECIDES = /\b(?:if|elif|for|while|match|switch|case|catch|except|await|yield)\b|\s\?\s|\.(?:map|filter|reduce|sort|find|some|every)\(|\b(?:min|max|sum|sorted)\(/;
const MARKUP = /^\s*(?:<|\/>|[)}\]]|className|d=")/;

function docOf(lines, line) {
  const clean = (t) => {
    const first = t.replace(/^\s*(?:#|\/\/+|\/\*+|\*+|"""|''')\s?/, '').replace(/(?:"""|'''|\*\/)\s*$/, '').trim().split(/(?<=[.!?])\s/)[0].replace(/[.:]$/, '');
    return first.length >= 12 && first.length <= 90 && !/["`{}<>|]/.test(first) && /^[A-Za-z]/.test(first) && !/^(todo|fixme|eslint|@|type:|noqa)/i.test(first) && !REPO_INJECTION.test(first) ? first : null;
  };
  const inside = lines.slice(line, line + 8).findIndex((l) => /^\s*(?:"""|''')/.test(l));
  if (inside >= 0) { const own = lines[line + inside]; return clean(/^\s*(?:"""|''')\s*$/.test(own) ? lines[line + inside + 1] || '' : own); }
  let top = line - 2;
  while (top >= 0 && COMMENT.test(lines[top])) top -= 1;
  const first = lines.slice(top + 1, line - 1).find((l) => l.replace(/[^A-Za-z]/g, '').length > 10);
  return first ? clean(first) : null;
}

function centralFunctions(repo, othersOnly, touched) {
  const defs = [];
  const counts = new Map();
  const calledIn = new Map();
  for (const [file, lines] of Object.entries(repo.files)) {
    if (!CODE_FILE.test(file) || TEST_FILE.test(file)) continue;
    lines.forEach((l, n) => {
      const d = defOf(l);
      if (d) defs.push({ name: d, file, line: n + 1, inner: /^\s/.test(l) && !/^\s*(async\s+)?def\s/.test(l) });
      (l.match(/<[A-Z]\w{2,}|(?<![\w.]|\bnew\s)[A-Za-z_]\w{2,}(?=\s*\()|(?<=\b(?:self|this)\.)\w{3,}(?=\s*\()/g) || []).map((t) => t.replace('<', '')).filter((t) => t !== d).forEach((t) => {
        counts.set(t, (counts.get(t) || 0) + 1);
        if (!calledIn.has(t)) calledIn.set(t, new Set());
        calledIn.get(t).add(file);
      });
    });
  }
  const dup = new Map();
  defs.forEach((d) => dup.set(d.name, (dup.get(d.name) || 0) + 1));
  const next = (d) => defs.filter((x) => x.file === d.file && x.line > d.line).reduce((m, x) => Math.min(m, x.line), Infinity);
  const found = defs.filter((d) => dup.get(d.name) === 1 && !d.inner && !othersOnly[d.file] && !LIBRARY_FILE.test(d.file) && !LOOKS.test(d.name) && !/^(main|init|setup|constructor|render|index|app|range|print|open|filter|map|list|set|get|cn)$/i.test(d.name))
    .map((d) => {
      const lines = repo.files[d.file];
      const end = Math.min(next(d) - 1, d.line + 34, lines.length);
      const body = lines.slice(d.line - 1, end);
      const elsewhere = [...(calledIn.get(d.name) || [])].find((f) => f !== d.file);
      return { ...d, end, uses: counts.get(d.name) || 0, decides: body.filter((l) => DECIDES.test(l)).length, markup: body.filter((l) => MARKUP.test(l)).length / body.length, usedIn: elsewhere || null, doc: docOf(lines, d.line) };
    })
    .filter((d) => d.end - d.line >= 5 && d.uses > 0 && d.decides >= 2 && d.markup < 0.5);
  // Work people came back to matters more than a helper written once.
  const score = (d) => (1 + Math.min(touched.get(d.file) || 0, 8) / 4) * Math.min(d.decides, 10) * (1 + Math.min(d.uses, 5) / 5) * (d.usedIn ? 1.3 : 1) * (d.doc ? 1.2 : 1);
  found.sort((a, b) => score(b) - score(a) || a.file.localeCompare(b.file) || a.line - b.line);
  // Different files first, so the interview covers more than one corner of the project.
  const spread = found.filter((d, i) => found.findIndex((x) => x.file === d.file) === i);
  return {
    names: [...new Set(defs.map((d) => d.name.toLowerCase()))].slice(0, 400),
    enclosing: (file, line) => { const d = defs.filter((x) => x.file === file && x.line <= line && !x.inner).pop(); return d ? d.name : null; },
    central: [...spread, ...found.filter((d) => !spread.includes(d))].slice(0, 3).map((d) => ({ ...d, code: repo.files[d.file].slice(d.line - 1, d.end).join('\n').slice(0, 1500) })),
  };
}

const fieldOf = (text, tech) => {
  const f = FIELDS.find(([re, list]) => re.test(text) && list.some((t) => tech.includes(t)));
  return f ? { field: f[2], label: f[1].find((t) => tech.includes(t)) } : null;
};
function requirementScores(repo, reqs, tech, central, touched) {
  const bag = new Map();
  for (const [file, lines] of Object.entries(repo.files)) {
    const seen = new Set(words(`${file.replace(/[/._-]/g, ' ')} ${lines.join(' ').slice(0, 60000)}`));
    seen.forEach((t) => bag.set(t, (bag.get(t) || 0) + 1));
  }
  const exts = { py: 'python', js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', go: 'go', rs: 'rust', java: 'java', cpp: 'c++', cc: 'c++', c: 'c', rb: 'ruby', kt: 'kotlin' };
  const langs = {};
  Object.keys(repo.files).forEach((f) => { const l = exts[f.split('.').pop()]; if (l) langs[l] = (langs[l] || 0) + 1; });
  const main = Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([l]) => l);
  const scores = reqs.map((r) => {
    const low = r.text.toLowerCase();
    const has = (term) => new RegExp(`(^|[^\\w+#])${escapeRe(term)}($|[^\\w+#])`).test(low);
    if (main[0] && has(main[0])) return 3;
    if (main.slice(1).some(has) || tech.some((t) => has(t.toLowerCase())) || fieldOf(r.text, tech)) return 2;
    const terms = [...new Set(words(r.text))];
    const hit = terms.filter((t) => (bag.get(t) || 0) >= 2).length;
    return terms.length && hit / terms.length >= 0.5 ? 1 : 0;
  });
  // Where to point when asking about a requirement: the technologies it names, and a file that uses one.
  const nice = { typescript: 'TypeScript', javascript: 'JavaScript', python: 'Python', java: 'Java', go: 'Go', rust: 'Rust', ruby: 'Ruby', kotlin: 'Kotlin', c: 'C', 'c++': 'C++' };
  const reqHits = reqs.map((r, i) => {
    if (scores[i] < 2) return null;
    const low = r.text.toLowerCase();
    const has = (term) => new RegExp(`(^|[^\\w+#])${escapeRe(term)}($|[^\\w+#])`).test(low);
    const field = fieldOf(r.text, tech);
    const techs = TECH.filter((t) => tech.includes(t.label) && (has(t.label.toLowerCase()) || (field && field.label === t.label)));
    const spoken = main.filter(has);
    const at = techs.map((t) => busiest(repo, t.re, touched)).find(Boolean);
    const own = central.find((d) => spoken.includes(exts[d.file.split('.').pop()]));
    const file = at ? at.file : (own ? own.file : null);
    return { label: [...spoken.map((l) => nice[l] || l), ...techs.map((t) => t.label)].slice(0, 2).join(' and '), field: field ? field.field : null, file, ev: file ? codeEv(repo, file, at ? at.line : own.line) : null };
  });
  return { scores, languages: main.slice(0, 4), reqHits };
}

/** The stored view of one project. Holds excerpts and links only, never the whole repository. */
export function analyzeProject(repo, { handles = [], claims = [], reqs = [] }) {
  const h = historyFacts(repo, handles.map((x) => x.trim().toLowerCase()).filter(Boolean));
  const tech = TECH.filter((t) => searchCode(repo, t.re)).map((t) => t.label);
  const othersOnly = {};
  if (h.facts.handleMatched && !repo.truncated) {
    for (const file of Object.keys(repo.files)) {
      if (!CODE_FILE.test(file) || Object.keys(othersOnly).length >= 150) continue;
      const touching = h.real.filter((c) => c.files[file]);
      if (touching.length && !touching.some(h.isMine)) othersOnly[file] = commitEv(repo, touching[touching.length - 1]);
    }
  }
  const touched = new Map();
  h.real.filter((c) => !h.facts.handleMatched || h.isMine(c)).forEach((c) => Object.keys(c.files).forEach((f) => touched.set(f, (touched.get(f) || 0) + 1)));
  const tail = (f) => f.split('/').pop();
  const finals = Object.keys(repo.files);
  [...touched].filter(([f]) => !repo.files[f]).forEach(([f, n]) => { // the folder was renamed later
    const now = finals.filter((x) => tail(x) === tail(f));
    if (now.length === 1) touched.set(now[0], (touched.get(now[0]) || 0) + n);
  });
  const { names, central, enclosing } = centralFunctions(repo, othersOnly, touched);
  const { scores, languages, reqHits } = requirementScores(repo, reqs, tech, central, touched);
  const claimRows = claims.map((text) => {
    const [status, why, evidence, more] = checkClaim(text, repo, h);
    return { claim: text, status, why, evidence, ...more };
  });
  // A commit worth talking about: the candidate's own, about code, with a message that says something.
  const codeOf = (c) => Object.keys(c.files).filter((f) => CODE_FILE.test(f) && !TEST_FILE.test(f) && !LIBRARY_FILE.test(f));
  const newNames = (c) => [...new Set(codeOf(c).flatMap((f) => c.files[f].flatMap((k) => k.added.map(defOf))).filter(Boolean))];
  const story = (c) => Math.min(newNames(c).length, 6) + Math.min(c.added, 300) / 100 - (c.subject.length < 15 ? 4 : 0) - (/^\W*(merge|wip|initial|minor|deploy|config|bump|readme|docs?|chore|style|format|lint|test|first)\b/i.test(c.subject) ? 6 : 0) - (REPO_INJECTION.test(c.subject) ? 99 : 0);
  const pick = h.real.filter((c) => (!h.facts.handleMatched || h.isMine(c)) && c !== h.largest && c !== h.first && codeOf(c).length)
    .reduce((a, c) => (!a || story(c) > story(a) ? c : a), null);
  const project = {
    name: repo.repo, url: repo.web, facts: h.facts, languages, tech, scores, reqHits, claims: claimRows,
    flags: [...historyFlags(repo, h), ...injectionFlags(repo)], defs: names, othersOnly,
    lastCommit: h.last ? commitEv(repo, h.last) : null, firstCommit: h.first ? commitEv(repo, h.first) : null,
  };
  const material = {
    moments: historyMoments(repo, h, enclosing).map((m) => ({
      kind: m.kind, sha: m.c.sha.slice(0, 7), subject: short(m.c.subject, 120), file: m.file, name: m.name, fn: m.fn, before: m.before, after: m.after,
      evidence: [commitEv(repo, m.c), ...(m.line ? [codeEv(repo, m.file, m.line)] : [])],
    })),
    central: central.map((d) => ({ name: d.name, file: d.file, code: d.code, doc: d.doc, usedIn: d.usedIn, evidence: [codeEv(repo, d.file, d.line, d.end)] })),
    commit: pick && Object.keys(pick.files).length ? {
      sha: pick.sha.slice(0, 7), subject: short(pick.subject, 120), files: codeOf(pick).slice(0, 4), names: newNames(pick).slice(0, 6), evidence: [commitEv(repo, pick)],
    } : null,
  };
  return { project, material };
}
