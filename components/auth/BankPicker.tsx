'use client';

// Step one: find the bank. Search comes first — most people know their bank's
// name or city, or have its IBAN on a card or statement, and there are
// thousands of institutes behind it — with the big names as one-click picks
// underneath.
//
// The search box is an ARIA 1.2 combobox with a list popup: focus never leaves
// the field, the arrows move a highlight (aria-activedescendant), Enter takes
// it, Escape closes the list and a second Escape clears the query. A polite
// status line says how many banks matched — and which, when it is one — so a
// screen reader hears the result of typing without having to go looking.
//
// An IBAN is read here (lib/bank-query.ts): only its BLZ goes to the search,
// never the IBAN itself.

import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { get } from '@/lib/client-api';
import type { PopularBank } from '@/lib/banks';
import type { Country } from '@/lib/fints-connect';
import { bankSearchTerm, parseBankQuery, type BankQuery } from '@/lib/bank-query';
import { intlLocale, type Messages } from '@/lib/i18n';
import { rich, useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { BankLogo } from '../BankLogo';
import type { BankSearchHit, ChosenBank } from '../FintsProvider';
import { CloseIcon, SearchIcon } from '../icons';
import { Alert, Button, IconButton, Input, Segmented, Skeleton, Spinner, Tag, cx } from '../ui';
import { startDemo } from '../demo/demo-mode';
import { PrivacyNote } from './AuthShell';
import { LoginHelp } from './LoginHelp';
import { fmtBlz } from './format';

/** What the search route returns at most (lib/banks.ts searchBanks). */
const SEARCH_LIMIT = 25;
const QUICK_PICKS = 8;

/** Tile names that hold one line under four across (the tile's logo and the search say the rest). */
const TILE_LABEL: Record<string, string> = {
  vrbank: 'Volksbank',
};

/**
 * Banks people look for that offer no FinTS access, so no search can find
 * them. Named only when the query is one of them — every other miss gets the
 * general sentence, which makes no claim about any bank.
 */
const WITHOUT_FINTS = ['Trade Republic', 'bunq'];

function bankWithoutFinTS(query: string): string | null {
  const squash = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '');
  const q = squash(query);
  if (q.length < 3) return null;
  return WITHOUT_FINTS.find((name) => squash(name).startsWith(q) || q.startsWith(squash(name))) ?? null;
}

type SearchState =
  | { kind: 'idle' }
  | { kind: 'searching'; previous: BankSearchHit[] | null }
  | { kind: 'done'; hits: BankSearchHit[] }
  | { kind: 'failed' };

type PickerWords = Messages['auth']['bankPicker'];

/** Why there is nothing to search yet, for a query that is an IBAN on its way. */
function ibanNote(q: BankQuery, w: PickerWords): string | null {
  if (q.kind !== 'iban') return null;
  if (q.country !== 'DE') return w.ibanForeign;
  if (q.valid === false) return w.ibanInvalid;
  if (!q.blz) return w.ibanIncomplete;
  return null;
}

/** Nothing found, said for what was searched. */
function emptyNote(q: BankQuery, w: PickerWords): string {
  if (q.kind === 'iban') return w.noneForIban;
  if (q.kind === 'blz') return w.noneForBlz;
  const known = q.kind === 'text' ? bankWithoutFinTS(q.text) : null;
  if (known) return w.withoutFints(known);
  return w.noneForName;
}

/** The one hit is the bank the IBAN names (not a list still left from before). */
const isIbanBank = (q: BankQuery, hits: BankSearchHit[]) =>
  q.kind === 'iban' && hits.length === 1 && hits[0].blz === q.blz;

/** Guidance above a list that is long, or whose rows share one name. */
function listNote(q: BankQuery, hits: BankSearchHit[], w: PickerWords): string | null {
  if (!hits.length) return null;
  if (q.kind === 'iban') return isIbanBank(q, hits) ? w.ibanBank : null;
  if (hits.length >= SEARCH_LIMIT) return w.firstHits(SEARCH_LIMIT);
  if (new Set(hits.map((h) => h.name)).size < hits.length) return w.sameNames;
  return null;
}

