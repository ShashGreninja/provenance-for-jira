import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, Button, CodeBlock, DynamicTable, Frame, Heading, Inline, Label, Link, List, ListItem, LoadingButton, Lozenge, ProgressBar, SectionMessage, Select, Spinner,
  Stack, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, Strong,
} from '@forge/react';
import { invoke, rovo } from '@forge/bridge';
import { count, levelText, AREA_LABEL, JUDGE_LABEL, MAX_TURNS, QUESTION_LIMIT, RUBRIC, SKILLS, VERDICT_LABEL } from '../core/rules.js';

const TONE = {
  confirmed: 'success', contradicted: 'removed', not_settled: 'moved', verified: 'success', unclear: 'moved',
  correct: 'success', partial: 'inprogress', wrong: 'removed', vague: 'moved', off_topic: 'moved', no_answer: 'default',
};
const CLAIM = { verified: 'Supported', contradicted: 'Contradicted', unclear: 'Ask about it' };
const verdictOptions = Object.entries(VERDICT_LABEL).map(([value, label]) => ({ value, label }));
const QUICK = ['correct', 'partial', 'vague', 'no_answer', 'wrong'];
const needsLevel = (v) => Boolean(v) && ['correct', 'partial'].includes(v.value);
const askRovo = (prompt) => rovo.open({ type: 'forge', agentName: 'Interview Copilot', agentKey: 'interview-copilot', prompt });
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

/** One click judges an answer. No typing, no form. */
const Judge = ({ busy, onPick, disabled }) => (
  <Inline space="space.100" shouldWrap>
    {QUICK.map((v) => <Button key={v} isDisabled={busy || disabled} onClick={() => onPick(v)}>{VERDICT_LABEL[v]}</Button>)}
  </Inline>
);

function Ask({ state, run, busy, canRovo }) {
  const { next, turns, pending, issue } = state;
  const [own, setOwn] = useState(false);
  const [question, setQuestion] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState({});
  const [round, setRound] = useState(0); // a new key empties the text fields after a save
  const asked = turns.length + pending.length;
  const full = asked >= MAX_TURNS;
  const asking = own || !next.question;
  const flip = (key) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const clear = () => { setNote(''); setQuestion(''); setOwn(false); setOpen({}); setRound((n) => n + 1); };
  const input = { questionId: asking ? null : next.id, question: asking ? question : null, answer: note };
  const judge = async (verdict) => { if (await run('record', { ...input, verdict })) clear(); };
  const later = async () => { const res = await run('keep', input); if (res) clear(); return res; };
  const withRovo = async () => { if (await later()) askRovo(`Compare the waiting answers for ${issue.key} with the code.`); };
  const cannotSave = busy || !note.trim() || (asking && !question.trim());
  const skip = async () => { if (await run('skip', { question: next.question })) clear(); };
  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
        <Text>{asked < QUESTION_LIMIT ? `Question ${asked + 1} of about ${QUESTION_LIMIT}` : `${count(asked, 'question')} asked`}</Text>
        <Inline space="space.100" shouldWrap>
          {canRovo && <Button onClick={() => askRovo(`Brief me on candidate ${issue.key}, then give me the next question.`)}>Continue with Rovo</Button>}
          <Button isDisabled={busy} onClick={() => run('end', {})}>End interview</Button>
        </Inline>
      </Inline>
      {next.advice && <SectionMessage appearance="information"><Text>{next.advice}</Text></SectionMessage>}
      {full ? <Text>The limit of {MAX_TURNS} answers is reached. End the interview to share it.</Text> : (
        <Stack space="space.200">
          {asking ? (
            <Stack space="space.050">
              {!next.question && <Text>{next.reason}</Text>}
              <Label labelFor="own">What did you ask? A few words are enough.</Label>
              <Textfield key={`own-${round}`} id="own" onChange={(e) => setQuestion(e.target.value)} />
            </Stack>
          ) : (
            <Box backgroundColor="color.background.neutral" padding="space.200">
              <Stack space="space.100">
                <Inline space="space.100"><Lozenge appearance="inprogress">{AREA_LABEL[next.area]}</Lozenge><Text>{next.project}</Text></Inline>
                <Heading size="small">{next.question}</Heading>
                {open.simple && next.simple && <Text><Strong>Simpler:</Strong> {next.simple}</Text>}
                <Text>{next.reason}</Text>
                <Evidence items={next.evidence} />
              </Stack>
            </Box>
          )}
          <Inline space="space.050" shouldWrap>
            {!asking && next.simple && !open.simple && <Button appearance="subtle" onClick={() => flip('simple')}>Simpler wording</Button>}
            {!asking && next.code && <Button appearance="subtle" onClick={() => flip('code')}>{open.code ? 'Hide code' : 'Show code'}</Button>}
            {!asking && (next.expect || next.diff) && <Button appearance="subtle" onClick={() => flip('guide')}>{open.guide ? 'Hide answer guide' : 'Answer guide (for you only)'}</Button>}
            {!asking && <Button appearance="subtle" isDisabled={busy} onClick={skip}>Skip</Button>}
            {next.question && <Button appearance="subtle" onClick={() => setOwn(!own)}>{own ? 'Use the suggested question' : 'I asked something else'}</Button>}
          </Inline>
          {open.code && !asking && <Stack space="space.050"><Text>You can show this code to the candidate.</Text><CodeBlock text={next.code} language="text" /></Stack>}
          {open.guide && !asking && <Stack space="space.050">{next.expect && <Text>{next.expect}</Text>}{next.diff && <CodeBlock text={next.diff} language="diff" />}</Stack>}
          <Stack space="space.100">
            <Label labelFor="note">Candidate's answer</Label>
            <TextArea key={`note-${round}`} id="note" onChange={(e) => setNote(e.target.value)} placeholder="Type the answer or its key points, or leave this empty and import the meeting transcript later." />
            <Inline space="space.100" shouldWrap>
              {canRovo && <Button appearance="primary" isDisabled={cannotSave} onClick={withRovo}>Check with Rovo</Button>}
              <Button isDisabled={cannotSave} onClick={later}>Save and judge later</Button>
            </Inline>
            {canRovo && <Text>Rovo shows what matches the code, what conflicts and what is missing. You decide the rating.</Text>}
          </Stack>
          <Stack space="space.100">
            <Heading size="xsmall">How was the answer?</Heading>
            <Judge busy={busy} disabled={asking && !question.trim()} onPick={judge} />
          </Stack>
        </Stack>
      )}
    </Stack>
  );
}

