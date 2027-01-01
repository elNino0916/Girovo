// Which GitHub release a store workflow is about, and whether it may go to a
// store (docs/store-releases.md). Only a stable one: a published release, no
// draft and no pre-release, whose tag is a plain version (7.2.1 or v7.2.1), on
// a commit that is on main and whose package.json has that very version. The
// `*.*.*` of the GitHub environments lets a nightly's tag through as well, so
// this check is the one that keeps nightlies out.
//
// Usage (in .github/workflows/google-play.yml and store-release.yml):
//   node scripts/stores/release.mjs plan                     what this run is for; checks the release; sets
//                                                            the step's outputs: mode, tag, version, sha, access
//   node scripts/stores/release.mjs download <kind> <dir>    one file of the release, held to GitHub's
//                                                            SHA-256; kind: play or setup. Outputs: file, sha256
//
// Environment: GITHUB_REPOSITORY, GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA,
// GITHUB_TOKEN (reads only), MODE and TAG (the inputs of a run by hand),
// EXPECTED_SHA256 (download: what the job before had checked).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Stop, good, notice, output, run, summary, table } from './report.mjs';

const STABLE = /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d?)\.(?:0|[1-9]\d?))$/;
export const MODES = ['check', 'status', 'publish'];

/** The release's files a store job takes, by their exact names. */
export const ASSETS = {
  play: (version) => `Girovo-${version}-play.aab`,
  setup: (version) => `Girovo-${version}-Setup.exe`,
};

/** The version a stable release's tag names, or null for any other tag. */
export function stableVersion(tag) {
  return STABLE.exec(tag ?? '')?.[1] ?? null;
}

/**
 * What a run is for. A published release publishes. A run by hand does as its
 * `mode` says, and is started from the release's tag: the environments and
 * Google's sign-in let in nothing else. From main it can only check a
 * release's files, without access to the store.
 */
export function planOf({ event, ref = '', mode = '', tag = '' }) {
  const own = ref.startsWith('refs/tags/') ? ref.slice('refs/tags/'.length) : null;
  if (event === 'release') {
    if (!own) throw new Stop(`A release run has to run on its tag, not on ${ref}.`);
    return { mode: 'publish', tag: own, access: true };
  }
  if (event !== 'workflow_dispatch') throw new Stop(`This workflow does not run on "${event}".`);
  if (!MODES.includes(mode)) throw new Stop(`Unknown mode "${mode}": ${MODES.join(', ')}.`);
  if (own) {
    if (tag && tag !== own) throw new Stop(`The run was started from tag ${own}, but the field "tag" says ${tag}. Leave the field empty.`);
    return { mode, tag: own, access: true };
  }
  if (ref !== 'refs/heads/main') throw new Stop(`Start this run from the release's tag ("Use workflow from" → Tags), not from ${ref}.`);
  if (mode !== 'check') throw new Stop(`"${mode}" needs access to the store, which only a run started from the release's tag has ("Use workflow from" → Tags).`);
  if (!tag) throw new Stop('A check started from main needs the release\'s tag in the field "tag".');
  return { mode, tag, access: false };
}

/** A reader of GitHub's API for one repository. GET only. */
export function github({ repo, token, fetch = globalThis.fetch, pause = 3000 }) {
  return async (route, { accept = 'application/vnd.github+json', missing } = {}) => {
    for (let attempt = 1; ; attempt++) {
      let answer;
      try {
        answer = await fetch(`https://api.github.com/repos/${repo}/${route}`, {
          headers: { accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'girovo-store-release', ...(token ? { authorization: `Bearer ${token}` } : {}) },
          signal: AbortSignal.timeout(600_000),
        });
      } catch (e) {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, pause * attempt));
          continue;
        }
        throw new Error(`GitHub did not answer (${route})`, { cause: e });
      }
      if (answer.ok) return answer;
      if (answer.status === 404 && missing) throw new Stop(missing);
      if (answer.status >= 500 && attempt < 3) {
        await new Promise((r) => setTimeout(r, pause * attempt));
        continue;
      }
      throw new Error(`GitHub: HTTP ${answer.status} for ${route}`);
    }
  };
}

/** The commit a tag stands on, through an annotated tag too. */
async function commitOf(api, tag) {
  let { object } = await (await api(`git/ref/tags/${encodeURIComponent(tag)}`, { missing: `There is no tag ${tag}.` })).json();
  for (let i = 0; object.type === 'tag' && i < 5; i++) ({ object } = await (await api(`git/tags/${object.sha}`)).json());
  if (object.type !== 'commit') throw new Stop(`The tag ${tag} stands on no commit.`);
  return object.sha;
}

/** A text file of the repository as it is in a commit. */
export async function fileAt(api, sha, file) {
  return (await api(`contents/${file}?ref=${sha}`, { accept: 'application/vnd.github.raw+json', missing: `The release's commit holds no ${file}.` })).text();
}

