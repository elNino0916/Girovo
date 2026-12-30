// The places of modules that are open right now, by module (components/
// modules/ put them up): a page in a layer, a tile or a view drawn in line,
// and the layer a module opened over one of them. What a module says about
// its page through girovo.page reaches the place here; a module with none
// open is told so.
//
// A module also keeps the user's last press on one of its places. What a
// module asks for that changes the user's data, leaves the page or opens
// something of Girovo's in front of the user (a save dialog, a print, the
// question before a bank load, its own layer) takes that press, so each one
// stands for one such thing and a module cannot do them by itself.

export type OpenPage = {
  /** The place it fills ("page.analysis", "tile.payments"). */
  slot: string;
  /** Draws what the module described, once it is its turn. False for a description larger than a page may be. */
  draw(drawing: unknown): Promise<boolean>;
  /** Closes the page, where a module may close its own (page.analysis). */
  close(): void;
  /** Calls the place's contract in the module ("event", "changed"). */
  call(method: string, input: unknown): Promise<unknown>;
};

/** The layer a module has open over one of its places. */
export type OpenLayer = {
  /** Which of the module's layers this is: they are counted, and a drawing goes to the one that is open. */
  n?: number;
  draw(drawing: unknown): Promise<boolean>;
};

/** How long a press on the page stands for what the module does next. */
const PRESS_MS = 60_000;

type Open = { page: OpenPage; closed: Set<() => void> };
type Module = { pages: Open[]; pressed: number | null; on: OpenPage | null; layer: OpenLayer | null };
const open = new Map<string, Module>();

/** Puts a module's place up; the answer takes it down again. */
export function registerPage(id: string, page: OpenPage): () => void {
  const entry: Open = { page, closed: new Set() };
  const module = open.get(id) ?? { pages: [], pressed: null, on: null, layer: null };
  module.pages.push(entry);
  open.set(id, module);
  return () => {
    const at = module.pages.indexOf(entry);
    if (at >= 0) module.pages.splice(at, 1);
    // A place that closed takes the press on it with it.
    if (module.on === page) {
      module.on = null;
      module.pressed = null;
    }
    if (!module.pages.length && open.get(id) === module) open.delete(id);
    for (const tell of [...entry.closed]) tell();
    entry.closed.clear();
  };
}

/** The module's place of this name, or without a name the one put up last. */
export function pageOf(id: string, slot?: string): OpenPage | null {
  const pages = open.get(id)?.pages ?? [];
  for (let i = pages.length - 1; i >= 0; i--) if (slot === undefined || pages[i].page.slot === slot) return pages[i].page;
  return null;
}

/** The user pressed or changed something on a place of the module's (the one put up last, unless one is named). */
export function pagePressed(id: string, now = Date.now(), on?: OpenPage): void {
  const module = open.get(id);
  const page = on ?? pageOf(id);
  if (!module || !page || !module.pages.some((p) => p.page === page)) return;
  module.pressed = now;
  module.on = page;
}

/** Takes the user's last press on the module's places, if there is a fresh one: true once per press. */
export function takePress(id: string, now = Date.now()): boolean {
  const module = open.get(id);
  if (!module || module.pressed == null || now - module.pressed > PRESS_MS) return false;
  module.pressed = null;
  return true;
}

/** The place the module's last press was on, while it is open. */
export function pressedPage(id: string): OpenPage | null {
  return open.get(id)?.on ?? null;
}

/** Tells once the module's place as it is open now has closed (the one named, else the one put up last); the answer stops listening. Told at once when none is open. */
export function whenPageCloses(id: string, tell: () => void, page?: OpenPage): () => void {
  const pages = open.get(id)?.pages ?? [];
  const entry = page ? pages.find((p) => p.page === page) : pages[pages.length - 1];
  if (!entry) {
    tell();
    return () => {};
  }
  entry.closed.add(tell);
  return () => entry.closed.delete(tell);
}

/** Puts a module's layer up; the answer takes it down again. A module has one. */
export function registerLayer(id: string, layer: OpenLayer): () => void {
  const module = open.get(id);
  if (!module) return () => {};
  module.layer = layer;
  return () => {
    if (module.layer === layer) module.layer = null;
  };
}

export function layerOf(id: string): OpenLayer | null {
  return open.get(id)?.layer ?? null;
}
