// Brings a stable release's signed app bundle to Google Play's production
// track, through the Google Play Developer API (docs/store-releases.md).
//
// Usage: node scripts/stores/google-play.mjs <mode> [<bundle>]
//   check     says what a publish would do. Reads only.
//   status    the releases Google Play has, and how far they are. Reads only.
//   publish   uploads the bundle and sends the release to production, for
//             everybody. Google reviews it before it goes out.
//
// "Reads only" is held here, not promised: api() lets nothing but GET through
// unless the mode is publish. Google's read calls for tracks and bundles sit
// inside an "edit", and opening one is a write, so check and status use the
// two that need none: a track's releases and a bundle's generated APKs.
//
// Environment: GOOGLE_PLAY_TOKEN (a short-lived access token from
// google-github-actions/auth, scope androidpublisher), EXPECTED_SHA256 (the
// bundle as the job before checked it), and what release.mjs reads.

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { APP_ID, checkManifest, manifestOf, notesFor, versionCodeOf } from './aab.mjs';
import { MODES, sha256Of, thisRelease } from './release.mjs';
import { Stop, good, notice, run, say, summary, table, warn } from './report.mjs';

const HOST = 'https://androidpublisher.googleapis.com';
const APP = `androidpublisher/v3/applications/${APP_ID}`;
const TRACK = 'production';
const TRACKS = [TRACK, 'beta', 'alpha', 'internal'];

const STATES = {
  DRAFT: 'draft',
  NOT_SENT_FOR_REVIEW: 'ready, not sent for review',
  IN_REVIEW: 'in Google\'s review',
  APPROVED_NOT_PUBLISHED: 'approved, waiting to be published by hand in the Play Console',
  NOT_APPROVED: 'rejected by Google',
  PUBLISHED: 'published',
  QUEUED: 'queued for review',
};
const DONE = ['IN_REVIEW', 'APPROVED_NOT_PUBLISHED', 'PUBLISHED', 'QUEUED'];
export const stateText = (state) => STATES[state] ?? state;

class ApiError extends Error {
  constructor(what, status, detail) {
    super(`Google Play, ${what}: ${status ? `HTTP ${status}` : 'no answer'}${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

/**
 * Google Play's API. Reads are tried again when Google stumbles; writes never
 * are, as nobody could tell whether the first one counted.
 */
export function api({ token, write = false, fetch = globalThis.fetch, pause = 3000 }) {
  if (!token) throw new Stop('There is no access token for Google Play (GOOGLE_PLAY_TOKEN).');
  return async (method, path, { what, body, type = 'application/json', timeout = 120_000 } = {}) => {
    if (method !== 'GET' && !write) throw new Error(`refused: ${method} ${path} would change something, and this run may only read`);
    for (let attempt = 1; ; attempt++) {
      let answer;
      let text;
      try {
        answer = await fetch(`${HOST}/${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': type } : {}) },
          body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
          signal: AbortSignal.timeout(timeout),
        });
        text = await answer.text();
      } catch (e) {
        if (method === 'GET' && attempt < 3) {
          await new Promise((r) => setTimeout(r, pause * attempt));
          continue;
        }
        throw new ApiError(what, 0, e.message);
      }
      if (method === 'GET' && (answer.status >= 500 || answer.status === 429) && attempt < 3) {
        await new Promise((r) => setTimeout(r, pause * attempt));
        continue;
      }
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        // An answer that is no JSON is an error page; its status says enough.
      }
      if (!answer.ok) throw new ApiError(what, answer.status, json.error?.message);
      return json;
    }
  };
}