function Import({ run, busy }) {
  const [show, setShow] = useState(false);
  const [text, setText] = useState('');
  const [done, setDone] = useState(null);
  const send = async (candidate) => { const res = await run('importTranscript', { text, candidate }); if (res) setDone(res.summary); };
  if (!show) return <Inline><Button onClick={() => setShow(true)}>Import meeting transcript</Button></Inline>;
  return (
    <Box padding="space.200" backgroundColor="elevation.surface.sunken">
      <Stack space="space.150">
        <Heading size="xsmall">Import meeting transcript</Heading>
        <Text>Paste the transcript from Zoom, Google Meet or Teams, or a link to a Confluence page that holds it. The app finds the questions and answers, so nobody has to type them.</Text>
        <TextArea id="transcript" onChange={(e) => setText(e.target.value)} placeholder={'Asha: What does the project do?\nRavi: It plans ...'} />
        <Inline space="space.100">
          <LoadingButton appearance="primary" isLoading={busy} isDisabled={!text.trim()} onClick={() => send(null)}>Find answers</LoadingButton>
          <Button appearance="subtle" onClick={() => { setShow(false); setDone(null); }}>Close</Button>
        </Inline>
        {done && (
          <SectionMessage appearance="success">
            <Text>Read {done.candidate} as the candidate. {count(done.added, 'answer')} waiting for a judgement{done.filled ? `, ${count(done.filled, 'answer')} added to questions you already judged` : ''}.{done.personal ? ` ${count(done.personal, 'personal question')} left out.` : ''}{done.over ? ` ${count(done.over, 'answer')} left out because of the limit of ${MAX_TURNS}.` : ''}</Text>
            <Inline space="space.050" shouldWrap>{done.speakers.filter((n) => n !== done.candidate).map((n) => <Button key={n} appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => send(n)}>{`${n} is the candidate`}</Button>)}</Inline>
          </SectionMessage>
        )}
      </Stack>
    </Box>
  );
}

/** What Rovo found when it compared an answer with the code. Never a rating. */
const Findings = ({ check }) => (check ? (
  <Box padding="space.100" backgroundColor="color.background.neutral">
    <Stack space="space.050">
      <Text><Strong>Rovo compared this with the code</Strong></Text>
      {check.matches && <Text><Strong>Matches:</Strong> {check.matches}</Text>}
      {check.conflicts && <Text><Strong>Conflicts:</Strong> {check.conflicts}</Text>}
      {check.missing && <Text><Strong>Missing:</Strong> {check.missing}</Text>}
      {check.followUp && <Text><Strong>You could ask:</Strong> {check.followUp}</Text>}
    </Stack>
  </Box>
) : null);

const Waiting = ({ state, run, busy, canRovo }) => (
  <Stack space="space.150">
    <Inline spread="space-between" alignBlock="center" shouldWrap space="space.100">
      <Heading size="small">{count(state.pending.length, 'answer')} waiting for your rating</Heading>
      {canRovo && <Button appearance="primary" onClick={() => askRovo(`Compare the waiting answers for ${state.issue.key} with the code.`)}>Check all with Rovo</Button>}
    </Inline>
    {state.pending.map((p) => (
      <Box key={p.id} padding="space.150" backgroundColor="elevation.surface.sunken">
        <Stack space="space.100">
          <Text><Strong>{p.question}</Strong></Text>
          <Text>{p.answer}</Text>
          <Findings check={p.check} />
          <Inline space="space.100" shouldWrap><Judge busy={busy} onPick={(verdict) => run('judgeWaiting', { id: p.id, verdict })} /><Button appearance="subtle" isDisabled={busy} onClick={() => run('dropWaiting', { id: p.id })}>Remove</Button></Inline>
        </Stack>
      </Box>
    ))}
  </Stack>
);

