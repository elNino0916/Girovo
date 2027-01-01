// Brings a stable release's MSIX to the Microsoft Store with Microsoft's own
// Store Developer CLI (docs/store-releases.md).
//
// Usage (on Windows):
//   node scripts/stores/microsoft-store.mjs install <dir>       fetch the CLI (its SHA-256 is pinned)
//   node scripts/stores/microsoft-store.mjs check [<package>]   says what a publish would do. Reads only.
//   node scripts/stores/microsoft-store.mjs status              how far the last submission is. Reads only.
//   node scripts/stores/microsoft-store.mjs publish <package>   submits the package, for everybody.
//
// `msstore publish` deletes a pending submission without asking, and
// --noCommit creates a draft all the same: neither is a dry run. So check and
// status never call it (cli() refuses), and publish calls it only after it has
// seen, right before, that no submission is open. This script deletes none.
// The CLI starts from the last published submission: descriptions, prices,
// markets and screenshots are carried over, only the package is replaced.
//
// The sign-in is GitHub's OIDC token as a client assertion, no secret. GitHub's
// tokens live minutes, so every call of the CLI gets a new one, in its
// environment alone.
//
// Environment: MSSTORE_CLI (msstore.exe), MSSTORE_TENANT_ID, MSSTORE_CLIENT_ID,
// MSSTORE_SELLER_ID, MSSTORE_PRODUCT_ID, GitHub's ACTIONS_ID_TOKEN_REQUEST_*,
// EXPECTED_SHA256, WATCH_MINUTES, and what release.mjs reads.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FAMILY, IDENTITY, checkPackage, msixVersion } from './msix.mjs';
import { MODES, sha256Of, thisRelease } from './release.mjs';
import { Stop, good, notice, redact, run, say, summary, table, warn } from './report.mjs';

export const CLI = {
  version: 'v0.4.5',
  file: 'MSStoreCLI-win-x64.zip',
  sha256: 'a47aac4fc8e48ea7a46d9ac6e99988a881000eb9750ecdc9632b90cd05389060',
};
const AUDIENCE = 'api://AzureADTokenExchange';
/** What may run in every mode: none of these changes anything in the Store. */
const READS = ['reconfigure', 'settings', 'apps get', 'submission get'];
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fetches the CLI, held to the pinned hash. Returns the path of msstore.exe. */
export async function install(dir) {
  const url = `https://github.com/microsoft/msstore-cli/releases/download/${CLI.version}/${CLI.file}`;
  const answer = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!answer.ok) throw new Error(`${url}: HTTP ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  const hash = sha256Of(bytes);
  if (hash !== CLI.sha256) throw new Stop(`${CLI.file} is not the Store CLI this workflow expects (SHA-256 ${hash}).`);
  fs.mkdirSync(dir, { recursive: true });
  const archive = path.join(dir, CLI.file);
  fs.writeFileSync(archive, bytes);
  const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', dir], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`the Store CLI could not be unpacked: ${r.stderr || r.error?.message}`);
  fs.rmSync(archive);
  return path.join(dir, 'msstore.exe');
}

/** A fresh OIDC token of this job. Only a job with `id-token: write` gets one. */
export async function assertion({ env = process.env, fetch = globalThis.fetch } = {}) {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw new Stop('GitHub gives this job no OIDC token (permission id-token: write).');
  for (let attempt = 1; ; attempt++) {
    try {
      const answer = await fetch(`${env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(AUDIENCE)}`, {
        headers: { authorization: `bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
        signal: AbortSignal.timeout(30_000),
      });
      const { value } = answer.ok ? await answer.json() : {};
      if (!value) throw new Error(`HTTP ${answer.status}`);
      if (env.GITHUB_ACTIONS) console.log(`::add-mask::${value}`);
      return value;
    } catch (e) {
      if (attempt === 3) throw new Error('GitHub gave no OIDC token', { cause: e });
      await pause(2000 * attempt);
    }
  }
}

/** The environment the CLI runs in: this one without the job's own tokens and secrets. */
export function cliEnv(token, env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) if (!/^(ACTIONS_|GITHUB_TOKEN$|GH_TOKEN$|MSSTORE_|EXPECTED_)/i.test(key)) out[key] = value;
  return { ...out, MSSTORE_CLIENT_ASSERTION: token };
}