/** What Google Play has, without opening an edit. */
export async function readStore(call, versionCode) {
  const releases = [];
  for (const track of TRACKS) {
    try {
      const { releases: list = [] } = await call('GET', `${APP}/tracks/${track}/releases`, { what: `the releases of ${track}` });
      for (const r of list) {
        releases.push({
          track,
          name: r.releaseName ?? '',
          state: String(r.releaseLifecycleState ?? 'unknown').replace(/^RELEASE_LIFECYCLE_STATE_/, ''),
          codes: (r.activeArtifacts ?? []).map((a) => Number(a.versionCode)),
        });
      }
    } catch (e) {
      // A testing track the app has never used; production has to answer.
      if (track === TRACK || e.status !== 404) throw e;
    }
  }
  let known = releases.some((r) => r.codes.includes(versionCode));
  if (!known) {
    // Google keeps every bundle ever uploaded, also one that no track shows any more.
    try {
      await call('GET', `${APP}/generatedApks/${versionCode}`, { what: `the bundle ${versionCode}` });
      known = true;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  return { releases, known };
}

/**
 * What to do with a version code, given what Google Play has: `publish`;
 * `done`, when it is in production or on its way; or `stop`, with the reason.
 */
export function decide({ releases, known }, versionCode) {
  const production = releases.filter((r) => r.track === TRACK);
  const own = production.find((r) => r.codes.includes(versionCode));
  if (own) {
    return DONE.includes(own.state)
      ? { action: 'done', why: `Version code ${versionCode} is already in production: ${stateText(own.state)}.` }
      : { action: 'stop', why: `Version code ${versionCode} is already in production, but ${stateText(own.state)}. See to it in the Play Console.` };
  }
  if (known) return { action: 'stop', why: `Google Play already has a bundle with version code ${versionCode}, uploaded by hand or for a test track. It can't be uploaded twice: release that one in the Play Console.` };
  const highest = Math.max(0, ...production.flatMap((r) => r.codes));
  if (highest >= versionCode) return { action: 'stop', why: `Production already has the higher version code ${highest}; ${versionCode} can't replace it.` };
  const open = production.find((r) => r.state !== 'PUBLISHED');
  if (open) return { action: 'stop', why: `Another release (${open.name || open.codes.join(', ')}) is in production's way: ${stateText(open.state)}. Finish or discard it in the Play Console first.` };
  return { action: 'publish', why: `Version code ${versionCode} is new, production is at ${highest || 'nothing yet'}.` };
}

/** What in the production track, as an edit shows it, a new release would throw away unseen; null when nothing. */
export function trackProblem(track, versionCode) {
  for (const r of track.releases ?? []) {
    if (r.status !== 'completed') return `The production track holds a release that is "${r.status}" (${r.name ?? (r.versionCodes ?? []).join(', ')}): a rollout in steps, a halted one or a draft. Finish or discard it in the Play Console first.`;
    if ((r.versionCodes ?? []).length > 1) return `The release in production consists of several bundles (${r.versionCodes.join(', ')}); replacing them is a decision for the Play Console.`;
    if ((r.versionCodes ?? []).some((c) => Number(c) >= versionCode)) return `Production is already at version code ${Math.max(...r.versionCodes.map(Number))}.`;
  }
  return null;
}

/**
 * Uploads the bundle and releases it to production, in one edit: until its
 * commit nothing of it counts, and an edit that fails before is discarded.
 */
export async function publish(call, { bytes, sha256, version, versionCode, notes }) {
  const { id } = await call('POST', `${APP}/edits`, { what: 'opening an edit', body: {} });
  const edit = `${APP}/edits/${id}`;
  let committing = false;
  try {
    const { bundles = [] } = await call('GET', `${edit}/bundles`, { what: 'the uploaded bundles' });
    if (bundles.some((b) => b.versionCode === versionCode)) throw new Stop(`Google Play already has a bundle with version code ${versionCode}.`);
    const before = await call('GET', `${edit}/tracks/${TRACK}`, { what: 'the production track' });
    const problem = trackProblem(before, versionCode);
    if (problem) throw new Stop(problem);

    const uploaded = await call('POST', `upload/${edit}/bundles?uploadType=media`, { what: 'uploading the bundle', body: bytes, type: 'application/octet-stream', timeout: 900_000 });
    if (uploaded.versionCode !== versionCode || uploaded.sha256?.toLowerCase() !== sha256) throw new Stop(`Google Play received another bundle than was sent: version code ${uploaded.versionCode}, SHA-256 ${uploaded.sha256}.`);
    good(`bundle uploaded, version code ${versionCode}, SHA-256 confirmed by Google`);

    await call('PUT', `${edit}/tracks/${TRACK}`, {
      what: 'the release in production',
      body: { track: TRACK, releases: [{ name: version, versionCodes: [String(versionCode)], status: 'completed', releaseNotes: notes }] },
    });
    await call('POST', `${edit}:validate`, { what: 'Google\'s check of the release' });
    good('release put together and accepted by Google\'s check');

    committing = true;
    // Without this, Google would withdraw changes that are in review and send everything anew.
    await call('POST', `${edit}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`, { what: 'sending the release', timeout: 300_000 });
    good('release sent to Google');
  } catch (e) {
    // No answer to the commit, or a stumble of Google's: it may have counted.
    if (committing && !(e.status >= 400 && e.status < 500)) {
      throw new Error(`${e.message}. Whether the release was sent is not known. Look with the mode "status" or in the Play Console before trying again.`, { cause: e });
    }
    try {
      await call('DELETE', edit, { what: 'discarding the edit' });
      say('› the edit was discarded, nothing changed in Google Play');
    } catch (again) {
      warn(`The open edit could not be discarded (${again.message}). It was never sent and expires on its own.`);
    }
    throw e;
  }
}

const list = (releases) => (releases.length
  ? ['| Track | Release | Version code | State |', '|---|---|---|---|', ...releases.map((r) => `| ${r.track} | ${r.name.replace(/\|/g, '\\|') || '–'} | ${r.codes.join(', ')} | ${stateText(r.state)} |`)].join('\n')
  : 'Google Play shows no releases.');

async function main([mode, file]) {
  if (!MODES.includes(mode) || (mode !== 'status' && !file)) {
    console.error(`usage: google-play.mjs status | check <bundle> | publish <bundle>`);
    return 2;
  }
  const { plan, api: github, release } = await thisRelease();
  if (plan.mode !== mode || !plan.access) throw new Stop(`This run is a "${plan.mode}"${plan.access ? '' : ' without store access'}, not a "${mode}".`);
  const versionCode = versionCodeOf(release.version);
  const call = api({ token: process.env.GOOGLE_PLAY_TOKEN, write: mode === 'publish' });

  const store = await readStore(call, versionCode);
  good('signed in to Google Play; the app\'s releases can be read');
  for (const r of store.releases) say(`  ${r.track}: ${r.name || '–'} (${r.codes.join(', ')}), ${stateText(r.state)}`);
  const decision = decide(store, versionCode);

  if (mode === 'status') {
    summary(`### Google Play\n\n${list(store.releases)}`);
    const own = store.releases.find((r) => r.track === TRACK && r.codes.includes(versionCode));
    if (own?.state === 'NOT_APPROVED') throw new Stop(`Google rejected ${release.version}. The reason is in the Play Console and in Google's mail.`);
    notice(own ? `${release.version} in production: ${stateText(own.state)}.` : `${release.version} is not in production.`);
    return 0;
  }

  const bytes = fs.readFileSync(file);
  const sha256 = sha256Of(bytes);
  if (sha256 !== process.env.EXPECTED_SHA256) throw new Stop(`This is not the bundle that was checked before (SHA-256 ${sha256}).`);
  checkManifest(manifestOf(file), release.version);
  const notes = await notesFor(github, release);

  const facts = [['Release', `${release.version} (${versionCode})`], ['Track', TRACK], ['SHA-256', `\`${sha256}\``]];
  if (mode === 'check') {
    const verdict = { publish: 'It would be uploaded and sent to production.', done: 'Nothing would happen.', stop: 'It would stop.' }[decision.action];
    summary(`### Google Play: check only, nothing was changed\n\n${table([...facts, ['A publish now', `${verdict} ${decision.why}`]])}\n\n${list(store.releases)}`);
    if (decision.action === 'stop') throw new Stop(decision.why);
    notice(`Check only, nothing was changed. A publish now: ${verdict} ${decision.why}`);
    return 0;
  }

  if (decision.action === 'stop') throw new Stop(decision.why);
  if (decision.action === 'done') {
    notice(`${decision.why} Nothing was uploaded.`);
    summary(`### Google Play: nothing to do\n\n${decision.why}`);
    return 0;
  }
  say(`› ${decision.why}`);
  await publish(call, { bytes, sha256, version: release.version, versionCode, notes });

  // It is sent; a stumble while looking must not make the run look failed.
  let state;
  for (let i = 0; i < 10 && !state; i++) {
    if (i) await new Promise((r) => setTimeout(r, 30_000));
    try {
      state = (await readStore(call, versionCode)).releases.find((r) => r.track === TRACK && r.codes.includes(versionCode))?.state;
    } catch (e) {
      say(`› ${e.message}`);
    }
  }
  if (!state) warn('The release was sent, but Google Play does not show it yet. Look again later with the mode "status".');
  summary(`### ✅ Google Play: ${release.version} sent to production\n\n${table([...facts, ['State', state ? stateText(state) : 'sent, not shown yet'], ...notes.map((n) => [`Notes ${n.language}`, n.text])])}\n\nGoogle reviews a release before it goes out. A run with the mode \`status\` shows how far it is.`);
  if (state === 'NOT_APPROVED') throw new Stop(`Google rejected ${release.version}. The reason is in the Play Console.`);
  if (state) notice(`${release.version} in production: ${stateText(state)}.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