export function BankPicker({
  banks, logoFiles, bankCount, staleBank, onPick, demo = true,
}: {
  banks: PopularBank[];
  logoFiles: Record<string, string>;
  bankCount?: number;
  /** The bank chosen last time, when the list no longer has it. */
  staleBank?: ChosenBank | null;
  onPick: (b: ChosenBank) => void;
  /** "Ohne Bank ausprobieren": on the login screen only, never beside a session ("Weitere Bank anmelden"). */
  demo?: boolean;
}) {
  const uid = useId();
  const tr = useT().auth.bankPicker;
  const demoWords = useT().auth.demo;
  const inputId = `banksearch${uid}`;
  const listId = `${inputId}-list`;
  const optId = (i: number) => `${inputId}-opt-${i}`;

  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState>({ kind: 'idle' });
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  // Escape closes the list without throwing the query away; typing reopens it.
  const [dismissed, setDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqRef = useRef(0);

  // autoFocus lands before any effect runs, but a window that is not in the
  // foreground (a desktop app opening behind another) delivers no focus
  // event for it — so ask where focus actually is once, on mount.
  useEffect(() => {
    if (document.activeElement === inputRef.current) setFocused(true);
  }, []);

  const parsed = parseBankQuery(query);
  // What goes to the server: a name, a BLZ — for an IBAN only its BLZ.
  const term = bankSearchTerm(parsed);
  const waitNote = ibanNote(parsed, tr);

  useEffect(() => {
    if (term === null) {
      reqRef.current++;
      setSearch({ kind: 'idle' });
      return;
    }
    setSearch((s) => ({ kind: 'searching', previous: s.kind === 'done' ? s.hits : s.kind === 'searching' ? s.previous : null }));
    const t = setTimeout(() => {
      // Answers can overtake each other; only the latest query's may land.
      const req = ++reqRef.current;
      get<BankSearchHit[]>(`/api/bank-search?q=${encodeURIComponent(term)}`)
        .then((hits) => { if (req === reqRef.current) setSearch({ kind: 'done', hits }); })
        .catch(() => { if (req === reqRef.current) setSearch({ kind: 'failed' }); });
    }, 180);
    return () => clearTimeout(t);
  }, [term]);

  const hits = term === null ? null : search.kind === 'done' ? search.hits : search.kind === 'searching' ? search.previous : null;
  const open = focused && !dismissed && (term !== null || waitNote !== null);
  const options = open && hits ? hits : [];

  // A new result set starts without a highlight: arrows step into it.
  useEffect(() => { setActive(-1); }, [hits]);

  useEffect(() => {
    if (active < 0) return;
    document.getElementById(optId(active))?.scrollIntoView({ block: 'nearest' });
    // optId is derived from the stable useId value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const pickHit = (b: BankSearchHit) => {
    // The query may be an IBAN: it leaves the field with the pick.
    setQuery('');
    setDismissed(true);
    onPick({ blz: b.blz, name: b.name, location: b.location, brand: b.brand, bic: b.bic, country: b.country });
  };

  const pickPopular = (b: PopularBank) => {
    // Only presets whose BLZ is in the list arrive with one (lib/banks.ts).
    if (b.blz) {
      onPick({ blz: b.blz, name: b.fullName || b.name, brand: b.brand, bic: b.bic, country: b.country });
      return;
    }
    // A regional group (Sparkasse, VR, …) has no single BLZ — hand over to the
    // search, with the caret after a space so the city can simply follow.
    const next = `${b.search || b.name} `;
    setQuery(next);
    setDismissed(false);
    const el = inputRef.current;
    if (el) {
      el.focus();
      requestAnimationFrame(() => el.setSelectionRange(next.length, next.length));
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!hits?.length || term === null) return;
      e.preventDefault();
      if (dismissed) {
        setDismissed(false);
        setActive(e.key === 'ArrowDown' ? 0 : hits.length - 1);
        return;
      }
      const n = hits.length;
      setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % n : a <= 0 ? n - 1 : a - 1));
      return;
    }
    if (e.key === 'Enter') {
      if (!open || !options.length) return;
      e.preventDefault();
      // Without a highlight, Enter only commits when there is nothing to
      // choose between — a BLZ typed in full, say. The status line has named
      // that one bank already.
      if (active >= 0) pickHit(options[active]);
      else if (options.length === 1) pickHit(options[0]);
      return;
    }
    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setDismissed(true);
        setActive(-1);
      } else if (query) {
        e.preventDefault();
        setQuery('');
      }
    }
  };

  // The popup's words: one note above the list (guidance), or one in its
  // place (why there is no list). The status line says the same for a
  // screen reader, which does not see the popup's text.
  const settled = search.kind === 'done' ? search.hits : null;
  const topNote = open && hits ? listNote(parsed, hits, tr) : null;
  const placeNote = !open
    ? null
    : waitNote
      ?? (search.kind === 'failed'
        ? tr.unavailable
        : search.kind === 'searching' && !hits
          ? tr.searching
          : settled && settled.length === 0
            ? emptyNote(parsed, tr)
            : null);

  const status = !open
    ? ''
    : placeNote
      ?? (hits
        ? hits.length === 1
          ? hits[0].connect
            ? tr.statusOneConnect(hits[0].name)
            : (isIbanBank(parsed, hits) ? tr.statusIbanBank : tr.statusOne)(hits[0].name, fmtBlz(hits[0].blz))
          : `${tr.statusMany(Math.min(hits.length, SEARCH_LIMIT), hits.length >= SEARCH_LIMIT)}${topNote ? ` ${topNote}` : ''}`
        : '');

  const searching = search.kind === 'searching';
  const popupShown = open && (options.length > 0 || !!placeNote);

  // The quick picks arrive from /api/banks a moment after the page. If they
  // have not come after a few seconds they are not coming (the request
  // failed), and a row of skeletons would then promise something forever — so
  // the section goes away and the search stands alone.
  const [quickPicksGone, setQuickPicksGone] = useState(false);
  useEffect(() => {
    if (banks.length) { setQuickPicksGone(false); return; }
    const t = setTimeout(() => setQuickPicksGone(true), 5000);
    return () => clearTimeout(t);
  }, [banks.length]);

  // Which country's banks the quick picks show. Austria first only where the
  // device itself is set to it; read after mount, the server cannot know.
  const [country, setCountry] = useState<Country>('DE');
  useEffect(() => {
    if (/-AT$/i.test(navigator.language)) setCountry('AT');
  }, []);
  const picks = banks.filter((b) => b.country === country).slice(0, QUICK_PICKS);
  const picksNoteId = `${inputId}-picks-note`;
  const paid = picks.some((b) => b.connect);

  return (
    <>
      <h1 className="text-[28px] leading-tight font-medium text-headline sm:text-[32px]">{tr.title}</h1>

      {staleBank && (
        <Alert tone="info" className="mt-5" title={tr.staleTitle}>
          {rich(tr.staleText(staleBank.name, <span className="num">{fmtBlz(staleBank.blz)}</span>))}
        </Alert>
      )}

      <div className="mt-6">
        <label htmlFor={inputId} className="text-[13px] leading-snug font-semibold text-ink-2">
          {tr.label}
        </label>
        <div
          className="relative mt-1.5"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
          }}
        >
          <Input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={popupShown}
            aria-controls={listId}
            aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
            aria-describedby={`${inputId}-hint`}
            // The first thing on the screen; nothing else competes for it. Not
            // on a phone, where the keyboard would come up over the quick picks.
            autoFocus={!IS_ANDROID}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setDismissed(false); }}
            onFocus={() => setFocused(true)}
            onKeyDown={onKeyDown}
            placeholder={tr.placeholder}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            leading={<SearchIcon size={18} />}
            trailing={
              searching ? (
                <span className="grid size-8 place-items-center text-ink-3"><Spinner size={16} /></span>
              ) : query ? (
                <IconButton
                  aria-label={tr.clear}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { setQuery(''); inputRef.current?.focus(); }}
                >
                  <CloseIcon size={16} />
                </IconButton>
              ) : undefined
            }
          />

          {/* The popup. Pressing inside it must not blur the field — the
              highlight and the typed query both live there. */}
          <div
            hidden={!popupShown}
            onMouseDown={(e) => e.preventDefault()}
            className="anim-pop absolute inset-x-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-[12px] bg-raised shadow-[var(--shadow-pop)]"
          >
            {topNote && options.length > 0 && (
              <p aria-hidden className="border-b border-line px-4 py-2.5 text-[13px] leading-snug text-ink-2">
                {topNote}
              </p>
            )}
            <ul
              id={listId}
              role="listbox"
              aria-label={tr.results}
              className={cx('max-h-[min(340px,50vh)] overflow-y-auto overscroll-contain', options.length > 0 && 'p-1.5')}
            >
              {options.map((b, i) => (
                <li
                  // Every bank behind FinTS/Connect shares its BLZ.
                  key={`${b.blz} ${b.name}`}
                  id={optId(i)}
                  role="option"
                  aria-selected={i === active}
                  onMouseMove={() => { if (i !== active) setActive(i); }}
                  onClick={() => pickHit(b)}
                  className={cx(
                    'flex min-h-14 cursor-pointer items-center gap-3 rounded-[8px] px-3 py-2',
                    // The tint alone is ~1.1:1 on --raised; the ring is what a
                    // keyboard user sees (focus stays in the field). Forced
                    // colours drop box-shadows, so there it is an outline.
                    i === active
                      ? 'bg-accent-soft shadow-[inset_0_0_0_2px_var(--accent)] forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid'
                      : undefined,
                  )}
                >
                  <span className="grid w-[52px] shrink-0 place-items-center">
                    <BankLogo brand={b.brand} size="sm" file={logoFiles[b.brand]} />
                  </span>
                  <span className="min-w-0 flex-1">
                    {/* Two lines rather than an ellipsis: institute names in
                        one region often differ only in their last words. */}
                    <span className="line-clamp-2 block text-[15px] leading-snug font-semibold text-ink">{b.name}</span>{' '}
                    <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">
                      {/* The place gets its own line, so a wrap never
                          strands a separator at a line's end. */}
                      <span className="block">{[b.location, tr.countries[b.country]].filter(Boolean).join(', ')}</span>
                      {!b.connect && <span className="whitespace-nowrap">BLZ <span className="num">{fmtBlz(b.blz)}</span></span>}
                      {b.bic && <span className="whitespace-nowrap"> · <span className="num">{b.bic}</span></span>}
                    </span>
                    {b.connect && <Tag size="sm" className="mt-1.5">{tr.needsConnect}</Tag>}
                  </span>
                </li>
              ))}
            </ul>
            {placeNote && (
              <p aria-hidden className="px-4 py-3 text-[13.5px] leading-snug text-ink-3">
                {placeNote}
              </p>
            )}
          </div>
        </div>
        {/* Faded, not hidden, under an open list: still the field's
            description, just not peeking out beside the popup's corners. */}
        <p
          id={`${inputId}-hint`}
          className={cx('mt-1.5 min-h-[18px] text-[13px] leading-snug text-ink-3 transition-opacity duration-150', popupShown && 'opacity-0')}
        >
          {bankCount ? (
            // Entries of the bank list are Bankleitzahlen, not banks: one
            // bank can have several.
            rich(tr.count(<span className="tnum">{new Intl.NumberFormat(intlLocale()).format(bankCount)}</span>))
          ) : (
            <Skeleton className="mt-0.5 h-3.5 w-64 max-w-full" />
          )}
        </p>
        <p role="status" className="sr-only">{status}</p>
      </div>

      {!quickPicksGone && (
        <section aria-labelledby={`${inputId}-popular`} className="mt-7">
          {/* Not "Häufig gewählt": the app counts nothing, so it cannot know. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h2 id={`${inputId}-popular`} className="text-[13px] leading-snug font-semibold text-ink-2">
              {tr.quickPicks}
            </h2>
            <Segmented<Country>
              aria-label={tr.country}
              size="sm"
              className="[--m3e-button-extra-small-leading-space:10px] [--m3e-button-extra-small-trailing-space:10px]"
              value={country}
              onChange={setCountry}
              options={(['DE', 'AT'] as const).map((c) => ({
                value: c,
                label: (
                  <span title={tr.countries[c]} className="flex items-center">
                    <CountryFlag country={c} />
                    <span className="sr-only">{tr.countries[c]}</span>
                  </span>
                ),
              }))}
            />
          </div>
          <QuickPicks banks={picks} logoFiles={logoFiles} onPick={pickPopular} noteId={paid ? picksNoteId : undefined} />
          {paid && <p id={picksNoteId} className="mt-3 text-[13px] leading-snug text-ink-3">{tr.needsConnect}</p>}
        </section>
      )}

      <LoginHelp step="bank" />

      {/* 6.0: a look around first, with a made-up bank (components/demo). */}
      {demo && (
        <div className="mt-2">
          <Button variant="tertiary" size="sm" className="-ml-2" onClick={startDemo}>
            {demoWords.start}
          </Button>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{demoWords.startHint}</p>
        </div>
      )}

      <PrivacyNote />
    </>
  );
}