/** The Store CLI as a function; everything but READS is refused unless `write`. */
export function cli({ exe, write = false, token = assertion, command = [] }) {
  return async (args, { timeout = 300_000 } = {}) => {
    const reads = READS.some((r) => args.slice(0, r.split(' ').length).join(' ') === r);
    if (!reads && !(write && args[0] === 'publish')) throw new Error(`refused: msstore ${args.slice(0, 2).join(' ')} is not for this run`);
    const env = cliEnv(await token());
    return new Promise((resolve, reject) => {
      const child = spawn(exe, [...command, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), timeout);
      child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
      child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
      child.on('error', (e) => (clearTimeout(timer), reject(new Error('the Store CLI could not be started', { cause: e }))));
      child.on('close', (status, signal) => (clearTimeout(timer), resolve({ status, signal, out, err })));
    });
  };
}

// The CLI draws its progress again and again; each line is worth reading once.
const lines = (text) => [...new Set(text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean))];
const told = (r) => redact(lines(`${r.err}\n${r.out}`).slice(-8).join(' · ') || (r.signal ? 'it took too long' : `exit ${r.status}`));

async function json(call, args) {
  const r = await call(args);
  const start = r.out.indexOf('{');
  if (r.status !== 0 || start < 0) throw new Error(`The Store did not answer "${args.slice(0, 2).join(' ')}": ${told(r)} If the sign-in worked, the Entra app probably lacks the role Manager (Windows) in Partner Center.`);
  try {
    return JSON.parse(r.out.slice(start));
  } catch {
    // The text itself stays out: it holds the submission's signed upload address.
    throw new Error(`The Store's answer to "${args.slice(0, 2).join(' ')}" can't be read.`);
  }
}

/**
 * Why a sign-in failed, asked of Entra itself: the CLI only says that it did.
 * The access token, should there be one, is dropped.
 */
export async function whyNot({ tenant, client, token = assertion, fetch = globalThis.fetch }) {
  try {
    const answer = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: client,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: await token(),
        scope: 'https://manage.devcenter.microsoft.com/.default',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (answer.ok) return 'Entra accepts GitHub\'s token, so it is not the federated credential: look at the Entra app\'s role in Partner Center and at the seller ID.';
    const { error_description: text } = await answer.json();
    return `Entra says: ${text?.split(/\r?\n/)[0].replace(/\s*Trace ID:.*/, '') ?? `HTTP ${answer.status}`}`;
  } catch (e) {
    return `Entra could not be asked (${e.message}).`;
  }
}

/** Signs the CLI in. */
export async function signIn(call, { tenant, client, seller, why = whyNot }) {
  for (const [name, value] of Object.entries({ MSSTORE_TENANT_ID: tenant, MSSTORE_CLIENT_ID: client, MSSTORE_SELLER_ID: seller })) if (!value) throw new Stop(`The secret ${name} is missing.`);
  const r = await call(['reconfigure', '--tenantId', tenant, '--sellerId', seller, '--clientId', client, '--clientAssertion']);
  if (r.status !== 0) throw new Stop(`The sign-in to Partner Center failed. ${await why({ tenant, client })} The Store CLI: ${lines(`${r.err}\n${r.out}`).at(-1) ?? `exit ${r.status}`}`);
  await call(['settings', '--enableTelemetry', 'false']);
}

/** The app as Partner Center has it, and its open submission or else its last published one. */
export async function readStore(call, product) {
  const app = await json(call, ['apps', 'get', product]);
  if (app.PackageIdentityName !== IDENTITY.name || (app.PackageFamilyName && app.PackageFamilyName !== FAMILY)) throw new Stop(`The Store's product ${product} is ${app.PackageIdentityName}, not ${IDENTITY.name}.`);
  const pending = app.PendingApplicationSubmission?.Id ?? null;
  const published = app.LastPublishedApplicationSubmission?.Id ?? null;
  const submission = pending || published ? await json(call, ['submission', 'get', product]) : null;
  // `submission get` looks the app up again: an open one that came or went in between.
  if (submission && submission.Id !== (pending ?? published)) throw new Stop('The app\'s submissions changed while they were read. Start again.');
  return { pending, published, submission };
}

/** The versions of the packages a submission has, without the ones it removes. */
export const versionsOf = (submission) => (submission?.ApplicationPackages ?? []).filter((p) => p.FileStatus !== 'PendingDelete' && p.Version).map((p) => p.Version);

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

const FAILED = /Failed$|^Canceled$/;
/** States of a submission that was handed in: no draft any more. */
const UNDER_WAY = ['CommitStarted', 'PreProcessing', 'Certification', 'Release', 'PendingPublication', 'Publishing', 'Published'];
// A package just uploaded gets its version only once the Store has read it; its name has it before.
const holds = (submission, version) => versionsOf(submission).includes(version)
  || (submission?.ApplicationPackages ?? []).some((p) => p.FileStatus !== 'PendingDelete' && p.FileName === packageName(version));
