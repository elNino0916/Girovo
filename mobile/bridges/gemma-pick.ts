// Which of the phone's two models answers (mobile/bridges/gemma.ts): kept apart
// from the bridge so it can be tested without the plugins.

import { asksWith } from '../../lib/nano-ask.ts';
import type { NanoStatus } from '../native';

/** No model: nothing to load, nothing that answers. */
export const NONE: GirovoGemmaState = {
  state: 'absent', received: 0, total: 0, partial: 0,
  unavailable: false, gpu: null, warm: false, starting: false, supported: false,
};

const NANO: GirovoGemmaState = { ...NONE, state: 'ready', warm: true, supported: true, backend: 'nano' };

const nanoAnswers = (s: NanoStatus | null) => s?.state === 'available' && asksWith(s.askModel ?? s.model);

/** Which model answers, and how it stands. */
export function pick(nano: NanoStatus | null, model: GirovoGemmaState): GirovoGemmaState {
  if (!model.supported) return nanoAnswers(nano) ? NANO : model;
  // Here but would not start in this run: Nano answers for it, the own model's row (and Löschen) stays.
  if (model.state === 'ready' && model.unavailable && nanoAnswers(nano)) return { ...model, standIn: true };
  // On the phone, or on its way: who loaded it wanted it, and a download needs its row to stop or delete it.
  if (model.state === 'ready' || model.state === 'downloading' || model.partial > 0) return model;
  return nanoAnswers(nano) ? NANO : model;
}
