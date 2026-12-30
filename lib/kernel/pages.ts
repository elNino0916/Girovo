// The module pages that are open right now, by module (components/modules/
// ModulePage.tsx puts them up). What a module says about its page through
// girovo.page reaches the page here; a module with no page open is told so.
//
// A page also keeps the user's last press on it. What a module asks for that
// opens something of Girovo's in front of the user (a save dialog, a print,
// the question before a bank load) takes that press, so each one stands for
// one such thing and a module cannot open them by itself.

export type OpenPage = {
  /** Draws what the module described, once it is its turn. False for a description larger than a page may be. */
  draw(drawing: unknown): Promise<boolean>;
  /** Closes the layer. */
  close(): void;
};

/** How long a press on the page stands for what the module does next. */
const PRESS_MS = 60_000;

type Open = { page: OpenPage; pressed: number | null; closed: Set<() => void> };
const open = new Map<string, Open>();

/** Puts a module's page up; the answer takes it down again. */
export function registerPage(id: string, page: OpenPage): () => void {
  const entry: Open = { page, pressed: null, closed: new Set() };
  open.set(id, entry);
  return () => {
    if (open.get(id) === entry) open.delete(id);
    for (const tell of [...entry.closed]) tell();
    entry.closed.clear();
  };
}

export function pageOf(id: string): OpenPage | null {
  return open.get(id)?.page ?? null;
}

/** The user pressed or changed something on the module's page. */
export function pagePressed(id: string, now = Date.now()): void {
  const entry = open.get(id);
  if (entry) entry.pressed = now;
}

/** Takes the user's last press on the module's page, if there is a fresh one: true once per press. */
export function takePress(id: string, now = Date.now()): boolean {
  const entry = open.get(id);
  if (!entry || entry.pressed == null || now - entry.pressed > PRESS_MS) return false;
  entry.pressed = null;
  return true;
}

/** Tells once the module's page as it is open now has closed; the answer stops listening. Told at once when none is open. */
export function whenPageCloses(id: string, tell: () => void): () => void {
  const entry = open.get(id);
  if (!entry) {
    tell();
    return () => {};
  }
  entry.closed.add(tell);
  return () => entry.closed.delete(tell);
}
