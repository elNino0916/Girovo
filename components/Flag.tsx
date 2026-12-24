'use client';

export type FlagOf = 'DE' | 'AT' | 'GB';

const STRIPES: Record<Exclude<FlagOf, 'GB'>, readonly [string, string, string]> = {
  DE: ['#000', '#d00', '#ffce00'],
  AT: ['#c8102e', '#fff', '#c8102e'],
};

/** Drawn, not an emoji: Windows has no flag emoji. The hairline holds its edge on any ground. */
function Flag({ of }: { of: FlagOf }) {
  return (
    <svg viewBox="0 0 21 15" width={21} height={15} aria-hidden focusable="false" className="block overflow-hidden rounded-[3px] shadow-[0_0_0_1px_rgb(255_255_255/0.55)]">
      {of === 'GB' ? (
        <>
          <rect width={21} height={15} fill="#012169" />
          <path d="M0 0 21 15M21 0 0 15" stroke="#fff" strokeWidth={3} />
          <path d="M0 0 21 15M21 0 0 15" stroke="#c8102e" strokeWidth={1.1} />
          <path d="M10.5 0V15M0 7.5H21" stroke="#fff" strokeWidth={5} />
          <path d="M10.5 0V15M0 7.5H21" stroke="#c8102e" strokeWidth={3} />
        </>
      ) : (
        STRIPES[of].map((fill, i) => <rect key={i} y={i * 5} width={21} height={5} fill={fill} />)
      )}
    </svg>
  );
}

/** Puts on a Segmented the narrower padding its flags need. */
export const FLAG_SEGMENTS = '[--m3e-button-extra-small-leading-space:10px] [--m3e-button-extra-small-trailing-space:10px]';

/** A flag as a Segmented's label: the name is its tooltip and what a screen reader says. */
export function FlagLabel({ of, name, lang }: { of: FlagOf; name: string; lang?: string }) {
  return (
    <span title={name} lang={lang} className="flex items-center">
      <Flag of={of} />
      <span className="sr-only">{name}</span>
    </span>
  );
}
