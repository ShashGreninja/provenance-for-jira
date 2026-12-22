# Interview Copilot for Jira

A Forge app that helps a hiring team interview from evidence. It checks a candidate's projects against their code and commit history, suggests questions that reading the final code alone does not answer, and keeps what each interviewer learned on the candidate's Jira issue.

## Where it lives

| Atlassian product | What the app adds |
| --- | --- |
| Jira issue | The **Interview evidence** panel: claim checks, next question, answers, report |
| Jira project | The **Candidate ranking** page, with a reason for each place |
| Rovo | The **Interview Copilot** agent, which briefs, asks, judges and records through six actions |
| Rovo MCP | The read-only actions as tools |
| Confluence | Reads the job description from a page; publishes the report and the ranking |

Everything except the agent works without Rovo.

## Try it

1. Install the app on a site with Jira. Add Confluence to use job description pages and publishing.
2. Create an issue for a candidate. Put repository links and resume bullets in the description to have the form filled in.
3. Open the issue and add **Interview evidence** from the apps menu.
4. Enter one or two public GitHub or Bitbucket repositories, the candidate's git username, resume lines and a job description. Select **Check repositories**.
5. Ask the suggested question aloud. Type the answer and select **Judge with Rovo**, or click how the answer was yourself: **Strong**, **Partly**, **Too vague**, **Didn't know** or **Conflicts with the code**. Typing is optional when you judge it yourself. **End interview** works at any point.
6. After the call, select **Import meeting transcript** and paste the text from Zoom, Google Meet or Teams. The app fills in what was said and lists answers nobody has judged, which **Judge all with Rovo** handles in one step.
7. Download the transcript and the report as PDF files below the tabs, or open **Report** to publish to Confluence.
8. Open **Candidate ranking** in the project to compare candidates.

Jira asks each person to allow access the first time, because the app reads and writes with that person's own permissions.

## How judging works

- Repository checks, question choice, reports and ranking are rules, so the same input gives the same result. Thresholds are in `src/core/rules.js`.
- Rovo proposes a judgement. Rules then check it: generic answers earn no credit, an answer that conflicts with the repository is marked, and text aimed at an AI evaluator is ignored.
- An interviewer's judgement stands, and any judgement can be changed.
- "Ownership contradicted" needs repository doubts, repeated failed answers and at least one conflict with the code. Everything short of that is "Not settled", which is not held against the candidate.
- The app supports a hiring team. It does not make hiring decisions.

## Data

Repositories are cloned into temporary storage, read, and deleted. The app stores the analysis (including short code excerpts), the resume lines and job description entered, and the answers in Forge storage. Only `github.com` and `bitbucket.org` are contacted. **Start over** deletes a candidate's stored record. Pages already published to Confluence stay until someone deletes them there.

## Limits

Public repositories only, up to 80 MB of history, the latest 250 commits, two repositories, ten suggested questions and twenty answers per candidate. PDF files use a standard Latin font, so other scripts print as "?".

## Develop

```
npm install
npm run build   # the PDF download page
npm test
node scripts/try-repo.js https://github.com/owner/project git-username
npx forge lint
npx forge deploy
```