/**
 * The release behind `tag`, checked: stable, published, its commit on main,
 * package.json's version the tag's. `sha` is the commit this run was started
 * on, when it was started from the tag: a tag moved since then is refused.
 */
export async function checkRelease(api, tag, { sha } = {}) {
  const version = stableVersion(tag);
  if (!version) throw new Stop(`${tag} is no stable version: only tags like 7.2.1 or v7.2.1 go to the stores, never a nightly, next, preview or development build.`);
  const release = await (await api(`releases/tags/${encodeURIComponent(tag)}`, { missing: `There is no published release for the tag ${tag} (a draft does not count).` })).json();
  if (release.tag_name !== tag) throw new Stop(`GitHub answered with the release ${release.tag_name} instead of ${tag}.`);
  if (release.draft !== false || !release.published_at) throw new Stop(`The release ${tag} is a draft.`);
  if (release.prerelease !== false) throw new Stop(`The release ${tag} is marked as a pre-release.`);
  const commit = await commitOf(api, tag);
  if (sha && sha !== commit) throw new Stop(`The tag ${tag} stands on ${commit}, but this run was started on ${sha}: the tag was moved.`);
  const { status } = await (await api(`compare/main...${commit}?per_page=1`)).json();
  if (status !== 'identical' && status !== 'behind') throw new Stop(`The release's commit ${commit} is not on main (${status}).`);
  const inPackage = JSON.parse(await fileAt(api, commit, 'package.json')).version;
  if (inPackage !== version) throw new Stop(`package.json of the release says ${inPackage}, the tag ${tag}.`);
  return { tag, version, sha: commit, assets: release.assets ?? [], url: release.html_url };
}

/** The one file of a release that has exactly this name, with the SHA-256 GitHub keeps of it. */
export function assetOf(release, name) {
  const found = release.assets.filter((a) => a.name === name);
  if (found.length !== 1) throw new Stop(`The release ${release.tag} holds ${found.length || 'no'} file${found.length > 1 ? 's' : ''} named ${name}.`);
  const [asset] = found;
  if (asset.state !== 'uploaded' || !(asset.size > 0)) throw new Stop(`${name} was not uploaded completely.`);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? '')?.[1];
  if (!sha256) throw new Stop(`GitHub names no SHA-256 for ${name}.`);
  return { id: asset.id, name, size: asset.size, sha256 };
}

export const sha256Of = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Fetches a release's file into `dir`; what does not match GitHub's SHA-256 is never written. */
export async function download(api, asset, dir, { expected } = {}) {
  if (expected && expected !== asset.sha256) throw new Stop(`${asset.name} is no longer the file that was checked before (SHA-256 ${asset.sha256}, checked: ${expected}).`);
  const bytes = Buffer.from(await (await api(`releases/assets/${asset.id}`, { accept: 'application/octet-stream' })).arrayBuffer());
  const hash = sha256Of(bytes);
  if (bytes.length !== asset.size || hash !== asset.sha256) throw new Stop(`${asset.name} arrived damaged: SHA-256 ${hash}, GitHub names ${asset.sha256}.`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, asset.name);
  fs.writeFileSync(file, bytes);
  return file;
}

/** The release this run is about, from the runner's environment. */
export async function thisRelease(env = process.env) {
  const plan = planOf({ event: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, mode: env.MODE, tag: env.TAG?.trim() });
  const api = github({ repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN });
  const release = await checkRelease(api, plan.tag, { sha: plan.access ? env.GITHUB_SHA : undefined });
  return { plan, api, release };
}

async function main([action, kind, dir]) {
  if (action === 'plan') {
    const { plan, release } = await thisRelease();
    good(`${release.tag}: stable release, commit ${release.sha} is on main, package.json says ${release.version}`);
    if (!plan.access) notice('Started from main: only the release\'s files are checked, the store is not asked. For that, start the run from the tag.');
    output({ mode: plan.mode, access: plan.access, tag: release.tag, version: release.version, sha: release.sha });
    summary(`### Release ${release.tag}\n\n${table([['Mode', plan.mode], ['Store access', plan.access ? 'yes, after the approval' : 'no (started from main)'], ['Release', release.url], ['Commit', release.sha]])}`);
    return 0;
  }
  if (action === 'download' && ASSETS[kind] && dir) {
    const { api, release } = await thisRelease();
    const asset = assetOf(release, ASSETS[kind](release.version));
    const file = await download(api, asset, dir, { expected: process.env.EXPECTED_SHA256 });
    good(`${asset.name}, ${asset.size} bytes, SHA-256 ${asset.sha256} as GitHub names it`);
    output({ file, sha256: asset.sha256 });
    return 0;
  }
  console.error(`usage: release.mjs plan | download <${Object.keys(ASSETS).join('|')}> <dir>`);
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
