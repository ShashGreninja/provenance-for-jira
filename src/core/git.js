// Reads a public repository with a pure-JavaScript git client: no git binary and no API token.
// The clone lives in a temporary folder and is deleted before the function returns.
import fs from 'fs';
import os from 'os';
import path from 'path';
import git from 'isomorphic-git';
import { structuredPatch } from 'diff';

export const MAX_COMMITS = 250;
const MAX_PACK_BYTES = 80 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024;
const MAX_FILES = 600;
const HOSTS = ['github.com', 'bitbucket.org'];
const SKIP = /(^|\/)(node_modules|vendor|dist|build|\.next|target|__pycache__)\/|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|go\.sum)$|\.min\.(js|css)$|\.(png|jpe?g|gif|ico|pdf|zip|woff2?|ttf|mp[34]|svg|csv|ipynb|bin|exe|jar|wasm)$/i;

/** {host, owner, repo, web, clone} for a supported repository link, or null. */
export function parseRepoUrl(input) {
  const m = /^(?:https?:\/\/)?(?:www\.)?([a-z.]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(String(input || '').trim());
  if (!m || !HOSTS.includes(m[1].toLowerCase())) return null;
  const [host, owner, repo] = [m[1].toLowerCase(), m[2], m[3]];
  if (/^\.+$/.test(owner) || /^\.+$/.test(repo)) return null;
  const web = `https://${host}/${owner}/${repo}`;
  return { host, owner, repo, web, clone: `${web}.git` };
}

const http = {
  async request({ url, method = 'GET', headers = {}, body }) {
    let payload;
    if (body) {
      const parts = [];
      for await (const part of body) parts.push(Buffer.from(part));
      payload = Buffer.concat(parts);
    }
    const res = await fetch(url, { method, headers, body: payload });
    if (Number(res.headers.get('content-length') || 0) > MAX_PACK_BYTES) throw new Error('REPO_TOO_LARGE');
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body || []) {
      size += chunk.length;
      if (size > MAX_PACK_BYTES) throw new Error('REPO_TOO_LARGE'); // leaving the loop stops the download
      chunks.push(chunk);
    }
    const data = new Uint8Array(Buffer.concat(chunks));
    const out = {};
    res.headers.forEach((v, k) => { out[k] = v; });
    return { url: res.url || url, method, statusCode: res.status, statusMessage: res.statusText, headers: out, body: [data] };
  },
};

const isText = (buf) => buf.length <= MAX_FILE_BYTES && !buf.subarray(0, 8000).includes(0);

/** Commits (oldest first, with one-line-context-free hunks) and the text files of the default branch. */
export async function readRepository(dir, { limit = MAX_COMMITS } = {}) {
  const cache = {};
  const base = { fs, dir, cache };
  const log = await git.log({ ...base, depth: limit + 1 });
  const known = new Set(log.map((c) => c.oid));
  const truncated = log.some((c) => c.commit.parent.length && !c.commit.parent.every((p) => known.has(p)));
  const dec = new TextDecoder();
  const read = async (entry) => {
    if (!entry) return '';
    const content = Buffer.from((await entry.content()) || []);
    return isText(content) ? dec.decode(content) : null;
  };

  const commits = [];
  for (const { oid, commit } of [...log].reverse()) {
    const parents = commit.parent;
    if (parents.length && !parents.every((p) => known.has(p))) continue; // edge of a shallow clone
    const row = {
      sha: oid, subject: commit.message.split('\n')[0].slice(0, 200), name: commit.author.name,
      email: commit.author.email, timestamp: commit.author.timestamp,
      date: new Date(commit.author.timestamp * 1000).toISOString().slice(0, 10),
      merge: parents.length > 1, added: 0, deleted: 0, files: {},
    };
    commits.push(row);
    if (row.merge) continue;
    const trees = [git.TREE({ ref: oid }), ...(parents[0] ? [git.TREE({ ref: parents[0] })] : [])];
    const changed = [];
    await git.walk({
      ...base, trees,
      map: async (file, [now, before]) => {
        if (file === '.') return true;
        if (SKIP.test(file) || SKIP.test(`${file}/`)) return null;
        const [a, b] = await Promise.all([now && now.oid(), before && before.oid()]);
        if (a === b) return null;
        const types = await Promise.all([now && now.type(), before && before.type()]);
        if (types.includes('tree')) return true;
        if (types.includes('commit')) return null;
        changed.push({ file, now, before });
        return true;
      },
    });
    for (const { file, now, before } of changed.slice(0, 300)) {
      const [after, prior] = [await read(now), await read(before)];
      if (after === null || prior === null) continue;
      const lines = (t) => (t ? t.replace(/\n$/, '').split('\n') : []);
      let hunks;
      if (!prior) hunks = [{ removed: [], added: lines(after) }];
      else if (!after) hunks = [{ removed: lines(prior), added: [] }];
      else {
        const patch = structuredPatch(file, file, prior, after, '', '', { context: 0, timeout: 1500 });
        if (!patch) continue;
        hunks = patch.hunks.map((h) => ({
          removed: h.lines.filter((l) => l[0] === '-').map((l) => l.slice(1)),
          added: h.lines.filter((l) => l[0] === '+').map((l) => l.slice(1)),
        }));
      }
      row.files[file] = hunks;
      row.added += hunks.reduce((n, h) => n + h.added.length, 0);
      row.deleted += hunks.reduce((n, h) => n + h.removed.length, 0);
    }
  }

  const files = {};
  const head = log[0].oid;
  await git.walk({
    ...base, trees: [git.TREE({ ref: head })],
    map: async (file, [entry]) => {
      if (file === '.') return true;
      if (SKIP.test(file) || SKIP.test(`${file}/`)) return null;
      if ((await entry.type()) === 'tree') return true;
      if ((await entry.type()) !== 'blob' || Object.keys(files).length >= MAX_FILES) return null;
      const text = await read(entry);
      if (text !== null) files[file] = text.split('\n');
      return true;
    },
  });
  return { head, commits, files, truncated };
}

/** Clone a public repository and read it. Errors carry a message fit for the interviewer. */
export async function fetchRepository(url, options = {}) {
  const ref = parseRepoUrl(url);
  if (!ref) throw new Error(`"${url}" is not a public GitHub or Bitbucket repository link.`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
  try {
    await git.clone({
      fs, http, dir, url: ref.clone, singleBranch: true, noTags: true, noCheckout: true,
      depth: (options.limit || MAX_COMMITS) + 1,
    });
    return { ...ref, ...(await readRepository(dir, options)) };
  } catch (e) {
    if (e.message === 'REPO_TOO_LARGE') throw new Error(`${ref.web} is too large to read (limit 80 MB).`);
    const status = e.data && e.data.statusCode;
    if (status === 401 || status === 403 || status === 404) {
      throw new Error(`${ref.web} could not be opened. Check the link, and that the repository is public.`);
    }
    throw new Error(`${ref.web} could not be read: ${e.message}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