/** The three stripes of each flag, top to bottom. */
const FLAG: Record<Country, readonly [string, string, string]> = {
  DE: ['#000', '#d00', '#ffce00'],
  AT: ['#c8102e', '#fff', '#c8102e'],
};

/** Drawn, not an emoji: Windows has no flag emoji. The hairline holds its edge on any ground. */
function CountryFlag({ country }: { country: Country }) {
  return (
    <svg viewBox="0 0 21 15" width={21} height={15} aria-hidden focusable="false" className="block rounded-[3px] shadow-[0_0_0_1px_rgb(255_255_255/0.55)]">
      {FLAG[country].map((fill, i) => <rect key={i} y={i * 5} width={21} height={5} fill={fill} />)}
    </svg>
  );
}

function QuickPicks({
  banks, logoFiles, onPick, noteId,
}: {
  /** One country's, at most QUICK_PICKS of them. */
  banks: PopularBank[];
  logoFiles: Record<string, string>;
  onPick: (b: PopularBank) => void;
  /** The line under the tiles that says they cost money. */
  noteId?: string;
}) {
  const tr = useT().auth.bankPicker;
  // The picks as logo tiles on the login's sheet, four by two — a white
  // plate each by day, since banks draw their marks for white; by night the
  // inset, where BankLogo already turns the dark marks light (owner's choice
  // of the brand field with the sheet, 2026-10-23; the desktop's since
  // 2026-10-24).
  const grid = 'mt-2 grid grid-cols-4 gap-x-2.5 gap-y-3';
  const logoBox = 'grid h-14 w-full grid-cols-[minmax(0,1fr)] place-items-center rounded-[16px] bg-white px-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-inset';
  const tile = 'flex flex-col items-center justify-start gap-1.5 rounded-[16px] text-center';
  const labelBox = 'flex w-full items-center justify-center text-[12px] leading-4';

  if (!banks.length) {
    return (
      <ul aria-hidden className={grid}>
        {Array.from({ length: QUICK_PICKS }, (_, i) => (
          <li key={i} className={tile}>
            <span className={logoBox}>
              <Skeleton className="h-6 w-16 sm:h-7" />
            </span>
            <span className={labelBox}>
              <Skeleton className="h-3.5 w-16" />
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul className={grid}>
      {banks.map((b) => {
        const label = TILE_LABEL[b.key] ?? b.name;
        // A group (Sparkasse, VR, …) has no one BLZ: its pick starts a
        // search instead of choosing — the glyph and the name say so.
        const searches = !b.blz;
        return (
          <li key={b.key} className="flex">
            <button
              type="button"
              onClick={() => onPick(b)}
              aria-label={searches ? tr.searchFor(label) : label}
              aria-describedby={noteId}
              className={cx(
                tile,
                'w-full transition-colors duration-150 hover:bg-inset active:bg-[color-mix(in_srgb,var(--inset)_70%,var(--line))]',
              )}
            >
              <span className={logoBox}>
                <BankLogo brand={b.brand} size="tile" file={logoFiles[b.brand]} />
              </span>
              <span className={labelBox}>
                {/* One line, no glyph: the label is the bank's name; that the
                    pick searches is the button's own name (aria-label).
                    A box a few px wider than the tile, centred over it: one word a
                    hair wider than its column (Commerzbank) stays centred under its
                    logo. A long name of two words takes two lines ("Deutsche /
                    Bank"), never a hyphen, so neighbours never run together. */}
                <span className="-mx-1.5 w-[calc(100%+12px)] shrink-0 text-center font-normal whitespace-pre-line text-ink-2">
                  {label.length > 11 && label.includes(' ') ? label.replace(' ', '\n') : label}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
