// What the Analyse shows right now, for a module that draws a tile in it
// (lib/contracts/host.ts "tile.analysis", girovo.budgets). The Analyse puts
// it up while it is on screen (components/Analysis.tsx); what Girovo answers
// a module reads it from here (ModuleBroker.tsx).

import type { CategoryId } from '@/lib/categories';
import type { AnalysisView, HostBudgetField, HostBudgets } from '@/lib/contracts/host';

export type AnalysisLink = {
  view: AnalysisView;
  /** The budgets against the month on view. */
  budgets(): HostBudgets;
  /** Every category that can have a budget, with what a month spends there on average. */
  form(): { currency: string; max: number; fields: HostBudgetField[]; sessionOnly: boolean };
  /** Opens a category's bookings of the period on view. */
  show(category: CategoryId): void;
  /** Turns to a month; false for one that is not on offer. */
  showMonth(month: string): boolean;
};

let read: (() => AnalysisLink | null) | null = null;

/** Put up by the Analyse while it is mounted: `now` answers what it shows, or null while it shows nothing. The answer takes it down again. */
export function setAnalysisLink(now: () => AnalysisLink | null): () => void {
  read = now;
  return () => {
    if (read === now) read = null;
  };
}

export const analysisLink = (): AnalysisLink | null => read?.() ?? null;
