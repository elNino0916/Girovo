// MT536, "Statement of Transactions": the bookings of a Depot, as HIWDU
// carries them. Pure text reading, no FinTS here.
//
// The layout is S.W.I.F.T.'s (the fields and qualifiers as hbci4java's
// GVWPDepotUms names them): blocks between :16R:X and :16S:X, FIN per
// security, and in it TRAN per booking with LINK (references) and TRANSDET
// (what moved, for how much, when, and which way).
//
// Nothing is worked out that the bank did not say: a booking without an
// amount has none (a delivery free of payment), and no price per unit is
// calculated from amount and quantity, which would hide fees and accrued
// interest in it.

import type { DepotMove } from './fints-types';

type Field = { tag: string; value: string };
type Block = { name: string; fields: Field[]; blocks: Block[] };

/** The message as nested blocks; what stands outside of any is in the root. */
function blocksOf(raw: string): Block {
  const root: Block = { name: '', fields: [], blocks: [] };
  const open: Block[] = [root];
  // A field runs until the next line that starts one; "-" alone ends a message.
  const tokens = raw.replace(/\r\n?/g, '\n').replace(/^-[ \t]*$/gm, '').split(/^:(\d{2}[A-Z]?):/m);
  for (let i = 1; i < tokens.length; i += 2) {
    const tag = tokens[i];
    const value = (tokens[i + 1] ?? '').trim();
    const top = open[open.length - 1];
    if (tag === '16R') {
      const block: Block = { name: value, fields: [], blocks: [] };
      // No security stands inside another: the one before was not closed.
      const fin = value === 'FIN' ? open.findIndex((b) => b.name === 'FIN') : -1;
      if (fin > 0) open.length = fin;
      open[open.length - 1].blocks.push(block);
      open.push(block);
    } else if (tag === '16S') {
      // Closed by name: a block the bank forgot to close does not swallow what follows.
      const at = open.map((b) => b.name).lastIndexOf(value);
      if (at > 0) open.length = at;
    } else {
      top.fields.push({ tag, value });
    }
  }
  return root;
}

const all = (b: Block, name: string): Block[] => b.blocks.flatMap((c) => [...(c.name === name ? [c] : []), ...all(c, name)]);

/** The value behind ":QUAL//" of the first such field; a data source scheme (":QUAL/XX/") is skipped. */
function qualified(b: Block | undefined, tags: string[], qualifier: string): string | null {
  for (const f of b?.fields ?? []) {
    if (!tags.includes(f.tag)) continue;
    const m = /^:([A-Z0-9]{4})\/([A-Z0-9]*)\/([\s\S]*)$/.exec(f.value);
    if (m && m[1] === qualifier) return m[3].trim();
  }
  return null;
}

const decimal = (s: string): number | null => (/^\d+(,\d*)?$/.test(s) ? Number(s.replace(',', '.')) : null);

/** "20261014" or "20261014093000" → yyyy-mm-dd. */
function dayOf(s: string | null): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

type Security = Pick<DepotMove, 'isin' | 'wkn' | 'name'>;

/** 35B: "ISIN DE0007164600", "/DE/716460", then the name over the lines after. */
function security(raw: string): Security {
  let isin: string | null = null;
  let wkn: string | null = null;
  const name: string[] = [];
  for (const line of raw.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const i = /^ISIN ([A-Z]{2}[A-Z0-9]{10})$/.exec(line);
    const w = /^\/DE\/([A-Z0-9]{6})$/.exec(line);
    if (i && !isin) isin = i[1];
    else if (w && !wkn) wkn = w[1];
    else name.push(line);
  }
  return { isin, wkn, name: name.join(' ').replace(/\s+/g, ' ').trim() };
}

const KINDS: Record<string, DepotMove['kind']> = { SETT: 'settlement', CORP: 'corporate', BOLE: 'lending', COLL: 'collateral' };

/** One TRAN block; null when it says neither what moved nor for how much. */
function moveOf(tran: Block, sec: Security): DepotMove | null {
  const det = all(tran, 'TRANSDET')[0] ?? tran;
  const qty = /^(UNIT|FAMT|AMOR)\/N?([\d,]+)$/.exec(qualified(det, ['36B'], 'PSTA') ?? '');
  const amt = /^N?([A-Z]{3})([\d,]+)$/.exec(qualified(det, ['19A'], 'PSTA') ?? '');
  const quantity = qty ? decimal(qty[2]) : null;
  const amount = amt ? decimal(amt[2]) : null;
  if (quantity === null && amount === null) return null;
  const way = qualified(det, ['22H'], 'REDE');
  const paid = qualified(det, ['22H'], 'PAYM');
  return {
    ...sec,
    quantity,
    nominal: qty?.[1] === 'FAMT',
    direction: way === 'RECE' ? 'in' : way === 'DELI' ? 'out' : null,
    amount,
    currency: amount !== null ? amt![1] : null,
    paid: paid === 'APMT' ? true : paid === 'FREE' ? false : null,
    kind: KINDS[qualified(det, ['22F'], 'TRAN') ?? ''] ?? null,
    day: dayOf(qualified(det, ['98A', '98C'], 'ESET')) ?? dayOf(qualified(det, ['98A', '98C'], 'SETT')),
    reversal: qualified(det, ['25D'], 'MOVE') === 'REVE',
    text: (qualified(det, ['70E'], 'TRDE') ?? '').replace(/\s+/g, ' '),
  };
}

/** Every booking of the message or messages in `raw`, newest first; `unreadable` counts the ones left out. */
export function readMt536(raw: string): { moves: DepotMove[]; unreadable: number } {
  const moves: DepotMove[] = [];
  let unreadable = 0;
  for (const fin of all(blocksOf(raw), 'FIN')) {
    const sec = security(fin.fields.find((f) => f.tag === '35B')?.value ?? '');
    for (const tran of all(fin, 'TRAN')) {
      const move = moveOf(tran, sec);
      if (move) moves.push(move);
      else unreadable++;
    }
  }
  // Array.sort is stable: bookings of one day keep the bank's order.
  moves.sort((a, b) => (b.day ?? '').localeCompare(a.day ?? ''));
  return { moves, unreadable };
}
