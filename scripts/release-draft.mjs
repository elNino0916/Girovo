// The draft of a stable release on GitHub (docs/release-on-github.md).
//
//   node scripts/release-draft.mjs plan           may this commit become a release? Before anything is built
//   node scripts/release-draft.mjs files <dir>    are these the release's nine files?
//   node scripts/release-draft.mjs create <dir>   the draft, with the nine files in <dir>
//
// `create` never publishes, and never changes or replaces a release that is
// there. Publishing stays a click of a person: it starts both stores'
// workflows, and GitHub starts none for what its own token publishes.
//
// Environment: GITHUB_REPOSITORY, GITHUB_SHA; GITHUB_TOKEN (plan: reads) and
// GH_TOKEN (create: GitHub's own command line, contents: write).

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { notesOf } from './stores/aab.mjs';
import { github, sha256Of, stableVersion } from './stores/release.mjs';
import { Stop, good, notice, run, summary } from './stores/report.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const notesFile = (version) => `docs/release-notes/${version}.md`;

/** The files of a stable release, all nine. */
export const filesOf = (version) => [
  ...['Setup.exe', 'Setup.exe.blockmap', 'Updater.exe', 'x86_64.AppImage', 'amd64.deb', 'android.apk', 'play.aab'].map((end) => `Girovo-${version}-${end}`),
  'girovo-update.json', 'girovo-update.json.sig',
];

/** The version this checkout would release, with its notes; throws when something is missing. */
export function releaseOf(root = ROOT) {
  const read = (file, what) => {
    const at = path.join(root, file);
    if (!fs.existsSync(at)) throw new Stop(`${file} is missing: ${what}`);
    return fs.readFileSync(at, 'utf8');
  };
  const { version } = JSON.parse(read('package.json', 'no version.'));
  if (stableVersion(version) !== version) throw new Stop(`package.json says ${version}, which is no stable version.`);
  const notes = read(notesFile(version), 'the text of the release, which the app shows under "Was ist neu".').trim();
  if (!notes) throw new Stop(`${notesFile(version)} is empty.`);
  const play = `android/store/whats-new-${version}.txt`;
  notesOf(read(play, 'the notes for Google Play.'), play);
  return { version, notes };
}

/** Throws when `version` has a tag already: it was released, or is about to be. */
export async function checkUnused(api, version) {
  for (const tag of [version, `v${version}`]) {
    const refs = await (await api(`git/matching-refs/tags/${tag}`)).json();
    if (refs.some((r) => r.ref === `refs/tags/${tag}`)) throw new Stop(`There is a tag ${tag} already. Raise the version in package.json on main first.`);
  }
}

/**
 * Throws unless `dir` holds the nine files and nothing else, and the update
 * manifest is signed with the stable key and describes just these files.
 * Returns their SHA-256 by name.
 */
export async function checkFiles(dir, version, keys) {
  // Loaded here: `plan` runs before npm ci, and these need its packages.
  const { verifyManifest } = await import('../mobile/updates/update-trust.ts');
  keys ??= (await import('../mobile/updates/update-keys.ts')).TRUSTED_KEYS;
  const want = filesOf(version).sort();
  const have = fs.readdirSync(dir).sort();
  const missing = want.filter((n) => !have.includes(n));
  const extra = have.filter((n) => !want.includes(n));
  if (missing.length || extra.length) throw new Stop(`The release is not complete.${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}${extra.length ? ` Not part of it: ${extra.join(', ')}.` : ''}`);
  const bytes = (name) => fs.readFileSync(path.join(dir, name));
  const signer = verifyManifest(bytes('girovo-update.json'), bytes('girovo-update.json.sig').toString('utf8'), keys);
  if (signer !== 'stable') throw new Stop(`girovo-update.json is signed with ${signer ? `the ${signer} key` : 'no key of Girovo\'s'}, not with the stable one.`);
  const manifest = JSON.parse(bytes('girovo-update.json').toString('utf8'));
  if (manifest.version !== version || manifest.tag !== version || manifest.channel !== 'stable') throw new Stop(`girovo-update.json is for ${manifest.version} (${manifest.channel}), tag ${manifest.tag}.`);
  const kinds = manifest.files.map((f) => f.kind).sort().join();
  if (kinds !== 'apk,appimage,deb,setup') throw new Stop(`girovo-update.json names ${kinds || 'no files'}; a release has apk, appimage, deb and setup.`);
  const hashes = Object.fromEntries(want.map((name) => [name, sha256Of(bytes(name))]));
  for (const f of [...manifest.files, manifest.files.find((x) => x.kind === 'setup').blockmap, manifest.updater]) {
    if (!f) throw new Stop('girovo-update.json names no blockmap or no update program.');
    if (hashes[f.name] !== f.sha256) throw new Stop(`girovo-update.json describes another ${f.name}.`);
  }
  return hashes;
}

