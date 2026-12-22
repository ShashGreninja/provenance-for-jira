import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, Button, ButtonGroup, CodeBlock, DynamicTable, Heading, Inline, Label, Link, List, ListItem, LoadingButton, Lozenge, ProgressBar, SectionMessage, Select, Spinner,
  Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, Strong,
} from '@forge/react';
import { invoke, rovo, router } from '@forge/bridge';
import { count, AREA_LABEL, OUTCOME_LABEL, QUESTION_LIMIT, RUBRIC, SKILLS } from '../core/rules.js';

const TONE = {
  confirmed: 'success', contradicted: 'removed', not_settled: 'moved', verified: 'success', unclear: 'moved',
  correct: 'success', partial: 'inprogress', wrong: 'removed', vague: 'moved', off_topic: 'moved', no_answer: 'default',
};
const VERDICT = { correct: 'Correct', partial: 'Partly correct', wrong: 'Conflicts with the code', vague: 'Too vague', off_topic: 'Off topic', no_answer: 'No answer' };
const CLAIM = { verified: 'Supported', contradicted: 'Contradicted', unclear: 'Ask about it' };
const verdictOptions = Object.entries(VERDICT).map(([value, label]) => ({ value, label }));
const needsLevel = (v) => Boolean(v) && ['correct', 'partial'].includes(v.value);
const levelOptions = (area) => RUBRIC[area].map((t, n) => ({ value: n, label: `${n}: ${t}` }));

const Evidence = ({ items }) => (items && items.length ? (
  <Inline space="space.150" shouldWrap>{items.map((e) => <Link key={e.url} href={e.url} openNewTab>{e.label}</Link>)}</Inline>
) : null);

function Setup({ state, run, busy }) {
  const [form, setForm] = useState(state.input || {});
  // Fields keep their own text (defaultValue). Sending each key press back as value drops characters in UI Kit.
  const set = (name) => (e) => { const { value } = e.target; setForm((old) => ({ ...old, [name]: value })); };
  return (
    <Stack space="space.200">
      <Text>Check a candidate's projects against their code and history, then interview from the evidence.</Text>
      {state.status === 'failed' && <SectionMessage appearance="error" title="The analysis stopped"><Text>{state.error}</Text></SectionMessage>}
      <Stack space="space.050">
        <Label labelFor="repos">Public repositories (GitHub or Bitbucket, one per line, up to two)</Label>
        <TextArea id="repos" defaultValue={form.repos} onChange={set('repos')} placeholder="https://github.com/owner/project" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="handle">Candidate's git username or commit email</Label>
        <Textfield id="handle" defaultValue={form.handle} onChange={set('handle')} />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="claims">Resume lines about these projects (one per line)</Label>
        <TextArea id="claims" defaultValue={form.claims} onChange={set('claims')} placeholder="Built the sync service with Redis" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="jd">Job description (paste the text, or a link to a Confluence page)</Label>
        <TextArea id="jd" defaultValue={form.jd} onChange={set('jd')} />
      </Stack>
      <Inline><LoadingButton appearance="primary" isLoading={busy} onClick={() => run('analyze', form)}>Check repositories</LoadingButton></Inline>
    </Stack>
  );
}