function Answer({ t, run, busy }) {
  const [edit, setEdit] = useState(false);
  const [verdict, setVerdict] = useState(null);
  const [level, setLevel] = useState(null);
  return (
    <Box padding="space.150" backgroundColor="elevation.surface.sunken">
      <Stack space="space.100">
        <Text><Strong>{t.turn}. {t.question}</Strong></Text>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={TONE[t.verdict]}>{VERDICT_LABEL[t.verdict]}</Lozenge>
          <Text>{levelText(t)}. Judged by {JUDGE_LABEL[t.source]}.</Text>
        </Inline>
        {t.quote ? <Text>"{t.quote}"</Text> : <Text>No notes taken.</Text>}
        {t.reason && <Text>{t.reason}</Text>}
        {t.notes.map((n) => <Text key={n}>{n}</Text>)}
        <Findings check={t.check} />
        <Evidence items={t.evidence} />
        {edit ? (
          <Stack space="space.100">
            <Select value={verdict} onChange={setVerdict} options={verdictOptions} placeholder="Judgement" />
            {needsLevel(verdict) && <Select value={level} onChange={setLevel} options={levelOptions(t.area)} placeholder="Level (optional)" isClearable />}
            <Inline space="space.100">
              <LoadingButton isLoading={busy} isDisabled={!verdict} onClick={async () => { if (await run('revise', { turn: t.turn, verdict: verdict.value, level: level ? level.value : null })) setEdit(false); }}>Save change</LoadingButton>
              <Button appearance="subtle" onClick={() => setEdit(false)}>Cancel</Button>
            </Inline>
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
      <Inline space="space.100" alignBlock="center" shouldWrap><Lozenge appearance={TONE[r.outcome]} isBold>{r.label}</Lozenge><Text>after {count(r.questions, 'judged answer')}{r.ended ? '. Interview ended.' : ''}</Text></Inline>
      <Text>This supports the hiring team. It is not a hiring decision.</Text>
      {r.projects.map((p) => <Text key={p.name}><Strong>{p.name}:</Strong> {p.label}. {p.why}</Text>)}
      <Stack space="space.100">
        <Heading size="small">Skills</Heading>
        {SKILLS.map((a) => (
          <Stack key={a} space="space.050">
            <Text>{AREA_LABEL[a]}: {r.skills[a].level ? `level ${r.skills[a].level} of 4` : (r.skills[a].asked ? `not shown in ${count(r.skills[a].asked, 'question')}` : 'not asked yet')}</Text>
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
      <Notes title="Supported" tone="success" rows={r.notes.verified} none="Nothing yet." />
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
        <Inline space="space.100">
          <LoadingButton appearance="primary" isLoading={busy} onClick={loadSpaces}>Publish to Confluence</LoadingButton>
          <Button isDisabled={busy} onClick={comment}>Add summary as comment</Button>
        </Inline>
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
        <Stack space="space.200">
        <Tabs id="interview">
          <TabList><Tab>Interview</Tab><Tab>Repository evidence</Tab><Tab>Report</Tab></TabList>
          <TabPanel>
            <Box paddingBlock="space.200">
              <Stack space="space.300">
                {state.endedAt ? (
                  <SectionMessage appearance="success" title={`Interview ended after ${count(state.turns.length + state.pending.length, 'question')}`}>
                    <Text>Download the files below, or open the Report tab to publish the result. You can still judge answers and import the transcript.</Text>
                    <Inline><Button isDisabled={busy} onClick={() => run('reopen', {})}>Reopen interview</Button></Inline>
                  </SectionMessage>
                ) : <Ask state={state} run={run} busy={busy} canRovo={canRovo} />}
                <Import run={run} busy={busy} />
                {state.pending.length > 0 && <Waiting state={state} run={run} busy={busy} canRovo={canRovo} />}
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
                    <Inline space="space.100"><Button appearance="danger" isDisabled={busy} onClick={async () => { await run('restart', {}); setConfirm(false); }}>Delete and start over</Button><Button appearance="subtle" onClick={() => setConfirm(false)}>Cancel</Button></Inline>
                  </SectionMessage>
                ) : <Inline><Button onClick={() => setConfirm(true)}>Start over</Button></Inline>}
              </Stack>
            </Box>
          </TabPanel>
          <TabPanel><Box paddingBlock="space.200"><Report state={state} run={run} busy={busy} /></Box></TabPanel>
        </Tabs>
        {state.turns.length + state.pending.length > 0 && <Frame resource="download" height="44px" />}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