/** What GitHub holds of the draft against the files here; null when it is the same. */
export function uploadProblem(assets, hashes) {
  const there = Object.fromEntries(assets.map((a) => [a.name, a.digest]));
  const wrong = Object.keys(hashes).filter((name) => there[name] !== `sha256:${hashes[name]}`);
  return wrong.length || assets.length !== Object.keys(hashes).length ? `GitHub does not hold the files as they were built: ${wrong.join(', ') || 'there are more than expected'}.` : null;
}

function gh(args) {
  const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.error) throw new Error('GitHub\'s command line (gh) could not be started', { cause: r.error });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${r.stderr.trim().slice(0, 600)}`);
  return r.stdout;
}

/** Makes the draft. `call` is gh, another function in tests. */
export function createDraft({ dir, version, sha, repo, hashes, call = gh, root = ROOT }) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Stop('No commit to release (GITHUB_SHA).');
  const same = () => call(['api', '--paginate', `repos/${repo}/releases?per_page=100`, '--jq', '.[] | [.tag_name, .draft, .html_url] | @tsv'])
    .split('\n').map((l) => l.trim().split('\t')).filter(([tag]) => stableVersion(tag) === version);
  const [there] = same();
  if (there) throw new Stop(`There is a ${there[1] === 'true' ? 'draft' : 'release'} for ${version} already: ${there[2]} It is not touched. To make the draft anew, delete the old one on GitHub and run this job again.`);
  call(['release', 'create', version, '--repo', repo, '--draft', '--target', sha, '--title', `Girovo ${version}`,
    '--notes-file', path.join(root, notesFile(version)), ...Object.keys(hashes).map((name) => path.join(dir, name))]);
  const assets = JSON.parse(call(['release', 'view', version, '--repo', repo, '--json', 'assets'])).assets;
  const problem = uploadProblem(assets, hashes);
  if (problem) throw new Stop(`${problem} The draft is not complete: delete it on GitHub and run this job again.`);
  return same()[0]?.[2] ?? `https://github.com/${repo}/releases`;
}

async function main([action, dir]) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_TOKEN: token } = process.env;
  if (action === 'plan') {
    const { version } = releaseOf();
    await checkUnused(github({ repo, token }), version);
    good(`${version} can be released: its notes are there, and no tag has that number yet`);
    return 0;
  }
  if (action === 'files' && dir) {
    const { version } = releaseOf();
    good(`all ${Object.keys(await checkFiles(dir, version)).length} files of ${version} are there, as the signed update manifest describes them`);
    return 0;
  }
  if (action === 'create' && dir) {
    const { version } = releaseOf();
    const hashes = await checkFiles(dir, version);
    good(`all ${Object.keys(hashes).length} files are there, as the signed update manifest describes them`);
    const url = createDraft({ dir, version, sha, repo, hashes });
    notice(`The draft of Girovo ${version} is ready. Nobody else sees it until you publish it.`);
    summary(`### Entwurf für Girovo ${version} ist fertig\n\n[Entwurf öffnen](${url}), ansehen und **Publish release** anklicken. Erst das veröffentlicht. Danach warten *Google Play* und *Microsoft Store* auf ihre Freigabe.\n\n${Object.entries(hashes).map(([name, hash]) => `- \`${name}\` \`${hash}\``).join('\n')}`);
    return 0;
  }
  console.error('usage: release-draft.mjs plan | files <dir> | create <dir>');
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
