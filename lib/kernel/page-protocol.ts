// What Girovo's window and its own script inside a module's page frame say
// to each other (page.ts and page-draw.ts). Both ship with the app; a module
// sees neither.

import type { CleanDrawing, PageEventType } from './page-clean.ts';

/** A face of Girovo's own type, as bytes: no address reaches into the frame. */
export type PageFont = { family: 'Girovo UI' | 'Girovo Symbols'; weight: string; style: string; range: string; bytes: ArrayBuffer };

export type PageLook = {
  theme: 'light' | 'dark';
  lang: string;
  /** Amounts are hidden right now. */
  veiled: boolean;
  /** Girovo's colours as they are right now: custom property → value. */
  tokens: Record<string, string>;
};

/**
 * How the frame stands in Girovo. "fill": Girovo gives it a size (the layer
 * a page opens in), the body scrolls and the foot stays under it. "auto": it
 * is as tall as what is drawn, on Girovo's own page or in a dialog of
 * Girovo's, and says how tall that is.
 */
export type PageShape = 'fill' | 'auto';

/** Window → frame. */
export type ToFrame =
  | { t: 'look'; look: PageLook; fonts?: PageFont[] }
  /**
   * `inset`: the room at the drawing's sides in the shape "auto", in pixels, which Girovo gives back by setting the frame that much wider.
   * `ground`: the frame lies on a raised sheet (a dialog) and may be shorter than its drawing: the foot then stays at its lower edge, on that sheet's colour.
   */
  | { t: 'shape'; shape: PageShape; inset?: number; ground?: boolean }
  /** Already held to the list (page-clean.ts). */
  | { t: 'draw'; drawing: CleanDrawing }
  /** The module has answered every event up to this one: a field it was told of takes what the module last said of it. */
  | { t: 'settled'; n: number };

/** Frame → window. */
export type FromFrame =
  | { t: 'ready' }
  /** A drawing is on the page. */
  | { t: 'drawn' }
  /** How tall what is drawn is, in a frame of the shape "auto". */
  | { t: 'size'; height: number }
  /**
   * What the user did, numbered. `press`: a press or a pick, as against typing
   * (what a module then asks Girovo to show stands on a press).
   */
  | { t: 'event'; n: number; press: boolean; key: string; type: PageEventType; value?: string; checked?: boolean }
  /** Escape was pressed in the page: Girovo's layer closes on it. */
  | { t: 'key'; key: 'Escape' };