function Ask({ state, run, busy, canRovo }) {
  const { next, turns, issue } = state;
  const [own, setOwn] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [verdict, setVerdict] = useState(null);
  const [level, setLevel] = useState(null);
  const [reason, setReason] = useState('');
  const [guide, setGuide] = useState(false);
  const [round, setRound] = useState(0); // a new key empties the text fields after a save
  const area = own ? 'understanding' : next.area;
  if (!next.question && turns.length >= QUESTION_LIMIT) return <SectionMessage appearance="success" title="All questions asked"><Text>Open the Report tab to share the result.</Text></SectionMessage>;
  const asking = own || !next.question;
  const submit = async () => {
    const ok = await run('record', {
      questionId: asking ? null : next.id, question: asking ? question : null, answer,
      verdict: verdict && verdict.value, level: level ? level.value : 0, reason,
    });
    if (ok) { setAnswer(''); setVerdict(null); setLevel(null); setReason(''); setQuestion(''); setOwn(false); setGuide(false); setRound((n) => n + 1); }
  };
  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
        <Text>Question {turns.length + 1} of at most {QUESTION_LIMIT}</Text>
        {canRovo && <Button onClick={() => rovo.open({ type: 'forge', agentName: 'Interview Copilot', agentKey: 'interview-copilot', prompt: `Brief me on candidate ${issue.key}, then give me the next question.` })}>Continue with Rovo</Button>}
      </Inline>
      {asking ? (
        <Stack space="space.050">
          {!next.question && <Text>{next.reason}</Text>}
          <Label labelFor="own">Your question</Label>
          <Textfield key={`own-${round}`} id="own" onChange={(e) => setQuestion(e.target.value)} />
        </Stack>
      ) : (
        <Box backgroundColor="color.background.neutral" padding="space.200">
          <Stack space="space.100">
            <Inline space="space.100"><Lozenge appearance="inprogress">{AREA_LABEL[next.area]}</Lozenge><Text>{next.project}</Text></Inline>
            <Heading size="small">{next.question}</Heading>
            <Text>{next.reason}</Text>
            <Evidence items={next.evidence} />
          </Stack>
        </Box>
      )}
      <ButtonGroup>
        {!asking && (next.expect || next.code || next.diff) && <Button appearance="subtle" onClick={() => setGuide(!guide)}>{guide ? 'Hide reference' : 'Show reference (for you only)'}</Button>}
        {next.question && <Button appearance="subtle" onClick={() => { setOwn(!own); setLevel(null); }}>{own ? 'Use the suggested question' : 'Ask my own question'}</Button>}
      </ButtonGroup>
      {guide && !asking && (
        <Stack space="space.100">
          {next.expect && <Text>{next.expect}</Text>}
          {(next.diff || next.code) && <CodeBlock text={next.diff || next.code} language={next.diff ? 'diff' : 'text'} />}
        </Stack>
      )}
      <Stack space="space.050">
        <Label labelFor="answer">Candidate's answer</Label>
        <TextArea key={`answer-${round}`} id="answer" onChange={(e) => setAnswer(e.target.value)} placeholder="Type or paste what the candidate said. Short notes are fine." />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="verdict">Your judgement (content only, not fluency)</Label>
        <Select inputId="verdict" value={verdict} onChange={setVerdict} options={verdictOptions} placeholder="Leave empty for a rule-based check" isClearable />
      </Stack>
      {needsLevel(verdict) && (
        <Stack space="space.050">
          <Label labelFor="level">Level shown</Label>
          <Select inputId="level" value={level} onChange={setLevel} options={levelOptions(area)} />
        </Stack>
      )}
      {verdict && (
        <Stack space="space.050">
          <Label labelFor="reason">Why (optional)</Label>
          <Textfield key={`reason-${round}`} id="reason" onChange={(e) => setReason(e.target.value)} />
        </Stack>
      )}
      <Inline><LoadingButton appearance="primary" isLoading={busy} isDisabled={(asking && !question.trim()) || (needsLevel(verdict) && !level)} onClick={submit}>Save answer</LoadingButton></Inline>
    </Stack>
  );
}

function Answer({ t, run, busy }) {
  const [edit, setEdit] = useState(false);
  const [verdict, setVerdict] = useState(null);
  const [level, setLevel] = useState(null);
  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.100">
        <Text><Strong>{t.turn}. {t.question}</Strong></Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={TONE[t.verdict]}>{VERDICT[t.verdict]}</Lozenge>
          <Text>Level {t.credited}. Judged by {{ rovo: 'Rovo, checked by rules', interviewer: 'the interviewer', rule: 'rules' }[t.source]}.</Text>
        </Inline>
        <Text>"{t.quote || 'No answer'}"</Text>
        {t.reason && <Text>{t.reason}</Text>}
        {t.notes.map((n) => <Text key={n}>{n}</Text>)}
        <Evidence items={t.evidence} />
        {edit ? (
          <Stack space="space.100">
            <Select value={verdict} onChange={setVerdict} options={verdictOptions} placeholder="Judgement" />
            {needsLevel(verdict) && <Select value={level} onChange={setLevel} options={levelOptions(t.area)} placeholder="Level" />}
            <ButtonGroup>
              <LoadingButton isLoading={busy} isDisabled={!verdict || (needsLevel(verdict) && !level)} onClick={async () => { if (await run('revise', { turn: t.turn, verdict: verdict.value, level: level ? level.value : 0 })) setEdit(false); }}>Save change</LoadingButton>
              <Button appearance="subtle" onClick={() => setEdit(false)}>Cancel</Button>
            </ButtonGroup>
          </Stack>
        ) : <Inline><Button appearance="subtle" spacing="compact" onClick={() => setEdit(true)}>Change judgement</Button></Inline>}
      </Stack>
    </Box>
  );
}

