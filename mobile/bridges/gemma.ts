// Girovo AI's model on the phone, in the shape the desktop shell gives the
// page (window.electronGemma, types/electron-window.d.ts), so the same code
// plans a question, writes its answer, sorts Sonstiges and cleans names on
// both. Two models can stand behind it:
//
//  - Gemini Nano from generation 4 (lib/nano-ask.ts asksWith), where AICore
//    has it: nothing to download, always "ready" (NanoPlugin.java).
//  - Girovo's own Gemma 4 E2B, downloaded once into the app's storage and run
//    with LiteRT-LM (GemmaPlugin.java): every other phone, and the F-Droid
//    build, which has no AICore.
//
// The own model wins once it is on the phone or loading: who loaded it wanted
// it. While AICore is still fetching Nano the own download is offered too,
// since Nano can take hours and may come too old.

import type { PluginListenerHandle } from '@capacitor/core';
import { msgs } from '../../lib/i18n/index.ts';
import { GirovoGemma, GirovoNano } from '../native';
import * as categories from './categories';
import { NONE, pick } from './gemma-pick.ts';

/** The plugin's state for the page: marked as the own model, its error code put into words. */
function mine(s: GirovoGemmaState): GirovoGemmaState {
  const words = msgs().settings.ask;
  const error = s.error ? (words.aiErrors as Record<string, string>)[s.error] ?? words.aiFailed : undefined;
  return { ...s, error, backend: 'own' };
}

/** The own model as the plugin reports it; a build or phone without it reads as unsupported. */
const own = (): Promise<GirovoGemmaState> => GirovoGemma.state().then(mine, () => NONE);

let last: GirovoGemmaState = NONE;
const listeners = new Set<(s: GirovoGemmaState) => void>();

/** AICore's last answer: asked again only when the page asks, not for every step of a download. */
let nano: Awaited<ReturnType<typeof categories.status>> | null = null;

/** Counts the readings: a slow one that a newer one overtook does not write over it. */
let reading = 0;

async function current(known?: GirovoGemmaState): Promise<GirovoGemmaState> {
  const mine = ++reading;
  const [status, model] = await Promise.all([known && nano ? nano : categories.status(), known ?? own()]);
  if (mine !== reading) return last;
  nano = status;
  last = pick(status, model);
  return last;
}

const tell = (s: GirovoGemmaState) => {
  for (const l of listeners) l(s);
};

const listen = (handle: Promise<PluginListenerHandle>) => void handle.catch(() => undefined);

export function installGemma(): GirovoGemmaBridge {
  // The own model's progress, and AICore's: either can change which model answers.
  listen(GirovoGemma.addListener('state', (s) => void current(mine(s)).then(tell)));
  categories.onStatus((s) => {
    if (s.state !== 'downloading') void current().then(tell);
  });
  // Back in Girovo, from Google Play after an AICore update, say: AICore is asked again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void current().then(tell);
  });
  const act = (run: () => Promise<GirovoGemmaState>) => () =>
    run().then((s) => current(mine(s)), () => current()).then((s) => (tell(s), s));
  return {
    getState: () => current(),
    download: act(() => GirovoGemma.download()),
    cancel: act(() => GirovoGemma.cancel()),
    remove: act(() => GirovoGemma.remove()),
    prompt: async (system, user, maxTokens, json = false) => {
      const now = last.state === 'ready' ? last : await current();
      if (now.state !== 'ready' || (now.unavailable && !now.standIn)) return null;
      const asked = now.backend === 'nano' || now.standIn
        ? GirovoNano.prompt({ system, text: user, maxTokens, json })
        : GirovoGemma.prompt({ system, user, maxTokens, json });
      const text = (await asked.then((r) => r.text, () => null))?.trim();
      return text || null;
    },
    onState: (callback) => {
      listeners.add(callback);
      return () => void listeners.delete(callback);
    },
  };
}
