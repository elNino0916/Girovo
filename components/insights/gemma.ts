'use client';

// Girovo AI's model: the desktop shell's Gemma (src-tauri/src/gemma.rs) and,
// on a phone, Gemini Nano 4 or Girovo's own download (mobile/bridges/gemma.ts),
// both as window.electronGemma. Absent in a browser and in older shells: then
// nothing here answers and the page asks as before (the built-in model reads
// the question, the templates say the answer).

import { useEffect, useState } from 'react';

export type GemmaState = GirovoGemmaState;

const bridge = () => (typeof window === 'undefined' ? undefined : window.electronGemma);

/** The model as it stands; null where there is none (a browser, an older shell). */
export function useGemma(): GemmaState | null {
  const [state, setState] = useState<GemmaState | null>(null);
  useEffect(() => {
    const g = bridge();
    if (!g) return;
    let live = true;
    void g.getState().then((s) => live && setState(s)).catch(() => undefined);
    const off = g.onState((s) => live && setState(s));
    return () => {
      live = false;
      off();
    };
  }, []);
  return state;
}

/**
 * Whether this model also sorts Sonstiges: the desktop's, and a phone's own
 * download. A phone with Gemini Nano has Nano's own category guesses
 * (mobile/server/categories.ts).
 */
export const gemmaWorks = (s: GemmaState | null): boolean => !!s?.supported && s.backend !== 'nano' && !s.standIn;

/** Whether this model cleans names: every one that answers, Gemini Nano 4 on a phone included. */
export const gemmaCleansNames = (s: GemmaState | null): boolean => !!s?.supported;

/** Whether Gemma can answer now: loaded, and not given up on for this run (it would not start here) unless Gemini Nano stands in. */
export const gemmaUsable = (s: GemmaState | null): boolean => s?.state === 'ready' && (!s.unavailable || !!s.standIn);

/** Gemma's answer to one prompt, or null (not there, not ready, failed): the caller falls back. */
export async function gemmaPrompt(system: string, user: string, maxTokens: number, json = false): Promise<string | null> {
  const g = bridge();
  if (!g) return null;
  try {
    // json: the server holds Gemma to a JSON object (the planner, lib/ask-planner.ts).
    return await g.prompt(system, user, maxTokens, json);
  } catch {
    return null;
  }
}