const Project = ({ p }) => (
  <Stack space="space.150">
    <Inline space="space.100" alignBlock="center" shouldWrap><Heading size="small">{p.name}</Heading><Link href={p.url} openNewTab>Open repository</Link></Inline>
    <Text>{count(p.facts.commits, 'commit')} on {count(p.facts.activeDays, 'day')}, {p.facts.firstDate} to {p.facts.lastDate}. {count(p.facts.contributors, 'contributor')}{p.facts.handleMatched ? `, ${p.facts.candidateCommits} commits by the candidate` : ''}.</Text>
    <Text>Found in the code: {[...p.languages, ...p.tech].join(', ') || 'no known technology'}.</Text>
    {p.flags.map((f) => <SectionMessage key={f.kind} appearance={['handle_unmatched', 'other_authors'].includes(f.kind) ? 'information' : 'warning'}><Text>{f.text}</Text><Evidence items={f.evidence} /></SectionMessage>)}
    {p.claims.map((c) => (
      <Stack key={c.claim} space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap><Lozenge appearance={TONE[c.status]}>{CLAIM[c.status]}</Lozenge><Text>{c.claim}</Text></Inline>
        <Text>{c.why}</Text><Evidence items={c.evidence} />
      </Stack>
    ))}
  </Stack>
);

const Notes = ({ title, rows, tone, none }) => (
  <Stack space="space.050">
    <Inline><Lozenge appearance={tone}>{title}</Lozenge></Inline>
    {rows.length ? <List type="unordered">{rows.map((r) => <ListItem key={r}>{r}</ListItem>)}</List> : <Text>{none}</Text>}
  </Stack>
);