const packageName = (version) => `Girovo-${version.replace(/\.0$/, '')}-x64.msix`;

/** What to do with a version, given what the Store has: `publish`, `done` or `stop`, with the reason. */
export function decide({ pending, published, submission }, version) {
  const state = submission?.Status;
  if (pending) {
    if (holds(submission, version) && UNDER_WAY.includes(state)) return { action: 'done', why: `${version} is already submitted: ${state}.` };
    return { action: 'stop', why: `The Store has an open submission (${state ?? 'state unknown'}). It is never deleted or replaced from here: finish or delete it in Partner Center, then start this run again.` };
  }
  if (!published) return { action: 'stop', why: 'The app has no published submission yet. The first one has to be made in Partner Center.' };
  const versions = versionsOf(submission);
  if (!versions.length) return { action: 'stop', why: 'The published submission names no package version to compare with.' };
  if (versions.includes(version)) return { action: 'done', why: `${version} is already in the Store.` };
  const highest = versions.toSorted(compareVersions).at(-1);
  if (compareVersions(version, highest) <= 0) return { action: 'stop', why: `The Store already has the higher version ${highest}; ${version} can't replace it.` };
  // Where one of these is missing, the CLI would fill in something of its own instead of keeping what is there.
  const price = submission.Pricing?.PriceId?.trim();
  if (!price || price.toLowerCase() === 'base') return { action: 'stop', why: 'The Store does not name a price the submission API would take back unchanged. Publish this version in Partner Center.' };
  if (!submission.ApplicationCategory || submission.ApplicationCategory === 'NotSet' || !Object.keys(submission.Listings ?? {}).length) return { action: 'stop', why: 'The published submission has no category or no Store listing; the CLI would make one up. Complete it in Partner Center.' };
  return { action: 'publish', why: `${version} is higher than the Store's ${highest}, and no submission is open.` };
}

/** What of a submission must come through a new package unchanged. */
export function metadata(submission) {
  const listings = Object.entries(submission.Listings ?? {}).map(([language, l]) => {
    const { Images = [], ...texts } = l?.BaseListing ?? {};
    return [language, texts, (Images ?? []).map((i) => i.ImageType).sort()];
  }).sort(([a], [b]) => a.localeCompare(b));
  const { ApplicationCategory, Pricing, Visibility, HardwarePreferences } = submission;
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
  return Object.fromEntries(Object.entries({ listings, ApplicationCategory, Pricing, Visibility, HardwarePreferences }).map(([k, v]) => [k, JSON.stringify(sorted(v) ?? null)]));
}

/** Errors, warnings and certification reports of a submission, one line each. */
export function findings(submission) {
  const d = submission?.StatusDetails ?? {};
  return [
    ...(d.Errors ?? []).map((e) => `Error ${e.Code}: ${e.Details}`),
    ...(d.Warnings ?? []).map((e) => `Warning ${e.Code}: ${e.Details}`),
    ...(d.CertificationReports ?? []).map((r) => `Certification report of ${r.Date}: ${r.ReportUrl}`),
  ];
}

function report(title, submission, facts = []) {
  const found = findings(submission);
  for (const f of found) say(`  ${f}`);
  summary(`### ${title}\n\n${table([...facts, ['Submission', submission?.Status ?? 'none'], ['Package versions', versionsOf(submission).join(', ') || '–']])}${found.length ? `\n\n${found.map((f) => `- ${f}`).join('\n')}` : ''}`);
}

/** Submits the package. The Store is read once more right before: nothing may be open at that moment. */
export async function publish(call, product, file, version) {
  const before = await readStore(call, product);
  const decision = decide(before, version);
  if (decision.action !== 'publish') throw new Stop(`Right before the upload: ${decision.why}`);
  const r = await call(['publish', file, '--appId', product, '--uploadTimeout', '1800'], { timeout: 5_400_000 });
  for (const l of lines(r.err)) say(`  ${l}`);
  let after = null;
  for (let i = 0; i < 3 && !after; i++) {
    if (i) await pause(20_000 * i);
    after = await readStore(call, product).catch((e) => void say(`› ${e.message}`));
  }
  if (r.status !== 0) {
    if (after) report('Microsoft Store: the submission failed', after.submission);
    const left = !after ? ' Look in Partner Center whether a submission was left open.' : after.pending ? ` A submission was left open (${after.submission.Status}). Nothing deletes it on its own: see to it in Partner Center before the next try.` : ' No submission was left open.';
    throw new Stop(`The Store CLI did not finish the submission: ${told(r)}.${left}`);
  }
  if (!after) return null;
  if (!holds(after.submission, version)) throw new Stop(`The Store CLI reported success, but the submission does not show ${version}. Look in Partner Center.`);
  const [was, is] = [metadata(before.submission), metadata(after.submission)];
  const changed = Object.keys(was).filter((k) => was[k] !== is[k]);
  if (changed.length) warn(`Not only the package differs from the last submission, also: ${changed.join(', ')}. Compare them in Partner Center.`);
  else good('listings, price, markets, category and visibility are those of the last submission');
  return after.submission;
}

