import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable, EmptyState, Inline, Link, LoadingButton, Lozenge, SectionMessage, Select, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const TONE = { confirmed: 'success', contradicted: 'removed', not_settled: 'moved' };
const cell = (key, content) => ({ key, content });

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [spaces, setSpaces] = useState(null);
  const [space, setSpace] = useState(null);
  const [url, setUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  const call = async (name, payload, then) => {
    setBusy(true); setError(null);
    try {
      const res = await invoke(name, payload);
      if (res.error) setError(res.error); else then(res);
    } catch (e) { setError('That did not work. Refresh the page and try again.'); } finally { setBusy(false); }
  };
  useEffect(() => { call('ranking', {}, setData); }, []);

  const problem = error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!data) return problem || <Spinner label="Loading candidates" />;
  return (
    <Stack space="space.300">
      {problem}
      {data.rows.length ? (
        <Stack space="space.300">
          <Text>Ordered by score: 60% job fit and 40% skills shown in interviews, or skills alone without a job description. Must-haves count double. Equal scores share a place. "Not settled" does not affect the order. Contradicted ownership is placed last. Fluency, answer length and number of projects are not used. This supports the hiring team and is not a hiring decision.</Text>
          <DynamicTable
            head={{ cells: [cell('n', 'Place'), cell('c', 'Candidate'), cell('o', 'Ownership'), cell('q', 'Questions'), cell('s', 'Score'), cell('w', 'Why this place')] }}
            rows={data.rows.map((r) => ({
              key: r.key,
              cells: [cell('n', String(r.place)), cell('c', <Link href={`/browse/${r.key}`}>{`${r.key} ${r.name}`}</Link>), cell('o', <Lozenge appearance={TONE[r.outcome]}>{r.label}</Lozenge>),
                cell('q', String(r.questions)), cell('s', `${r.score} of 100`), cell('w', <Text>{r.reason}</Text>)],
            }))}
          />
          {url && <SectionMessage appearance="success"><Text>Ranking published to Confluence.</Text><Link href={url} openNewTab>Open the page</Link></SectionMessage>}
          {spaces ? (
            <Stack space="space.100">
              <Select value={space} onChange={setSpace} options={spaces} placeholder="Confluence space" />
              <Text>Everyone who can view this space will see the ranking.</Text>
              <Inline><LoadingButton appearance="primary" isLoading={busy} isDisabled={!space} onClick={() => call('publishRanking', { spaceId: space.value }, (r) => setUrl(r.url))}>Publish ranking</LoadingButton></Inline>
            </Stack>
          ) : <Inline><LoadingButton isLoading={busy} onClick={() => call('spaces', {}, (r) => setSpaces(r.spaces))}>Publish to Confluence</LoadingButton></Inline>}
        </Stack>
      ) : <EmptyState header="No interviewed candidates yet" description="Open a candidate's issue, add the Interview evidence panel, and save at least one answer. The ranking then appears here." />}
      {data.waiting.length > 0 && <Text>Checked but not interviewed yet: {data.waiting.map((w) => `${w.key} ${w.name}`).join(', ')}.</Text>}
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
