// What the store workflows say and where: the log, and the run's summary page
// (docs/store-releases.md). Nothing secret gets through: tokens and the
// Store's signed upload addresses are cut out of every line.

import fs from 'node:fs';

/** A reason to stop that the reader can act on; shown without a stack trace. */
export class Stop extends Error {}

/** `text` without tokens (JWTs, Google's access tokens) and without the query of any address, where signatures sit. */
export function redact(text) {
  return String(text)
    .replace(/eyJ[\w-]{5,}\.[\w-]+(\.[\w-]*)?/g, '[token]')
    .replace(/ya29\.[\w.-]+/g, '[token]')
    .replace(/(bearer\s+)[\w.~+/=-]{8,}/gi, '$1[token]')
    .replace(/(https?:\/\/[^\s?"'<>]+)\?[^\s"'<>]+/g, '$1?[…]');
}

// A line starting with "::" is a command to GitHub's runner. What a store
// answers must never become one.
const plain = (text) => redact(text).replace(/\r/g, '').replace(/^(\s*)::/gm, '$1: :');
const oneLine = (text) => redact(text).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');

export const say = (text) => console.log(plain(text));
export const good = (text) => say(`✓ ${text}`);
const annotate = (kind, mark, text) => (process.env.GITHUB_ACTIONS ? console.log(`::${kind}::${oneLine(text)}`) : say(`${mark} ${text}`));
export const notice = (text) => annotate('notice', '›', text);
export const warn = (text) => annotate('warning', '!', text);

/** Adds Markdown to the run's summary page. */
export function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${redact(markdown)}\n\n`);
}

const cell = (v) => String(v ?? '–').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
/** A two-column table for the summary page. */
export const table = (rows) => ['| | |', '|---|---|', ...rows.map(([k, v]) => `| ${cell(k)} | ${cell(v)} |`)].join('\n');

/** Sets outputs of the step, one line each. */
export function output(values) {
  for (const [key, value] of Object.entries(values)) {
    const line = String(value);
    if (/[\r\n]/.test(line)) throw new Error(`the output ${key} has more than one line`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${line}\n`);
  }
}

/** Runs a script's main and ends with its exit code; a failure is named in the log and on the summary page. */
export async function run(main) {
  try {
    process.exitCode = (await main(process.argv.slice(2))) ?? 0;
  } catch (e) {
    const text = e instanceof Stop ? e.message : `${e.message}${e.cause?.message ? ` (${e.cause.message})` : ''}`;
    if (process.env.GITHUB_ACTIONS) console.log(`::error::${oneLine(text)}`);
    else console.error(`✗ ${plain(text)}`);
    summary(`### ❌ Stopped\n\n${text}`);
    process.exitCode = 1;
  }
}