/** Follows a submission until it is through, has failed, or `minutes` are over. */
export async function watch(call, product, submission, minutes, every = 120_000) {
  const until = Date.now() + minutes * 60_000;
  let last = submission;
  while (!(last?.Status === 'Published' || FAILED.test(last?.Status ?? '')) && Date.now() + every < until) {
    await pause(every);
    const now = await readStore(call, product).catch((e) => void say(`› ${e.message}`));
    if (now && now.submission?.Status !== last?.Status) say(`› ${now.submission?.Status}`);
    last = now?.submission ?? last;
  }
  return last;
}

async function main([mode, file]) {
  if (mode === 'install' && file) {
    const exe = await install(path.resolve(file));
    if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `MSSTORE_CLI=${exe}\n`);
    good(`Microsoft Store Developer CLI ${CLI.version}, ${exe}`);
    return 0;
  }
  if (!MODES.includes(mode) || (mode === 'publish' && !file)) {
    console.error('usage: microsoft-store.mjs install <dir> | check [<package>] | status | publish <package>');
    return 2;
  }
  const { plan, release } = await thisRelease();
  if (plan.mode !== mode || !plan.access) throw new Stop(`This run is a "${plan.mode}"${plan.access ? '' : ' without store access'}, not a "${mode}".`);
  const version = msixVersion(release.version);
  if (file) {
    const sha256 = checkPackage(file, release.version);
    if (sha256 !== process.env.EXPECTED_SHA256) throw new Stop(`This is not the package that was built and checked before (SHA-256 ${sha256}).`);
    good(`${path.basename(file)} is the package the build job made`);
  }
  const product = process.env.MSSTORE_PRODUCT_ID;
  if (!product) throw new Stop('The secret MSSTORE_PRODUCT_ID is missing.');
  const call = cli({ exe: process.env.MSSTORE_CLI, write: mode === 'publish' });
  await signIn(call, { tenant: process.env.MSSTORE_TENANT_ID, client: process.env.MSSTORE_CLIENT_ID, seller: process.env.MSSTORE_SELLER_ID });
  const store = await readStore(call, product);
  good('signed in to Partner Center; the app and its submission can be read');
  say(`  ${store.pending ? 'open' : 'published'} submission: ${store.submission?.Status ?? 'none'}, packages ${versionsOf(store.submission).join(', ') || '–'}`);

  if (mode === 'status') {
    report('Microsoft Store', store.submission, [['Open submission', store.pending ? 'yes' : 'no']]);
    if (FAILED.test(store.submission?.Status ?? '')) throw new Stop(`The Store's submission ended with ${store.submission.Status}. ${findings(store.submission).join(' · ')}`);
    notice(`Submission: ${store.submission?.Status ?? 'none'}, packages ${versionsOf(store.submission).join(', ') || '–'}.`);
    return 0;
  }
  const decision = decide(store, version);
  if (mode === 'check') {
    const verdict = { publish: 'It would be submitted.', done: 'Nothing would happen.', stop: 'It would stop.' }[decision.action];
    report('Microsoft Store: check only, nothing was changed', store.submission, [['Version', version], ['A publish now', `${verdict} ${decision.why}`]]);
    if (decision.action === 'stop') throw new Stop(decision.why);
    notice(`Check only, nothing was changed. A publish now: ${verdict} ${decision.why}`);
    return 0;
  }
  if (decision.action === 'stop') throw new Stop(decision.why);
  let submission = store.submission;
  if (decision.action === 'done') notice(`${decision.why} Nothing was uploaded.`);
  else {
    say(`› ${decision.why}`);
    submission = await publish(call, product, path.resolve(file), version);
    good(`${version} submitted`);
  }
  submission = await watch(call, product, submission, Number(process.env.WATCH_MINUTES) || 0);
  const state = submission?.Status;
  report(`Microsoft Store: ${version}`, submission);
  if (FAILED.test(state ?? '')) throw new Stop(`${version} was submitted, but ended with ${state}. ${findings(submission).join(' · ') || 'The reason is in Partner Center.'}`);
  if (state === 'Published') notice(`${version} is in the Store.`);
  else notice(`${version} is submitted: ${state ?? 'state not known yet'}. Certification can take days; a run with the mode "status" shows how far it is.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
