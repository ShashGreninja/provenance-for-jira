# Provenance for Jira: privacy policy

Last updated: 22 December 2026

Provenance for Jira helps a hiring team check a candidate's public code and prepare interview questions. It runs on Atlassian Forge. In the Jira app list and panel it may appear as "Interview evidence" or "interview-copilot".

## What the app stores

For each candidate issue where someone uses the app, it stores:

- what the interviewer enters: repository links, the candidate's git username or commit email, resume lines and the job description
- the analysis of the public repository, including short code excerpts and commit messages
- interview questions, the candidate's answers, comparison notes from Rovo, and the interviewer's ratings and notes

The app does not store Atlassian account IDs, or the names or email addresses of the Jira users who use it.

## Where it is stored

In Forge storage, which is hosted by Atlassian. The developer runs no separate server or database and does not sell data or use it for advertising or tracking.

## What is sent elsewhere

- The app contacts github.com or bitbucket.org to read the public repository links an interviewer enters. The copy is held in temporary storage while it is read, then deleted.
- When someone uses Rovo with the app, Atlassian's Rovo processes the evidence and answers needed for that request.
- When someone chooses to publish a report or add a comment, the app writes it to that team's own Confluence or Jira. People who can view that space or issue can read it.

Pasted meeting transcripts are used to find questions and answers. Only the questions and answers that are found are kept.

## Error logs

If a repository check fails, the app logs the type of error so the developer can fix it. It does not log candidate details, answers or repository content. A site admin can turn off the developer's access to logs at admin.atlassian.com.

## Deleting data

**Start over** in the Repository evidence tab deletes the stored record for that candidate. The most recent job description entered in a Jira project is kept to fill in the form for the next candidate, until it is replaced. Confluence pages, Jira comments and downloaded PDFs stay until someone deletes them.

After the app is uninstalled, Atlassian handles the data left in Forge storage under its own terms.

## Candidates

The hiring team decides which candidates to enter and is responsible for telling them and for having a valid reason to use their information. The app does not make hiring decisions. People rate every answer.

A candidate who wants to see, correct or delete their information should contact the hiring team, which controls it.

## Contact

Use the customer support contact shown on the app's installation page.
