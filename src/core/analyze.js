// Checks one repository against what the candidate claims. Rule-based: the same input gives the same result.
import {
  T, TECH, CODE_FILE, DOC_FILE, TEST_FILE, REPO_INJECTION, authorKey, count, escapeRe, short, words,
} from './rules.js';

const DEF = /^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:lic)?\s+)?(?:static\s+)?(?:async\s+)?(?:def|function|class|func|fn|module)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w{2,})|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_]\w{2,})\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>)/;
const defOf = (line) => { const m = DEF.exec(line); return m && (m[1] || m[2]); };
const COMMENT = /^\s*(#|\/\/|\/\*|\*|--|<!--)/;
const DULL = /^\s*("""|'''|["'`])|version/i;
const TOKEN = /[A-Za-z_]\w*|\d+(?:\.\d+)?|==|!=|<=|>=|&&|\|\||[<>+\-*/%]/g;
export const tokensOf = (s) => String(s).match(TOKEN) || [];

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
    if (counted < claimed * T.testContradiction) return ['contradicted', `${claimed} tests claimed, only ${counted} found in the code.`, where.length ? where.slice(0, 2) : ends.slice(-1)];
    return ['unclear', `${claimed} tests claimed, ${counted} found. Counting can miss some, so ask.`, where.slice(0, 2)];
  }
  if (SOLO.test(text) && f.handleMatched && f.candidateCommits / f.commits < T.candidateCommitShare) {
    return ['contradicted', `The claim says it was built alone, but ${f.commits - f.candidateCommits} of ${f.commits} commits are by other accounts.`, h.real.filter((c) => !h.isMine(c)).slice(-2).map((c) => commitEv(repo, c))];
  }
  m = DURATION.exec(text);
  if (m && f.commits && !f.truncated) {
    const days = (Number(m[1]) || NUM[m[1].toLowerCase()] || 1) * DAYS[m[2].toLowerCase()];
    return f.spanDays / days < T.durationRatio
      ? ['contradicted', `About ${days} days of work claimed, but the history spans ${f.spanDays < 1 ? 'less than a day' : count(f.spanDays, 'day')}.`, ends]
      : ['verified', `The history spans ${f.spanDays} days, which fits the claim.`, ends];
  }
  const named = TECH.filter((t) => new RegExp(`(^|[^\\w])${escapeRe(t.label)}($|[^\\w])`, t.cased ? '' : 'i').test(text));
  if (named.length) {
    const hits = named.map((t) => [t.label, searchCode(repo, t.re)]);
    const missing = hits.filter(([, hit]) => !hit).map(([l]) => l);
    if (missing.length) return ['contradicted', `No file outside the documentation uses ${missing.join(', ')}.`, ends.slice(-1)];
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

function changeScore(before, after) {
  const [a, b] = [tokensOf(before), tokensOf(after)];
  const diff = [...b.filter((t) => !a.includes(t)), ...a.filter((t) => !b.includes(t))];
  if (!diff.length || diff.length > 8 || a.every((t) => b.includes(t))) return 0;
  return 1 + (diff.some((t) => /^\d/.test(t)) ? 2 : 0) + (diff.some((t) => /^(==|!=|<=|>=|<|>|&&|\|\||\+|-)$/.test(t)) ? 2 : 0);
}

/** What the history shows that the final code no longer does: removed functions and one-line fixes. */
export function historyMoments(repo, h) {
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
          if (d && defined.has(d) && !final.has(d.toLowerCase())) removed.set(d, { c, file });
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
          changed.push({ kind: 'changed', c, file, before, after, score, line });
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

/** Functions other code relies on most, with a short excerpt each. */
const LIBRARY_FILE = /(^|\/)(ui|migrations|generated|scripts)\/|\.config\.|\.d\.ts$/i;
function centralFunctions(repo, othersOnly) {
  const defs = [];
  const counts = new Map();
  for (const [file, lines] of Object.entries(repo.files)) {
    if (!CODE_FILE.test(file) || TEST_FILE.test(file)) continue;
    lines.forEach((l, n) => {
      const d = defOf(l);
      if (d) defs.push({ name: d, file, line: n + 1, inner: /^\s/.test(l) && !/^\s*(async\s+)?def\s/.test(l) });
      (l.match(/<[A-Z]\w{2,}|(?<![\w.]|\bnew\s)[A-Za-z_]\w{2,}(?=\s*\()|(?<=\b(?:self|this)\.)\w{3,}(?=\s*\()/g) || []).map((t) => t.replace("<", "")).filter((t) => t !== d).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1));
    });
  }
  const dup = new Map();
  defs.forEach((d) => dup.set(d.name, (dup.get(d.name) || 0) + 1));
  const next = (d) => defs.filter((x) => x.file === d.file && x.line > d.line).reduce((m, x) => Math.min(m, x.line), Infinity);
  return {
    names: [...new Set(defs.map((d) => d.name.toLowerCase()))].slice(0, 400),
    central: defs.filter((d) => dup.get(d.name) === 1 && !d.inner && !othersOnly[d.file] && !LIBRARY_FILE.test(d.file) && !/^(main|init|setup|constructor|render|index|app|range|print|open|filter|map|list|set|get)$/i.test(d.name))
      .map((d) => ({ ...d, end: Math.min(next(d) - 1, d.line + 34, repo.files[d.file].length), uses: counts.get(d.name) || 0 }))
      .filter((d) => d.end - d.line >= 6 && d.uses > 0)
      .sort((a, b) => Math.min(b.uses, 12) * Math.min(b.end - b.line, 25) - Math.min(a.uses, 12) * Math.min(a.end - a.line, 25) || a.file.localeCompare(b.file) || a.line - b.line)
      .slice(0, 4)
      .map((d) => ({ ...d, code: repo.files[d.file].slice(d.line - 1, d.end).join('\n').slice(0, 1500) })),
  };
}

function requirementScores(repo, reqs, tech) {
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
    if (main.slice(1).some(has) || tech.some((t) => has(t.toLowerCase()))) return 2;
    const terms = [...new Set(words(r.text))];
    const hit = terms.filter((t) => (bag.get(t) || 0) >= 2).length;
    return terms.length && hit / terms.length >= 0.5 ? 1 : 0;
  });
  return { scores, languages: main.slice(0, 4) };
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
  const { names, central } = centralFunctions(repo, othersOnly);
  const { scores, languages } = requirementScores(repo, reqs, tech);
  const claimRows = claims.map((text) => {
    const [status, why, evidence] = checkClaim(text, repo, h);
    return { claim: text, status, why, evidence };
  });
  const middle = h.real.filter((c) => (!h.facts.handleMatched || h.isMine(c)) && c !== h.largest && c.added > 0).slice(1);
  const pick = middle.reduce((a, c) => (!a || Math.min(c.added, 400) >= Math.min(a.added, 400) ? c : a), null);
  const project = {
    name: repo.repo, url: repo.web, facts: h.facts, languages, tech, scores, claims: claimRows,
    flags: [...historyFlags(repo, h), ...injectionFlags(repo)], defs: names, othersOnly,
    lastCommit: h.last ? commitEv(repo, h.last) : null, firstCommit: h.first ? commitEv(repo, h.first) : null,
  };
  const material = {
    moments: historyMoments(repo, h).map((m) => ({
      kind: m.kind, sha: m.c.sha.slice(0, 7), subject: short(m.c.subject, 120), file: m.file, name: m.name, before: m.before, after: m.after,
      evidence: [commitEv(repo, m.c), ...(m.line ? [codeEv(repo, m.file, m.line)] : [])],
    })),
    central: central.map((d) => ({ name: d.name, file: d.file, code: d.code, evidence: [codeEv(repo, d.file, d.line, d.end)] })),
    commit: pick && Object.keys(pick.files).length ? {
      sha: pick.sha.slice(0, 7), subject: short(pick.subject, 120), files: Object.keys(pick.files).slice(0, 2), evidence: [commitEv(repo, pick)],
    } : null,
  };
  return { project, material };
}