function Report({ state, run, busy }) {
  const { report: r } = state;
  const [spaces, setSpaces] = useState(null);
  const [space, setSpace] = useState(null);
  const [done, setDone] = useState(null);
  const loadSpaces = async () => { const res = await run('spaces', {}, true); if (res) setSpaces(res.spaces); };
  const publish = async () => { const res = await run('publish', { spaceId: space.value }, true); if (res) setDone({ url: res.url }); };
  const comment = async () => { if (await run('comment', {}, true)) setDone({ text: 'Summary added as a comment.' }); };
  return (
    <Stack space="space.250">
      <Inline space="space.100" alignBlock="center" shouldWrap><Lozenge appearance={TONE[r.outcome]} isBold>{r.label}</Lozenge><Text>after {count(r.questions, 'question')}</Text></Inline>
      <Text>This supports the hiring team. It is not a hiring decision.</Text>
      {r.projects.map((p) => <Text key={p.name}><Strong>{p.name}:</Strong> {OUTCOME_LABEL[p.outcome]}. {p.why}</Text>)}
      <Stack space="space.100">
        <Heading size="small">Skills</Heading>
        {SKILLS.map((a) => (
          <Stack key={a} space="space.050">
            <Text>{AREA_LABEL[a]}: {r.skills[a].level ? `level ${r.skills[a].level} of 4` : (r.skills[a].asked ? 'not shown yet' : 'not asked yet')}</Text>
            <ProgressBar value={(r.skills[a].level || 0) / 4} ariaLabel={AREA_LABEL[a]} />
          </Stack>
        ))}
      </Stack>
      {r.jobFit.length > 0 && (
        <DynamicTable
          caption="Job requirements"
          head={{ cells: [{ key: 'r', content: 'Requirement' }, { key: 'p', content: 'Priority' }, { key: 'l', content: 'Level' }, { key: 'h', content: 'Basis' }] }}
          rows={r.jobFit.map((j) => ({ key: j.text, cells: [{ key: 'r', content: j.text }, { key: 'p', content: j.priority === 'nice' ? 'Nice to have' : 'Must have' }, { key: 'l', content: j.level ? `${j.level} of 4` : '-' }, { key: 'h', content: j.how }] }))}
        />
      )}
      <Notes title="Verified" tone="success" rows={r.notes.verified} none="Nothing yet." />
      <Notes title="Contradicted" tone="removed" rows={r.notes.contradicted} none="Nothing." />
      <Notes title="Still unclear" tone="moved" rows={r.notes.unclear} none="Nothing." />
      <Heading size="small">Share with the hiring team</Heading>
      {done && <SectionMessage appearance="success"><Text>{done.text || 'Report published to Confluence.'}</Text>{done.url && <Link href={done.url} openNewTab>Open the page</Link>}</SectionMessage>}
      {spaces ? (
        <Stack space="space.100">
          <Select value={space} onChange={setSpace} options={spaces} placeholder="Confluence space" />
          <Text>Everyone who can view this space will see the report, including the candidate's answers.</Text>
          <Inline><LoadingButton appearance="primary" isLoading={busy} isDisabled={!space} onClick={publish}>Publish report</LoadingButton></Inline>
        </Stack>
      ) : (
        <ButtonGroup>
          <LoadingButton appearance="primary" isLoading={busy} onClick={loadSpaces}>Publish to Confluence</LoadingButton>
          <Button isDisabled={busy} onClick={comment}>Add summary as comment</Button>
        </ButtonGroup>
      )}
    </Stack>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [canRovo, setCanRovo] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const working = useRef(false);

  const refresh = useCallback(async () => {
    if (working.current) return;
    try {
      const next = await invoke('getState');
      if (working.current) return;
      if (next.error && !next.status) setError(next.error); else setState((old) => (old && old.status === next.status && old.updatedAt === next.updatedAt ? old : next));
    } catch (e) { setError('The panel could not load. Refresh the page to try again.'); }
  }, []);
  useEffect(() => { refresh(); rovo.isEnabled().then(setCanRovo).catch(() => setCanRovo(false)); }, [refresh]);
  const status = state && state.status;
  // Follow the background analysis, and pick up answers that Rovo or another interviewer saves.
  useEffect(() => {
    if (status !== 'analyzing' && status !== 'ready') return undefined;
    const timer = setInterval(refresh, status === 'analyzing' ? 3000 : 10000);
    return () => clearInterval(timer);
  }, [status, refresh]);

  const run = async (name, payload, keep) => {
    working.current = true; setBusy(true); setError(null);
    try {
      const res = await invoke(name, payload);
      if (res.error && !res.status) { setError(res.error); return null; }
      if (!keep) setState(res);
      return res;
    } catch (e) { setError('That did not work. Try again.'); return null; } finally { working.current = false; setBusy(false); }
  };

  if (!state) return error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : <Spinner label="Loading interview evidence" />;
  return (
    <Stack space="space.200">
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {(status === 'new' || status === 'failed') && <Setup state={state} run={run} busy={busy} />}
      {status === 'analyzing' && <Inline space="space.150" alignBlock="center"><Spinner label="Reading repositories" /><Text>Reading the code and history. This usually takes under a minute, and you can leave this page.</Text></Inline>}
      {status === 'ready' && (
        <Tabs id="interview">
          <TabList><Tab>Interview</Tab><Tab>Repository evidence</Tab><Tab>Report</Tab></TabList>
          <TabPanel>
            <Box paddingBlock="space.200">
              <Stack space="space.300">
                <Ask state={state} run={run} busy={busy} canRovo={canRovo} />
                {state.turns.length > 0 && <Stack space="space.150"><Heading size="small">Answers so far</Heading>{[...state.turns].reverse().map((t) => <Answer key={t.turn} t={t} run={run} busy={busy} />)}</Stack>}
              </Stack>
            </Box>
          </TabPanel>
          <TabPanel>
            <Box paddingBlock="space.200">
              <Stack space="space.300">
                {state.warnings.map((w) => <SectionMessage key={w} appearance="information"><Text>{w}</Text></SectionMessage>)}
                {state.projects.map((p) => <Project key={p.url} p={p} />)}
                {confirm ? (
                  <SectionMessage appearance="warning" title="Start over?">
                    <Text>This deletes the saved analysis and {count(state.turns.length, 'saved answer')} for this candidate.</Text>
                    <ButtonGroup><Button appearance="danger" isDisabled={busy} onClick={async () => { await run('restart', {}); setConfirm(false); }}>Delete and start over</Button><Button appearance="subtle" onClick={() => setConfirm(false)}>Cancel</Button></ButtonGroup>
                  </SectionMessage>
                ) : <Inline><Button onClick={() => setConfirm(true)}>Start over</Button></Inline>}
              </Stack>
            </Box>
          </TabPanel>
          <TabPanel><Box paddingBlock="space.200"><Report state={state} run={run} busy={busy} /></Box></TabPanel>
        </Tabs>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
